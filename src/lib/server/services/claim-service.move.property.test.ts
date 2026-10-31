// src/lib/server/services/claim-service.move.property.test.ts
//
// Task 5.2 — property tests for ClaimService.moveClaim (Admin Requirement 4).
//
// Feature: admin-signup-management
//   Property 9:  Move re-points an active claim and preserves its identity
//                (Validates Requirements 4.1, 4.2)
//   Property 10: Move to a full target lane is rejected with no swap
//                (Validates Requirement 4.3)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly,
// following the same harness conventions as the other claim-service property
// tests (see claim-service.remove.property.test.ts). The Task 5.3 example
// tests for the rejection paths (not_active / not_found) live in the sibling
// claim-service example tests.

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
 * Create an OPEN event (release time already in the past) with two custom
 * lanes — "Source" and "Target" — of the given spot counts. Returns the event
 * and both lane ids.
 */
async function seedOpenSwimTwoLanes(
	events: EventService,
	sourceSpots: number,
	targetSpots: number,
	now: Date
): Promise<{ swimId: string; sourceLaneId: string; targetLaneId: string }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error("seed week failed: " + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error("seed swim failed: " + JSON.stringify(added));
	const swimId = added.swimId;

	const replaced = await events.replaceLaneConfiguration(swimId, [
		{ name: 'Source', spotCount: sourceSpots },
		{ name: 'Target', spotCount: targetSpots }
	]);
	if (!replaced.ok) throw new Error('seed lanes failed: ' + JSON.stringify(replaced));

	const lanes = await db
		.select({ id: lane.id, name: lane.name })
		.from(lane)
		.where(eq(lane.swimId, swimId));
	const sourceLaneId = lanes.find((l) => l.name === 'Source')!.id;
	const targetLaneId = lanes.find((l) => l.name === 'Target')!.id;
	return { swimId, sourceLaneId, targetLaneId };
}

