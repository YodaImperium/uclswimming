// src/lib/server/services/claim-service.admin-invariants.property.test.ts
//
// Tasks 7.1, 7.2, 7.3 — the load-bearing invariants of the admin write paths,
// exercised against REAL PostgreSQL (not a mock), consolidated into one file so
// the schema is rebuilt once and the harness is shared across all three groups.
//
// Feature: admin-signup-management
//   Property 1:  Capacity invariant preserved across admin operations under
//                concurrency (Validates Requirements 4.7, 5.1) — Task 7.1,
//                HIGHEST PRIORITY.
//   Property 2:  One active claim per member per event preserved, including
//                synthetic ids (Validates Requirements 3.7, 5.2) — Task 7.2.
//   Property 11: Admin add and move override the release-time gate while a
//                member fastClaim is still rejected as not_open
//                (Validates Requirements 3.5, 4.4, 5.3) — Task 7.3.
//
// The capacity (Property 1) and per-member (Property 2) guarantees depend on
// `FOR UPDATE SKIP LOCKED` + the `one_active_claim_per_spot` /
// `one_active_claim_per_swim_per_member` partial unique indexes, so they MUST
// run with genuinely overlapping transactions on a real database. A DEDICATED
// postgres.js pool whose `max` exceeds the concurrency factor k is used so all k
// transactions can run at once — otherwise connection pooling would serialize
// them and the race would not be real (mirrors claim-service.concurrency.test.ts
// and claim-service.per-member.test.ts).
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import {
	ClaimService,
	SYNTHETIC_MEMBER_PREFIX,
	generateSyntheticMemberId,
	type ClaimIdentity
} from './claim-service';
import { EventService } from './event-service';
import * as schema from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;
const MAX_K = 16;

const DATABASE_URL = process.env.DATABASE_URL as string;

/** A fresh real-member identity (distinct member per call). */
function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

