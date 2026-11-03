// src/lib/server/services/claim-service.add-manual.test.ts
//
// Task 4.4 — example tests for ClaimService.addManualClaim rejection scenarios.
//
// Feature: admin-signup-management
//   Admin Req 3.7: a manual add that would create a SECOND active claim for the
//     same member id in the same swim is rejected as already_claimed and
//     creates no claim.
//   Admin Req 3.8: a manual add referencing a missing swim, or a lane that does
//     not exist / is not under the swim, is rejected as not_found and creates no
//     claim.
//
// These are concrete example tests (not property tests): each drives one precise
// rejection path through addManualClaim and asserts both the discriminated
// result and that the database is untouched.
//
// Note on Admin Req 3.7 (per-member backstop):
//   addManualClaim mints a FRESH synthetic member id (`admin:<uuid>`) on every
//   call and accepts no injected member id, so a per-member duplicate cannot
//   arise naturally through the public API. The backstop exists for the
//   invariant (23505 on `one_active_claim_per_swim_per_member`), which the
//   method maps to already_claimed. To exercise it we seed an active claim with
//   a KNOWN synthetic member id directly, then force a collision by inserting a
//   second active claim for that same (swim_id, member_id) directly at
//   the DB level, and assert the index rejects it with a unique violation (the
//   exact 23505 addManualClaim translates to already_claimed). This proves the
//   per-member invariant that backs the already_claimed result while staying
//   honest about the method's own id-minting behaviour.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
	ClaimService,
	SYNTHETIC_MEMBER_PREFIX,
	generateSyntheticMemberId
} from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

/**
 * Create an event whose release time is already in the past (so claims are
 * allowed) with a single custom lane of `spotCount` spots. Returns ids.
 */
async function seedOpenSwim(
	events: EventService,
	spotCount: number,
	now: Date
): Promise<{ swimId: string; laneId: string }> {
	const swimDt = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swimDt.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed: ' + JSON.stringify(week));

	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));
	const swimId = added.swimId;

	const replaced = await events.replaceLaneConfiguration(swimId, [{ name: 'Lane A', spotCount }]);
	if (!replaced.ok) throw new Error('seed lane failed: ' + JSON.stringify(replaced));

	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));
	return { swimId, laneId: l.id };
}

/**
 * The PostgreSQL unique-violation details (SQLSTATE + constraint name) found by
 * walking the error's `cause` chain, mirroring how claim-service.ts reads them:
 * Drizzle wraps the driver error, so `code`/`constraint_name` may live on a
 * nested `cause` rather than the top-level thrown error.
 */
function uniqueViolationInfo(err: unknown): { code?: string; constraint?: string } {
	let current: unknown = err;
	let code: string | undefined;
	let constraint: string | undefined;
	for (let depth = 0; depth < 5 && current != null; depth++) {
		if (typeof current === 'object') {
			const obj = current as Record<string, unknown>;
			if (code === undefined && typeof obj.code === 'string') code = obj.code;
			const name = obj.constraint_name ?? obj.constraint;
			if (constraint === undefined && typeof name === 'string' && name.length > 0) {
				constraint = name;
			}
		}
		current =
			typeof current === 'object' && current !== null && 'cause' in current
				? (current as { cause: unknown }).cause
				: undefined;
	}
	return { code, constraint };
}

/** Snapshot every claim row's (id, status, spotId, memberId) for an unchanged assertion. */
async function snapshotClaims(): Promise<
	Array<{ id: string; status: string; spotId: string; memberId: string }>
> {
	const rows = await db
		.select({
			id: claim.id,
			status: claim.status,
			spotId: claim.spotId,
			memberId: claim.memberId
		})
		.from(claim);
	return rows
		.map((r) => ({ id: r.id, status: r.status, spotId: r.spotId, memberId: r.memberId }))
		.sort((a, b) => a.id.localeCompare(b.id));
}