describe.skipIf(!hasRealDb)('ClaimService.moveClaim properties (real PostgreSQL)', () => {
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

	/** The available-spot count for a single lane. */
	async function availableFor(swimId: string, laneId: string, now: Date): Promise<number> {
		const a = await claims.availability(swimId, now);
		return a.find((l) => l.laneId === laneId)!.available;
	}

	/** Fill a lane with `fill` active fast-claims, returning the placed claims. */
	async function fill(
		swimId: string,
		laneId: string,
		count: number,
		now: Date
	): Promise<{ claimId: string; spotId: string }[]> {
		const placed: { claimId: string; spotId: string }[] = [];
		for (let i = 0; i < count; i++) {
			const r = await claims.fastClaim(swimId, laneId, identity(), now);
			expect(r.ok).toBe(true);
			if (!r.ok) throw new Error('fill failed: ' + JSON.stringify(r));
			placed.push({ claimId: r.claimId, spotId: r.spotId });
		}
		return placed;
	}

	// Feature: admin-signup-management, Property 9: Move re-points an active
	// claim and preserves its identity — for any active claim and a target lane
	// with at least one free spot, after moveClaim the claim occupies a spot in
	// the target lane, its old source spot is free, its status/member_id/
	// member_display are unchanged, the source lane's availability rises by one
	// and the target's falls by one.
	// Validates: Requirements 4.1, 4.2
	it('Property 9: move re-points an active claim and preserves its identity', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 10 }), // source lane size
				fc.integer({ min: 1, max: 10 }), // target lane size
				fc.integer({ min: 0, max: 10 }), // existing active claims to pre-fill in the target
				async (sourceSpots, targetSpots, targetFillRequested) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, sourceLaneId, targetLaneId } = await seedOpenSwimTwoLanes(
						events,
						sourceSpots,
						targetSpots,
						now
					);

					// Pre-fill the target lane but always leave at least one free spot,
					// so the move has somewhere to land (precondition of this property).
					const targetFill = Math.min(targetFillRequested, targetSpots - 1);
					await fill(swimId, targetLaneId, targetFill, now);

					// The claim to move: one active claim in the source lane.
					const member = identity();
					const placed = await claims.fastClaim(swimId, sourceLaneId, member, now);
					expect(placed.ok).toBe(true);
					if (!placed.ok) return;
					const fromSpotId = placed.spotId;

					const sourceAvailBefore = await availableFor(swimId, sourceLaneId, now);
					const targetAvailBefore = await availableFor(swimId, targetLaneId, now);

					// Capture the pre-move identity fields.
					const [before] = await db
						.select({
							status: claim.status,
							memberId: claim.memberId,
							memberDisplay: claim.memberDisplay
						})
						.from(claim)
						.where(eq(claim.id, placed.claimId));

					const moved = await claims.moveClaim(swimId, placed.claimId, targetLaneId, now);
					expect(moved.ok).toBe(true);
					if (!moved.ok) return;

					// The success result reports the same claim, the old source spot, and
					// a new target spot (Req 4.1).
					expect(moved.claimId).toBe(placed.claimId);
					expect(moved.fromSpotId).toBe(fromSpotId);
					expect(moved.toSpotId).not.toBe(fromSpotId);

					// The claim now occupies a spot that belongs to the TARGET lane.
					const [landedSpot] = await sql<{ lane_id: string }[]>`
						select lane_id from spot where id = ${moved.toSpotId}
					`;
					expect(landedSpot.lane_id).toBe(targetLaneId);

					// The old source spot is now free (no active claim references it, Req 4.1).
					expect(await activeOnSpot(fromSpotId, now)).toBe(0);

					// Status, member_id and member_display are unchanged (Req 4.1).
					const [after] = await db
						.select({
							status: claim.status,
							memberId: claim.memberId,
							memberDisplay: claim.memberDisplay,
							spotId: claim.spotId
						})
						.from(claim)
						.where(eq(claim.id, placed.claimId));
					expect(after.status).toBe(before.status);
					expect(after.memberId).toBe(before.memberId);
					expect(after.memberDisplay).toBe(before.memberDisplay);
					expect(after.spotId).toBe(moved.toSpotId);

					// Availability shifts by exactly one each way: source +1, target -1 (Req 4.2).
					const sourceAvailAfter = await availableFor(swimId, sourceLaneId, now);
					const targetAvailAfter = await availableFor(swimId, targetLaneId, now);
					expect(sourceAvailAfter).toBe(sourceAvailBefore + 1);
					expect(targetAvailAfter).toBe(targetAvailBefore - 1);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 10: Move to a full target lane
	// is rejected with no swap — when the target lane has zero free spots,
	// moveClaim returns `lane_full`, the claim stays in its source lane
	// unchanged, and no claim in the target lane is displaced.
	// Validates: Requirements 4.3
	it('Property 10: move to a full target lane is rejected with no swap', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 10 }), // source lane size
				fc.integer({ min: 1, max: 10 }), // target lane size (filled to capacity)
				async (sourceSpots, targetSpots) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, sourceLaneId, targetLaneId } = await seedOpenSwimTwoLanes(
						events,
						sourceSpots,
						targetSpots,
						now
					);

					// Fill the TARGET lane completely — zero free spots.
					const targetClaims = await fill(swimId, targetLaneId, targetSpots, now);
					const targetSpotIds = new Set(targetClaims.map((c) => c.spotId));
					// Snapshot which claim occupies each target spot, to prove no displacement.
					const occupantBefore = new Map(targetClaims.map((c) => [c.spotId, c.claimId]));

					// The claim to move: one active claim in the source lane.
					const member = identity();
					const placed = await claims.fastClaim(swimId, sourceLaneId, member, now);
					expect(placed.ok).toBe(true);
					if (!placed.ok) return;
					const fromSpotId = placed.spotId;

					const sourceAvailBefore = await availableFor(swimId, sourceLaneId, now);
					const targetAvailBefore = await availableFor(swimId, targetLaneId, now);
					expect(targetAvailBefore).toBe(0);

					// The source claim's status before the (rejected) move.
					const [before] = await db
						.select({ status: claim.status })
						.from(claim)
						.where(eq(claim.id, placed.claimId));

					const moved = await claims.moveClaim(swimId, placed.claimId, targetLaneId, now);

					// Rejected with lane_full (Req 4.3).
					expect(moved.ok).toBe(false);
					if (moved.ok) return;
					expect(moved.error).toBe('lane_full');

					// The moved claim is unchanged: still active, still on its source spot,
					// same status as before.
					const [after] = await db
						.select({ status: claim.status, spotId: claim.spotId })
						.from(claim)
						.where(eq(claim.id, placed.claimId));
					expect(after.spotId).toBe(fromSpotId);
					expect(after.status).toBe(before.status);
					expect(await activeOnSpot(fromSpotId, now)).toBe(1);

					// No claim in the target lane was displaced: every target spot still
					// carries its original occupying claim, still active (Req 4.3 — no swap).
					for (const spotId of targetSpotIds) {
						const [row] = await sql<{ id: string; status: string }[]>`
							select id, status from claim
							where spot_id = ${spotId}
							  and status in ('reserved','confirmed')
							  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
						`;
						expect(row).toBeDefined();
						expect(row.id).toBe(occupantBefore.get(spotId));
					}

					// Availability on both lanes is unchanged.
					expect(await availableFor(swimId, sourceLaneId, now)).toBe(sourceAvailBefore);
					expect(await availableFor(swimId, targetLaneId, now)).toBe(0);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService.moveClaim properties (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