describe.skipIf(!hasRealDb)('ClaimService admin invariants (real PostgreSQL)', () => {
	let sql: postgres.Sql; // schema-rebuild + truncation + assertion client
	let poolClient: postgres.Sql; // dedicated pool for the ClaimService under test
	let events: EventService;
	let claims: ClaimService;

	beforeAll(async () => {
		sql = await rebuildSchema();
		// A pool large enough that every one of the k concurrent transactions gets
		// its own connection — this is what makes the race genuinely concurrent
		// rather than silently serialized by the pool.
		poolClient = postgres(DATABASE_URL, { max: MAX_K + 4, onnotice: () => {} });
		const poolDb = drizzle(poolClient, { schema });
		events = new EventService(poolDb);
		claims = new ClaimService(poolDb);
	}, 60_000);

	afterAll(async () => {
		if (poolClient) await poolClient.end({ timeout: 5 });
		if (sql) await sql.end({ timeout: 5 });
	});

	// --- Shared seed + assertion helpers ------------------------------------

	/**
	 * Create an OPEN event (release time already in the past) with the given named
	 * lanes. Returns the event id and a name->laneId map.
	 */
	async function seedOpenSwim(
		lanes: { name: string; spotCount: number }[]
	): Promise<{ swimId: string; laneIds: Record<string, string> }> {
		const now = new Date();
		const swim = new Date(now.getTime() + 365 * 86_400_000);
		const swimDate = swim.toISOString().slice(0, 10);
		const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error("seed week failed: " + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error("seed swim failed: " + JSON.stringify(added));
	const swimId = added.swimId;

		const replaced = await events.replaceLaneConfiguration(swimId, lanes);
		if (!replaced.ok) throw new Error('seed lanes failed: ' + JSON.stringify(replaced));

		const rows = await poolClient<{ id: string; name: string }[]>`
			select id, name from lane where swim_id = ${swimId}
		`;
		const laneIds: Record<string, string> = {};
		for (const r of rows) laneIds[r.name] = r.id;
		return { swimId, laneIds };
	}

	/**
	 * Create an event whose release time is LATER than `now` (not yet open) with
	 * the given lanes. Used by Property 11 to prove the admin paths override the
	 * release-time gate.
	 */
	async function seedUnreleasedEvent(
		now: Date,
		lanes: { name: string; spotCount: number }[]
	): Promise<{ swimId: string; laneIds: Record<string, string> }> {
		const swim = new Date(now.getTime() + 365 * 86_400_000);
		const swimDate = swim.toISOString().slice(0, 10);
		// Release one hour in the FUTURE relative to the test clock.
		const week = await events.createWeek({ releaseTime: new Date(now.getTime() + 3_600_000) });
	if (!week.ok) throw new Error("seed week failed: " + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error("seed swim failed: " + JSON.stringify(added));
	const swimId = added.swimId;

		const replaced = await events.replaceLaneConfiguration(swimId, lanes);
		if (!replaced.ok) throw new Error('seed lanes failed: ' + JSON.stringify(replaced));

		const rows = await poolClient<{ id: string; name: string }[]>`
			select id, name from lane where swim_id = ${swimId}
		`;
		const laneIds: Record<string, string> = {};
		for (const r of rows) laneIds[r.name] = r.id;
		return { swimId, laneIds };
	}

	/** Count ACTIVE claims (reserved-unexpired or confirmed) for a lane right now. */
	async function activeClaimCount(laneId: string, now: Date): Promise<number> {
		const spotIds = (
			await poolClient<{ id: string }[]>`select id from spot where lane_id = ${laneId}`
		).map((r) => r.id);
		if (spotIds.length === 0) return 0;
		const rows = await poolClient<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where spot_id in ${poolClient(spotIds)}
			  and status in ('reserved','confirmed')
			  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
		`;
		return Number(rows[0].n);
	}

	/** Count ACTIVE claims for a member in an event under the shared lazy-expiry rule. */
	async function activeMemberClaims(
		swimId: string,
		memberId: string,
		now: Date
	): Promise<number> {
		const rows = await poolClient<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where swim_id = ${swimId}
			  and member_id = ${memberId}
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

	// =====================================================================
	// Task 7.1 — Property 1 (HIGHEST PRIORITY): capacity invariant under
	// concurrency across the admin write paths.
	// =====================================================================

	// Feature: admin-signup-management, Property 1: Capacity invariant preserved
	// across admin operations under concurrency — k genuinely concurrent
	// addManualClaim calls targeting a lane with a SINGLE free spot yield exactly
	// one success and k-1 lane_full/spot_taken rejections, and the lane ends with
	// exactly one active claim (never exceeding spot_count).
	// Validates: Requirements 4.7, 5.1
	it('Property 1: concurrent manual adds to the last free spot yield exactly one winner', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 2, max: MAX_K }), // concurrent attempts k
				fc.integer({ min: 1, max: 8 }), // lane spot_count n (we pre-fill n-1 so one is free)
				async (k, n) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneIds } = await seedOpenSwim([{ name: 'Lane A', spotCount: n }]);
					const laneId = laneIds['Lane A'];

					// Pre-fill n-1 spots, leaving EXACTLY one free spot.
					for (let i = 0; i < n - 1; i++) {
						const r = await claims.fastClaim(swimId, laneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
					}
					expect(await availableFor(swimId, laneId, now)).toBe(1);

					// Fire k manual adds GENUINELY concurrently: build every promise first,
					// then await together so their transactions overlap in the database.
					const attempts = Array.from({ length: k }, (_, i) =>
						claims.addManualClaim(swimId, laneId, `Admin Guest ${i}`, now)
					);
					const results = await Promise.all(attempts);

					const successes = results.filter((r) => r.ok);
					const rejections = results.filter((r) => !r.ok);

					// Exactly one winner for the single free spot.
					expect(successes).toHaveLength(1);
					expect(rejections).toHaveLength(k - 1);
					for (const r of rejections) {
						if (r.ok) continue;
						expect(['lane_full', 'spot_taken']).toContain(r.error);
					}

					// Capacity invariant: active claims never exceed spot_count — the lane
					// is now exactly full.
					const active = await activeClaimCount(laneId, now);
					expect(active).toBe(n);
					expect(active).toBeLessThanOrEqual(n);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 1 (mixed add/move contention): a
	// lane with a single free spot is contended by k concurrent writers that are a
	// mix of addManualClaim and moveClaim (each move sourced from a distinct
	// already-placed claim in another lane). Exactly one writer wins the spot; the
	// rest are lane_full/spot_taken. The target never exceeds its spot_count.
	// Validates: Requirements 4.7, 5.1
	it('Property 1: concurrent add + move into the last free spot yield exactly one winner', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 6 }), // number of concurrent ADD attempts
				fc.integer({ min: 1, max: 6 }), // number of concurrent MOVE attempts
				fc.integer({ min: 1, max: 6 }), // target lane spot_count n (pre-filled to n-1)
				async (addCount, moveCount, n) => {
					await truncateAll(sql);
					const now = new Date();
					const k = addCount + moveCount;
					// A roomy source lane to hold the claims the moves will re-point, and a
					// target lane we squeeze down to a single free spot.
					const { swimId, laneIds } = await seedOpenSwim([
						{ name: 'Source', spotCount: moveCount + 2 },
						{ name: 'Target', spotCount: n }
					]);
					const sourceLaneId = laneIds['Source'];
					const targetLaneId = laneIds['Target'];

					// Pre-fill the TARGET lane to n-1 so exactly one spot is free.
					for (let i = 0; i < n - 1; i++) {
						const r = await claims.fastClaim(swimId, targetLaneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
					}
					expect(await availableFor(swimId, targetLaneId, now)).toBe(1);

					// Place `moveCount` active claims in the SOURCE lane to be moved.
					const movable: string[] = [];
					for (let i = 0; i < moveCount; i++) {
						const r = await claims.fastClaim(swimId, sourceLaneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
						movable.push(r.claimId);
					}

					// Build all k contending operations, then await them together.
					const addAttempts = Array.from({ length: addCount }, (_, i) =>
						claims.addManualClaim(swimId, targetLaneId, `Guest ${i}`, now)
					);
					const moveAttempts = movable.map((claimId) =>
						claims.moveClaim(swimId, claimId, targetLaneId, now)
					);
					const results = await Promise.all([...addAttempts, ...moveAttempts]);

					const successes = results.filter((r) => r.ok);
					const rejections = results.filter((r) => !r.ok);

					// Exactly one writer claimed the single free target spot.
					expect(successes).toHaveLength(1);
					expect(rejections).toHaveLength(k - 1);
					for (const r of rejections) {
						if (r.ok) continue;
						expect(['lane_full', 'spot_taken']).toContain(r.error);
					}

					// Capacity invariant on the target: now exactly full, never over.
					const active = await activeClaimCount(targetLaneId, now);
					expect(active).toBe(n);
					expect(active).toBeLessThanOrEqual(n);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 1 (invariant across a randomized
	// sequence): across randomized lane sizes, interleaved adds, moves and
	// removes, the number of active claims in EVERY lane never exceeds its
	// spot_count after every step.
	// Validates: Requirements 4.7, 5.1
	it('Property 1: active claims never exceed spot_count after every interleaved step', async () => {
		type Op = { kind: 'add'; lane: number } | { kind: 'move'; lane: number } | { kind: 'remove' };
		await fc.assert(
			fc.asyncProperty(
				// 2–3 lanes of size 1–4.
				fc.array(fc.integer({ min: 1, max: 4 }), { minLength: 2, maxLength: 3 }),
				// A sequence of operations to apply one after another.
				fc.array(
					fc.oneof(
						fc.record({ kind: fc.constant('add' as const), lane: fc.integer({ min: 0, max: 2 }) }),
						fc.record({ kind: fc.constant('move' as const), lane: fc.integer({ min: 0, max: 2 }) }),
						fc.record({ kind: fc.constant('remove' as const) })
					),
					{ minLength: 1, maxLength: 24 }
				),
				async (laneSizes, ops: Op[]) => {
					await truncateAll(sql);
					const now = new Date();
					const laneConfig = laneSizes.map((spotCount, i) => ({
						name: `Lane ${i}`,
						spotCount
					}));
					const { swimId, laneIds } = await seedOpenSwim(laneConfig);
					const laneIdList = laneConfig.map((l) => laneIds[l.name]);

					// Track the claims we have placed so moves/removes can target real ones.
					const placedClaims: string[] = [];

					const assertInvariant = async () => {
						for (let i = 0; i < laneIdList.length; i++) {
							const active = await activeClaimCount(laneIdList[i], now);
							expect(active).toBeLessThanOrEqual(laneSizes[i]);
						}
					};

					for (const op of ops) {
						if (op.kind === 'add') {
							const laneId = laneIdList[op.lane % laneIdList.length];
							const r = await claims.addManualClaim(swimId, laneId, 'Guest', now);
							if (r.ok) placedClaims.push(r.claimId);
							else expect(['lane_full', 'spot_taken', 'already_claimed']).toContain(r.error);
						} else if (op.kind === 'move') {
							if (placedClaims.length === 0) continue;
							const claimId = placedClaims[placedClaims.length - 1];
							const laneId = laneIdList[op.lane % laneIdList.length];
							const r = await claims.moveClaim(swimId, claimId, laneId, now);
							if (!r.ok) expect(['lane_full', 'spot_taken', 'not_active', 'not_found']).toContain(r.error);
						} else {
							if (placedClaims.length === 0) continue;
							const claimId = placedClaims.pop()!;
							const r = await claims.removeClaim(swimId, claimId);
							if (!r.ok) expect(['not_found', 'not_active']).toContain(r.error);
						}

						// The capacity invariant must hold after EVERY step.
						await assertInvariant();
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// =====================================================================
	// Task 7.2 — Property 2: one active claim per member per event preserved,
	// including synthetic ids.
	// =====================================================================

	// Feature: admin-signup-management, Property 2: One active claim per member
	// per event preserved, including synthetic ids — a second ACTIVE claim for the
	// same (event, synthetic member id) is rejected by the
	// `one_active_claim_per_swim_per_member` partial unique index with a 23505
	// unique violation, the exact condition addManualClaim maps to
	// already_claimed. Because the public addManualClaim mints a FRESH synthetic
	// id per call (so a natural duplicate cannot arise), we mirror the
	// claim-service.add-manual example approach: seed a known synthetic member id,
	// place a first active claim for it, then attempt a direct duplicate insert
	// for that same (event, member) pair and assert the DB rejects it. After every
	// step the member's active-claim count never exceeds one.
	// Validates: Requirements 3.7, 5.2
	it('Property 2: a second active claim for the same (event, synthetic member) is rejected', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 2, max: 8 }), // lane size (>= 2 so two distinct free spots exist)
				async (spotCount) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneIds } = await seedOpenSwim([
						{ name: 'Lane A', spotCount }
					]);
					const laneId = laneIds['Lane A'];

					// Two distinct free spots (ordered by position).
					const spots = await poolClient<{ id: string; position: number }[]>`
						select id, position from spot where lane_id = ${laneId} order by position
					`;
					expect(spots.length).toBeGreaterThanOrEqual(2);
					const [firstSpot, secondSpot] = spots;

					// A known synthetic member id (shape identical to what the service mints).
					const memberId = generateSyntheticMemberId();
					expect(memberId.startsWith(SYNTHETIC_MEMBER_PREFIX)).toBe(true);

					// First active (confirmed) claim for that synthetic member in this event.
					await poolClient`
						insert into claim (spot_id, swim_id, status, member_id, member_display, confirmed_at, admin_added)
						values (${firstSpot.id}, ${swimId}, 'confirmed', ${memberId}, 'Synthetic One', ${now.toISOString()}::timestamptz, true)
					`;

					// Invariant holds after the first placement.
					expect(await activeMemberClaims(swimId, memberId, now)).toBe(1);

					// A SECOND active claim for the SAME (event, member) on a DIFFERENT free
					// spot must be rejected by `one_active_claim_per_swim_per_member`
					// (23505) — the exact condition addManualClaim translates to
					// already_claimed (Admin Req 3.7 / 5.2).
					let rejected = false;
					let code: string | undefined;
					let constraint: string | undefined;
					try {
						await poolClient`
							insert into claim (spot_id, swim_id, status, member_id, member_display, confirmed_at, admin_added)
							values (${secondSpot.id}, ${swimId}, 'confirmed', ${memberId}, 'Synthetic Two', ${now.toISOString()}::timestamptz, true)
						`;
					} catch (err) {
						rejected = true;
						const e = err as { code?: string; constraint_name?: string; constraint?: string };
						code = e.code;
						constraint = e.constraint_name ?? e.constraint;
					}

					expect(rejected).toBe(true);
					expect(code).toBe('23505');
					expect(constraint).toBe('one_active_claim_per_swim_per_member');

					// Invariant preserved: still exactly one active claim for the member.
					expect(await activeMemberClaims(swimId, memberId, now)).toBe(1);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 2 (move preserves the invariant):
	// moving a member's single active claim between lanes via moveClaim keeps the
	// member at exactly one active claim per event — a move is a re-point of the
	// SAME row, never a second claim. After every move the per-member active count
	// is one.
	// Validates: Requirements 3.7, 5.2
	it('Property 2: moving a claim keeps the member at exactly one active claim', async () => {
		await fc.assert(
			fc.asyncProperty(
				// A sequence of target-lane choices to move the same claim through.
				fc.array(fc.integer({ min: 0, max: 2 }), { minLength: 1, maxLength: 10 }),
				async (targets) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneIds } = await seedOpenSwim([
						{ name: 'Lane 0', spotCount: 3 },
						{ name: 'Lane 1', spotCount: 3 },
						{ name: 'Lane 2', spotCount: 3 }
					]);
					const laneIdList = [laneIds['Lane 0'], laneIds['Lane 1'], laneIds['Lane 2']];

					// Place one real-member claim in Lane 0.
					const member = identity();
					const placed = await claims.fastClaim(swimId, laneIdList[0], member, now);
					expect(placed.ok).toBe(true);
					if (!placed.ok) return;

					expect(await activeMemberClaims(swimId, member.memberId, now)).toBe(1);

					for (const t of targets) {
						const targetLaneId = laneIdList[t % laneIdList.length];
						const r = await claims.moveClaim(swimId, placed.claimId, targetLaneId, now);
						// Whether the move lands or is rejected (e.g. moving within a lane that
						// is full of the claim itself), the member must still hold exactly one
						// active claim — never two.
						if (!r.ok) expect(['lane_full', 'spot_taken']).toContain(r.error);
						expect(await activeMemberClaims(swimId, member.memberId, now)).toBe(1);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// =====================================================================
	// Task 7.3 — Property 11: admin add and move override the release-time gate.
	// =====================================================================

	// Feature: admin-signup-management, Property 11: Admin add and move override
	// the release-time gate — for an event whose release time is LATER than now, a
	// member fastClaim is rejected as not_open, yet addManualClaim (free spot +
	// valid name) and moveClaim (free spot in the target) each SUCCEED, proving
	// the admin write paths override only the release-time gate while the member
	// path still enforces it.
	// Validates: Requirements 3.5, 4.4, 5.3
	it('Property 11: admin add and move succeed before release while member claim is not_open', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 6 }), // source lane size
				fc.integer({ min: 2, max: 6 }), // target lane size (>= 2 so a move has room)
				async (sourceSpots, targetSpots) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneIds } = await seedUnreleasedEvent(now, [
						{ name: 'Source', spotCount: sourceSpots },
						{ name: 'Target', spotCount: targetSpots }
					]);
					const sourceLaneId = laneIds['Source'];
					const targetLaneId = laneIds['Target'];

					// The member path HARD-gates on release time: a member fastClaim before
					// the release time is rejected as not_open and reserves nothing.
					const memberAttempt = await claims.fastClaim(
						swimId,
						sourceLaneId,
						identity(),
						now
					);
					expect(memberAttempt.ok).toBe(false);
					if (memberAttempt.ok) return;
					expect(memberAttempt.error).toBe('not_open');

					// An admin manual add with a valid name into a free spot SUCCEEDS despite
					// the event not being open yet (release gate overridden, Admin Req 3.5).
					const added = await claims.addManualClaim(swimId, sourceLaneId, 'Admin Guest', now);
					expect(added.ok).toBe(true);
					if (!added.ok) return;

					// And an admin move of that claim into the target lane SUCCEEDS despite
					// the event not being open yet (release gate overridden, Admin Req 4.4).
					const moved = await claims.moveClaim(swimId, added.claimId, targetLaneId, now);
					expect(moved.ok).toBe(true);
					if (!moved.ok) return;

					// The claim now lives on a spot in the TARGET lane.
					const [landed] = await poolClient<{ lane_id: string }[]>`
						select lane_id from spot where id = ${moved.toSpotId}
					`;
					expect(landed.lane_id).toBe(targetLaneId);

					// The member path remains gated even after the admin writes.
					const memberAgain = await claims.fastClaim(swimId, targetLaneId, identity(), now);
					expect(memberAgain.ok).toBe(false);
					if (memberAgain.ok) return;
					expect(memberAgain.error).toBe('not_open');
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService admin invariants (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