describe.skipIf(!hasRealDb)(
	'ClaimService.addManualClaim rejection scenarios (real PostgreSQL)',
	() => {
		let sql: postgres.Sql;
		const claims = new ClaimService();
		const events = new EventService();

		beforeAll(async () => {
			sql = await rebuildSchema();
		}, 60_000);

		afterAll(async () => {
			if (sql) await sql.end({ timeout: 5 });
		});

		// Admin Req 3.8: a manual add referencing an event that does not exist is
		// rejected as not_found and creates no claim. (With no matching event, the
		// lane cannot belong to it, so the lane-existence check fails -> not_found.)
		it('Admin Req 3.8: manual add to a missing swim returns not_found with no change', async () => {
			await truncateAll(sql);
			const now = new Date();
			// Seed a real swim + lane only so there is something to prove unchanged.
			const { laneId } = await seedOpenSwim(events, 2, now);

			const before = await snapshotClaims();

			// A random swim id that does not exist; the real lane is not under it.
			const res = await claims.addManualClaim(randomUUID(), laneId, 'Alice', now);
			expect(res.ok).toBe(false);
			if (res.ok) return;
			expect(res.error).toBe('not_found');

			const after = await snapshotClaims();
			expect(after).toEqual(before);
		});

		// Admin Req 3.8: a manual add to a lane id that does not exist anywhere is
		// rejected as not_found and creates no claim.
		it('Admin Req 3.8: manual add to a nonexistent lane returns not_found with no change', async () => {
			await truncateAll(sql);
			const now = new Date();
			const { swimId } = await seedOpenSwim(events, 2, now);

			const before = await snapshotClaims();

			// A random lane id that does not exist under this (or any) swim.
			const res = await claims.addManualClaim(swimId, randomUUID(), 'Bob', now);
			expect(res.ok).toBe(false);
			if (res.ok) return;
			expect(res.error).toBe('not_found');

			const after = await snapshotClaims();
			expect(after).toEqual(before);
		});

		// Admin Req 3.8: a manual add to a lane that EXISTS but belongs to a
		// DIFFERENT event (a foreign lane) is rejected as not_found and creates no
		// claim — the lane must be under the referenced event.
		it('Admin Req 3.8: manual add to a lane under a different swim returns not_found with no change', async () => {
			await truncateAll(sql);
			const now = new Date();
			const swimA = await seedOpenSwim(events, 2, now);
			const swimB = await seedOpenSwim(events, 2, now);

			const before = await snapshotClaims();

			// Lane B is a real lane, but not under swim A.
			const res = await claims.addManualClaim(swimA.swimId, swimB.laneId, 'Carol', now);
			expect(res.ok).toBe(false);
			if (res.ok) return;
			expect(res.error).toBe('not_found');

			const after = await snapshotClaims();
			expect(after).toEqual(before);
		});

		// Admin Req 3.7 (per-member backstop): a second ACTIVE claim for the same
		// (swim_id, member_id) is rejected by the
		// `one_active_claim_per_swim_per_member` partial unique index with a 23505
		// unique violation — the exact error addManualClaim maps to already_claimed.
		//
		// addManualClaim mints a fresh synthetic id per call, so a natural duplicate
		// is impossible; we therefore seed a known synthetic member id, place a first
		// active claim for it, then attempt a direct duplicate insert for that same
		// (swim, member) pair and assert the DB rejects it. This asserts the
		// invariant that backs the already_claimed result (as the task directs).
		it('Admin Req 3.7: a second active claim for the same (swim, synthetic member) is rejected by the per-member index', async () => {
			await truncateAll(sql);
			const now = new Date();
			const { swimId, laneId } = await seedOpenSwim(events, 3, now);

			// The two free spots we will target (ordered by position).
			const spots = await db
				.select({ id: spot.id, position: spot.position })
				.from(spot)
				.where(eq(spot.laneId, laneId));
			const ordered = spots.sort((a, b) => a.position - b.position);
			expect(ordered.length).toBeGreaterThanOrEqual(2);
			const [firstSpot, secondSpot] = ordered;

			// A known synthetic member id (shape identical to what the service mints).
			const memberId = generateSyntheticMemberId();
			expect(memberId.startsWith(SYNTHETIC_MEMBER_PREFIX)).toBe(true);

			// First active (confirmed) claim for that synthetic member in this swim.
			await db.insert(claim).values({
				spotId: firstSpot.id,
				swimId,
				status: 'confirmed',
				memberId,
				memberDisplay: 'Synthetic One',
				confirmedAt: now,
				adminAdded: true
			});

			const before = await snapshotClaims();
			expect(before).toHaveLength(1);

			// A SECOND active claim for the SAME (swim, member) on a DIFFERENT free
			// spot must be rejected by `one_active_claim_per_swim_per_member` (23505).
			// This is the exact invariant addManualClaim translates to already_claimed.
			let rejected = false;
			let info: { code?: string; constraint?: string } = {};
			try {
				await db.insert(claim).values({
					spotId: secondSpot.id,
					swimId,
					status: 'confirmed',
					memberId,
					memberDisplay: 'Synthetic Two',
					confirmedAt: now,
					adminAdded: true
				});
			} catch (err) {
				rejected = true;
				info = uniqueViolationInfo(err);
			}

			expect(rejected).toBe(true);
			// SQLSTATE 23505 on the per-member index — the exact condition
			// addManualClaim's catch block translates to already_claimed (Admin Req 3.7).
			expect(info.code).toBe('23505');
			expect(info.constraint).toBe('one_active_claim_per_swim_per_member');

			// No second claim was created: still exactly the one seeded row, unchanged.
			const after = await snapshotClaims();
			expect(after).toEqual(before);

			// And exactly one active claim for the member in this swim.
			const active = await db
				.select({ id: claim.id })
				.from(claim)
				.where(and(eq(claim.swimId, swimId), eq(claim.memberId, memberId)));
			expect(active).toHaveLength(1);
		});
	}
);

describe.skipIf(hasRealDb)(
	'ClaimService.addManualClaim rejection scenarios (no database configured)',
	() => {
		it('skips DB-backed tests when no real database is configured', () => {
			expect(hasRealDb).toBe(false);
			console.info(skipReason);
		});
	}
);
