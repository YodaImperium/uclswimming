// src/lib/server/services/claim-service.remove.property.test.ts
//
// Task 3.2 — property tests for ClaimService.removeClaim (Admin Requirement 2).
//
// Feature: admin-signup-management
//   Property 3: Remove releases an active claim and frees its spot
//               (Validates Requirements 2.1, 2.2)
//   Property 4: A removed claim frees its member to claim again
//               (Validates Requirement 2.3)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly,
// following the same harness conventions as the other claim-service property
// tests (see claim-service.claim.test.ts / claim-service.per-member.test.ts).
// The Task 3.3 example tests for the rejection paths live in the sibling
// claim-service.remove.test.ts.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ClaimService, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

/** A fresh real-member identity (distinct member per call). */
function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

/**
 * Create an OPEN event (release time already in the past) with a single custom
 * lane of `spotCount` spots. Returns the event and lane ids.
 */
async function seedOpenSwim(
	events: EventService,
	spotCount: number,
	now: Date
): Promise<{ swimId: string; laneId: string }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error("seed week failed: " + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error("seed swim failed: " + JSON.stringify(added));
	const swimId = added.swimId;

	const replaced = await events.replaceLaneConfiguration(swimId, [{ name: 'Lane A', spotCount }]);
	if (!replaced.ok) throw new Error('seed lane failed: ' + JSON.stringify(replaced));

	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));
	return { swimId, laneId: l.id };
}

describe.skipIf(!hasRealDb)('ClaimService.removeClaim properties (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	/** Count ACTIVE claims on a spot under the shared lazy-expiry rule. */
	async function activeOnSpot(spotId: string, now: Date): Promise<number> {
		const rows = await sql<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where spot_id = ${spotId}
			  and status in ('reserved','confirmed')
			  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
		`;
		return Number(rows[0].n);
	}

	/** Count ACTIVE claims for a member in an event under the lazy-expiry rule. */
	async function activeForMember(swimId: string, memberId: string, now: Date): Promise<number> {
		const rows = await sql<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where swim_id = ${swimId}
			  and member_id = ${memberId}
			  and status in ('reserved','confirmed')
			  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
		`;
		return Number(rows[0].n);
	}

	// Feature: admin-signup-management, Property 3: Remove releases an active
	// claim and frees its spot — for any active claim, after removeClaim the
	// claim's status is released, the spot becomes free, and the lane's available
	// count rises by one.
	// Validates: Requirements 2.1, 2.2
	it('Property 3: remove releases an active claim and frees its spot', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 12 }), // lane size
				fc.integer({ min: 1, max: 12 }), // spots to fill (clamped to lane size)
				async (spotCount, fillRequested) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenSwim(events, spotCount, now);

					// Fill some spots with active claims, remembering each claim + spot.
					const fill = Math.min(fillRequested, spotCount);
					const placed: { claimId: string; spotId: string }[] = [];
					for (let i = 0; i < fill; i++) {
						const r = await claims.fastClaim(swimId, laneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
						placed.push({ claimId: r.claimId, spotId: r.spotId });
					}

					const availBefore = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availBefore).toBe(spotCount - fill);

					// Remove one active claim (any of the active ones).
					const target = placed[fill - 1];
					const removed = await claims.removeClaim(swimId, target.claimId);
					expect(removed.ok).toBe(true);
					if (!removed.ok) return;
					// The success result points at the freed claim and its spot.
					expect(removed.claimId).toBe(target.claimId);
					expect(removed.spotId).toBe(target.spotId);

					// The claim's status is now released (Req 2.1).
					const [row] = await db
						.select({ status: claim.status })
						.from(claim)
						.where(eq(claim.id, target.claimId));
					expect(row.status).toBe('released');

					// The spot it held is free: no active claim references it (Req 2.2).
					expect(await activeOnSpot(target.spotId, now)).toBe(0);

					// The lane's available count rose by exactly one (Req 2.2).
					const availAfter = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availAfter).toBe(availBefore + 1);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 4: A removed claim frees its
	// member to claim again — after removing a member's claim, a subsequent claim
	// for that same member in the same event is not rejected by the
	// one-per-member rule.
	// Validates: Requirements 2.3
	it('Property 4: a removed claim frees its member to claim again', async () => {
		await fc.assert(
			fc.asyncProperty(
				// >= 2 so a spare spot always remains while the member holds one: the
				// ONLY thing that can reject the second claim is the per-member rule,
				// never lane scarcity. (Spot-scarcity rejection is covered elsewhere.)
				fc.integer({ min: 2, max: 8 }),
				async (spotCount) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenSwim(events, spotCount, now);

					// One member holds an active claim in this event.
					const member = identity();
					const first = await claims.fastClaim(swimId, laneId, member, now);
					expect(first.ok).toBe(true);
					if (!first.ok) return;

					// Baseline: a second claim for the SAME member while the first is
					// active is rejected by the one-per-member rule.
					const blocked = await claims.fastClaim(swimId, laneId, member, now);
					expect(blocked.ok).toBe(false);
					if (blocked.ok) return;
					expect(blocked.error).toBe('already_claimed');

					// Remove the member's active claim.
					const removed = await claims.removeClaim(swimId, first.claimId);
					expect(removed.ok).toBe(true);

					// Now the SAME member may claim again in the SAME event: the request
					// is NOT rejected by the one-per-member rule (Req 2.3).
					const second = await claims.fastClaim(swimId, laneId, member, now);
					expect(second.ok).toBe(true);
					if (!second.ok) return;

					// The member holds exactly one active claim again, and it is the new
					// claim (not the removed one).
					expect(await activeForMember(swimId, member.memberId, now)).toBe(1);
					expect(second.claimId).not.toBe(first.claimId);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService.removeClaim properties (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
