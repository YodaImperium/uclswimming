// src/lib/server/services/claim-service.claim.test.ts
//
// Task 7.3 — property tests for successful claim, full lane, grace window, and
// release gating.
//
// Feature: lane-signups
//   Property 2: Successful claim reserves exactly one spot and decrements availability
//   Property 3: Full lane rejects the claim
//   Property 4: Fast-claim grace window is exactly three minutes
//   Property 7: No claim before release time
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ClaimService, GRACE_PERIOD_MS, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

/**
 * Create an event whose release time is already in the past (so claims are
 * allowed) with a single custom lane of `spotCount` spots. Returns ids.
 */
async function seedOpenEvent(
	events: EventService,
	spotCount: number,
	releaseTime: Date
): Promise<{ swimId: string; laneId: string }> {
	// Build an event with a swim comfortably in the future and the given release
	// time (on/before the swim datetime). Default lanes are replaced with one
	// custom lane so each property controls the exact spot count.
	const swim = new Date(Date.now() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime });
	if (!week.ok) throw new Error('seed week failed: ' + JSON.stringify(week));

	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' });
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));
	const swimId = added.swimId;

	const replaced = await events.replaceLaneConfiguration(swimId, [{ name: 'Lane A', spotCount }]);
	if (!replaced.ok) throw new Error('seed lane failed: ' + JSON.stringify(replaced));

	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));
	return { swimId, laneId: l.id };
}

describe.skipIf(!hasRealDb)('ClaimService.fastClaim (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 2: a fast-claim on an open event with at
	// least one available spot reserves exactly one spot and reduces that lane's
	// available count by exactly one.
	it('Property 2: successful claim reserves one spot and decrements availability', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 12 }), async (spotCount) => {
				await truncateAll(sql);
				const now = new Date();
				const release = new Date(now.getTime() - 60_000); // already open
				const { swimId, laneId } = await seedOpenEvent(events, spotCount, release);

				const before = await claims.availability(swimId, now);
				const beforeAvail = before.find((l) => l.laneId === laneId)!.available;
				expect(beforeAvail).toBe(spotCount);

				const res = await claims.fastClaim(swimId, laneId, identity(), now);
				expect(res.ok).toBe(true);
				if (!res.ok) return;

				// Exactly one reserved claim now exists for the lane.
				const rows = await db
					.select({ id: claim.id, status: claim.status })
					.from(claim);
				expect(rows).toHaveLength(1);
				expect(rows[0].status).toBe('reserved');

				const after = await claims.availability(swimId, now);
				const afterAvail = after.find((l) => l.laneId === laneId)!.available;
				expect(afterAvail).toBe(beforeAvail - 1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 3: a claim on a lane with zero available
	// spots is rejected as lane_full and creates no new claim.
	it('Property 3: full lane rejects the claim and creates no new claim', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 6 }), async (spotCount) => {
				await truncateAll(sql);
				const now = new Date();
				const release = new Date(now.getTime() - 60_000);
				const { swimId, laneId } = await seedOpenEvent(events, spotCount, release);

				// Fill every spot.
				for (let i = 0; i < spotCount; i++) {
					const r = await claims.fastClaim(swimId, laneId, identity(), now);
					expect(r.ok).toBe(true);
				}

				const claimsBefore = await db.select({ id: claim.id }).from(claim);
				expect(claimsBefore).toHaveLength(spotCount);

				const res = await claims.fastClaim(swimId, laneId, identity(), now);
				expect(res.ok).toBe(false);
				if (res.ok) return;
				expect(res.error).toBe('lane_full');

				// No new claim created by the rejected attempt.
				const claimsAfter = await db.select({ id: claim.id }).from(claim);
				expect(claimsAfter).toHaveLength(spotCount);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 4: a successful fast-claim's expires_at
	// equals its reserved_at plus exactly three minutes.
	it('Property 4: fast-claim grace window is exactly three minutes', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 0, max: 86_400_000 }), async (offsetMs) => {
				await truncateAll(sql);
				// Use a deterministic "now" so reserved_at and expires_at are exact.
				const now = new Date(Date.UTC(2025, 0, 1, 12, 0, 0) + offsetMs);
				const release = new Date(now.getTime() - 60_000);
				const { swimId, laneId } = await seedOpenEvent(events, 3, release);

				const res = await claims.fastClaim(swimId, laneId, identity(), now);
				expect(res.ok).toBe(true);
				if (!res.ok) return;

				const [row] = await db
					.select({ reservedAt: claim.reservedAt, expiresAt: claim.expiresAt })
					.from(claim)
					.where(eq(claim.id, res.claimId));

				expect(row.expiresAt).not.toBeNull();
				const diff = row.expiresAt!.getTime() - row.reservedAt.getTime();
				expect(diff).toBe(GRACE_PERIOD_MS);
				// And the returned expiresAt matches reserved_at + 3 minutes.
				expect(res.expiresAt.getTime()).toBe(row.reservedAt.getTime() + GRACE_PERIOD_MS);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 7: for an event whose release time is later
	// than now, every claim attempt is rejected (not_open) and no claim is created.
	it('Property 7: no claim before release time', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 60 * 24 * 30 }), async (minutesAhead) => {
				await truncateAll(sql);
				const now = new Date();
				const release = new Date(now.getTime() + minutesAhead * 60_000); // not yet open
				const { swimId, laneId } = await seedOpenEvent(events, 5, release);

				const res = await claims.fastClaim(swimId, laneId, identity(), now);
				expect(res.ok).toBe(false);
				if (res.ok) return;
				expect(res.error).toBe('not_open');

				const rows = await db.select({ id: claim.id }).from(claim);
				expect(rows).toHaveLength(0);
			}),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService.fastClaim (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
