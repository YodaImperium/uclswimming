// src/lib/server/services/claim-service.manual-add.property.test.ts
//
// Task 4.3 — property tests for ClaimService.addManualClaim (Admin Requirement 3).
//
// Feature: admin-signup-management
//   Property 5: Manual add creates an admin-added confirmed claim in a free spot
//               (Validates Requirement 3.1)
//   Property 6: Synthetic member ids are unique and disjoint from real ids
//               (Validates Requirement 3.2)
//   Property 7: Display name is accepted exactly when its trimmed length is 1 to 80
//               (Validates Requirements 3.3, 3.4)
//   Property 8: Manual add to a full lane is rejected and creates nothing
//               (Validates Requirement 3.6)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly,
// following the same harness conventions as the other claim-service property
// tests (see claim-service.remove.property.test.ts / claim-service.claim.test.ts).
// Property 6 is a pure unit property (synthetic-id minting) and needs no DB, so
// it lives in its own always-run describe. The Task 4.4 example tests for the
// already_claimed / not_found rejection paths live in a sibling example file.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
	ClaimService,
	DISPLAY_NAME_MAX,
	DISPLAY_NAME_MIN,
	SYNTHETIC_MEMBER_PREFIX,
	generateSyntheticMemberId,
	type ClaimIdentity
} from './claim-service';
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
 * Create an OPEN swim (its week's release time already in the past) with a
 * single custom lane of `spotCount` spots. Returns the swim and lane ids.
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

// ---------------------------------------------------------------------------
// Property 6 — pure, no database. Synthetic-id minting is a pure function, so
// this property runs unconditionally (it does not depend on hasRealDb).
// ---------------------------------------------------------------------------

describe('ClaimService synthetic member id minting (pure)', () => {
	// Feature: admin-signup-management, Property 6: Synthetic member ids are
	// unique and disjoint from real ids — every minted id starts with the
	// `admin:` prefix, all ids across many mints are unique, and none ever equals
	// a non-prefixed (Entra-style) id.
	// Validates: Requirements 3.2
	it('Property 6: synthetic ids are prefixed, unique, and disjoint from real ids', () => {
		fc.assert(
			fc.property(
				// How many ids to mint per run (>= 2 so uniqueness is meaningful).
				fc.integer({ min: 2, max: 64 }),
				// A batch of arbitrary non-prefixed, Entra-style ids to check disjointness
				// against. Constrained to strings that do NOT start with `admin:`.
				fc.array(
					fc
						.string({ minLength: 0, maxLength: 40 })
						.filter((s) => !s.startsWith(SYNTHETIC_MEMBER_PREFIX)),
					{ maxLength: 16 }
				),
				(count, realIds) => {
					const minted = Array.from({ length: count }, () => generateSyntheticMemberId());

					// Every minted id carries the `admin:` namespace prefix.
					for (const id of minted) {
						expect(id.startsWith(SYNTHETIC_MEMBER_PREFIX)).toBe(true);
					}

					// All minted ids are unique across the batch.
					expect(new Set(minted).size).toBe(minted.length);

					// No minted id ever equals a non-prefixed (Entra-style) id.
					const realSet = new Set(realIds);
					for (const id of minted) {
						expect(realSet.has(id)).toBe(false);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

// ---------------------------------------------------------------------------
// Properties 5, 7, 8 — DB-backed against real PostgreSQL.
// ---------------------------------------------------------------------------

describe.skipIf(!hasRealDb)('ClaimService.addManualClaim properties (real PostgreSQL)', () => {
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

	/** Count ALL claim rows in a swim, regardless of status. */
	async function totalClaims(swimId: string): Promise<number> {
		const rows = await sql<{ n: number }[]>`
			select count(*)::int as n from claim where swim_id = ${swimId}
		`;
		return Number(rows[0].n);
	}

	// Feature: admin-signup-management, Property 5: Manual add creates an
	// admin-added confirmed claim in a free spot — for any lane with a free spot
	// and a valid display name, addManualClaim creates a claim with status
	// 'confirmed', admin_added true, the entered (trimmed) display name, a
	// synthetic member id, occupying a previously-free spot of the lane.
	// Validates: Requirements 3.1
	it('Property 5: manual add creates an admin-added confirmed claim in a free spot', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 12 }), // lane size
				fc.integer({ min: 0, max: 11 }), // spots to pre-fill (clamped to size - 1)
				// A valid display name with surrounding whitespace to prove trimming.
				fc
					.string({ minLength: DISPLAY_NAME_MIN, maxLength: DISPLAY_NAME_MAX })
					.map((s) => s.trim())
					.filter((s) => s.length >= DISPLAY_NAME_MIN && s.length <= DISPLAY_NAME_MAX),
				async (spotCount, preFillRequested, core) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenSwim(events, spotCount, now);

					// Pre-fill some spots, always leaving at least one free spot.
					const preFill = Math.min(preFillRequested, spotCount - 1);
					for (let i = 0; i < preFill; i++) {
						const r = await claims.fastClaim(swimId, laneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
					}

					const availBefore = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availBefore).toBe(spotCount - preFill);
					expect(availBefore).toBeGreaterThan(0);

					// Submit the display name with surrounding whitespace — the stored
					// name must be the trimmed value (Req 3.1).
					const entered = `  ${core}  `;
					const res = await claims.addManualClaim(swimId, laneId, entered, now);
					expect(res.ok).toBe(true);
					if (!res.ok) return;

					// Synthetic member id was minted and returned (Req 3.1/3.2).
					expect(res.memberId.startsWith(SYNTHETIC_MEMBER_PREFIX)).toBe(true);

					// The created claim has the expected shape.
					const [row] = await db
						.select({
							status: claim.status,
							adminAdded: claim.adminAdded,
							memberId: claim.memberId,
							memberDisplay: claim.memberDisplay,
							spotId: claim.spotId,
							confirmedAt: claim.confirmedAt
						})
						.from(claim)
						.where(eq(claim.id, res.claimId));

					expect(row.status).toBe('confirmed');
					expect(row.adminAdded).toBe(true);
					expect(row.memberId).toBe(res.memberId);
					expect(row.memberDisplay).toBe(core); // trimmed
					expect(row.spotId).toBe(res.spotId);
					expect(row.confirmedAt).not.toBeNull();

					// The claim occupies its spot: exactly one active claim on it.
					expect(await activeOnSpot(res.spotId, now)).toBe(1);

					// The lane's available count fell by exactly one.
					const availAfter = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availAfter).toBe(availBefore - 1);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 7: Display name is accepted
	// exactly when its trimmed length is 1 to 80 — names trimming to a length in
	// [1,80] are accepted and create an admin-added claim; names trimming to empty
	// or to a length greater than 80 are rejected with `validation` and create
	// nothing.
	// Validates: Requirements 3.3, 3.4
	it('Property 7: display name accepted iff trimmed length is in [1,80]', async () => {
		await fc.assert(
			fc.asyncProperty(
				// Build candidate names across the whole acceptance boundary: a trimmed
				// core of length 0..100 wrapped in arbitrary surrounding whitespace.
				fc.integer({ min: 0, max: 100 }).chain((coreLen) =>
					fc.record({
						core: fc.constant('x'.repeat(coreLen)),
						lead: fc.stringMatching(/^[ \t\n]{0,5}$/),
						trail: fc.stringMatching(/^[ \t\n]{0,5}$/)
					})
				),
				async ({ core, lead, trail }) => {
					await truncateAll(sql);
					const now = new Date();
					// A lane with plenty of room so capacity never interferes: the ONLY
					// thing that can reject is display-name validation.
					const { swimId, laneId } = await seedOpenSwim(events, 4, now);

					const entered = `${lead}${core}${trail}`;
					const trimmedLen = entered.trim().length;
					const shouldAccept = trimmedLen >= DISPLAY_NAME_MIN && trimmedLen <= DISPLAY_NAME_MAX;

					const res = await claims.addManualClaim(swimId, laneId, entered, now);

					if (shouldAccept) {
						expect(res.ok).toBe(true);
						if (!res.ok) return;
						// Exactly one claim created, storing the trimmed name.
						expect(await totalClaims(swimId)).toBe(1);
						const [row] = await db
							.select({ memberDisplay: claim.memberDisplay })
							.from(claim)
							.where(eq(claim.id, res.claimId));
						expect(row.memberDisplay).toBe(entered.trim());
					} else {
						expect(res.ok).toBe(false);
						if (res.ok) return;
						expect(res.error).toBe('validation');
						if (res.error !== 'validation') return;
						expect(res.fieldErrors.some((e) => e.field === 'displayName')).toBe(true);
						// Nothing was created.
						expect(await totalClaims(swimId)).toBe(0);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: admin-signup-management, Property 8: Manual add to a full lane is
	// rejected and creates nothing — once every spot in a lane holds an active
	// claim, a further addManualClaim returns `lane_full` and creates no claim
	// (the claim count is unchanged).
	// Validates: Requirements 3.6
	it('Property 8: manual add to a full lane is rejected and creates nothing', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 10 }), // lane size
				async (spotCount) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenSwim(events, spotCount, now);

					// Fill EVERY spot with an active claim (distinct members).
					for (let i = 0; i < spotCount; i++) {
						const r = await claims.fastClaim(swimId, laneId, identity(), now);
						expect(r.ok).toBe(true);
						if (!r.ok) return;
					}

					const availBefore = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availBefore).toBe(0);

					const before = await totalClaims(swimId);

					// A manual add with a perfectly valid name must still be rejected.
					const res = await claims.addManualClaim(swimId, laneId, 'Jane Doe', now);
					expect(res.ok).toBe(false);
					if (res.ok) return;
					expect(res.error).toBe('lane_full');

					// No claim was created: the total is unchanged.
					expect(await totalClaims(swimId)).toBe(before);

					// Availability is still zero.
					const availAfter = (await claims.availability(swimId, now)).find(
						(l) => l.laneId === laneId
					)!.available;
					expect(availAfter).toBe(0);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService.addManualClaim properties (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
