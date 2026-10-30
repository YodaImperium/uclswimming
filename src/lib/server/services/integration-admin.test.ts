// src/lib/server/services/integration-admin.test.ts
//
// Task 10.2 (admin-signup-management) — END-TO-END INTEGRATION TESTS for the
// admin signup-management operations, driven at the SERVICE layer against REAL
// PostgreSQL (guarded by `hasRealDb`). These exercise the full remove -> add ->
// move flow across EventService + ClaimService exactly as the route actions wire
// them, with no browser, so they run reliably in CI without chromium.
//
// Flows covered (deterministic, example-based; fast-check not required here):
//   1. Add a person BEFORE release time (the release-time gate is overridden,
//      Admin Req 3.5) then SEE them in getEventForAdmin as an admin-added
//      confirmed claim (Admin Req 3.1 + 1.4 projection).
//   2. MOVE that person to another lane, retaining identity — the claim keeps its
//      id, member id, and display name; source frees, target fills (Admin Req
//      4.1, 4.2).
//   3. REMOVE the claim, freeing the spot and restoring lane availability
//      (Admin Req 2.1, 2.2).
//   4. A MOVE into a FULL target lane is rejected with `lane_full` and performs
//      NO swap — the source claim is unchanged and no target claim is displaced
//      (Admin Req 4.3).
//
// Every test asserts, per `expect.requireAssertions`.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { eq } from 'drizzle-orm';
import * as schema from '../db/schema';
import { claim, lane, spot } from '../db/schema';
import { EventService } from './event-service';
import { ClaimService, SYNTHETIC_MEMBER_PREFIX } from './claim-service';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

describe.skipIf(!hasRealDb)('Admin signup-management end-to-end integration (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	let db: ReturnType<typeof drizzle<typeof schema>>;
	let events: EventService;
	let claims: ClaimService;

	beforeAll(async () => {
		sql = await rebuildSchema();
		db = drizzle(sql, { schema });
		events = new EventService(db);
		claims = new ClaimService(db);
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	beforeEach(async () => {
		await truncateAll(sql);
	});

	/**
	 * Seed an event whose RELEASE TIME IS IN THE FUTURE (not yet open to members)
	 * but whose swim datetime is later still (so release <= swim holds). This lets
	 * the admin operations exercise the release-gate override (Admin Req 3.5, 4.4).
	 * Returns the event id.
	 */
	async function seedNotYetOpenEvent(now: Date): Promise<string> {
		const swim = new Date(now.getTime() + 365 * 86_400_000);
		const created = await events.createEvent(
			{
				swimDate: swim.toISOString().slice(0, 10),
				swimTime: '18:00',
				// Release a week from now — the event is NOT yet open to members.
				releaseTime: new Date(now.getTime() + 7 * 86_400_000)
			},
			now
		);
		expect(created.ok).toBe(true);
		if (!created.ok) throw new Error('seed event failed');
		return created.eventId;
	}

	/** Return the admin lane views sorted by name for stable [A, B, …] access. */
	async function adminLanes(eventId: string, now: Date) {
		const admin = await events.getEventForAdmin(eventId, now);
		expect(admin.ok).toBe(true);
		if (!admin.ok) throw new Error('admin view failed');
		return [...admin.lanes].sort((a, b) => a.name.localeCompare(b.name));
	}

	it(
		'add before release -> appears in admin view -> move retains identity -> remove frees the spot (Admin Req 3.5, 3.1, 4.1, 4.2, 2.1, 2.2)',
		async () => {
			const now = new Date();
			const eventId = await seedNotYetOpenEvent(now);

			const lanesBefore = await adminLanes(eventId, now);
			expect(lanesBefore).toHaveLength(3); // default High/Intermediate/Low
			const source = lanesBefore[0];
			const target = lanesBefore[1];
			const sourceCapacity = source.spotCount;
			const targetCapacity = target.spotCount;

			// A member fast-claim is rejected because the event is NOT yet open —
			// this establishes the gate the admin add then overrides.
			const memberClaim = await claims.fastClaim(
				eventId,
				source.laneId,
				{ memberId: 'member-x', memberDisplay: 'Member X' },
				now
			);
			expect(memberClaim.ok).toBe(false);
			if (!memberClaim.ok) expect(memberClaim.error).toBe('not_open');

			// 1. Admin manually adds a person BEFORE release time (gate overridden,
			//    Admin Req 3.5). The add succeeds with a synthetic member id.
			const added = await claims.addManualClaim(eventId, source.laneId, '  Jordan Admin  ', now);
			expect(added.ok).toBe(true);
			if (!added.ok) throw new Error('addManualClaim failed');
			expect(added.memberId.startsWith(SYNTHETIC_MEMBER_PREFIX)).toBe(true);

			// 2. The admin view now shows them as an admin-added confirmed claim in
			//    the source lane (Admin Req 3.1, 1.4 projection). Display name trimmed.
			const afterAdd = await adminLanes(eventId, now);
			const sourceAfterAdd = afterAdd.find((l) => l.laneId === source.laneId)!;
			const occupiedAfterAdd = sourceAfterAdd.spots.filter((s) => s.claimId !== null);
			expect(occupiedAfterAdd).toHaveLength(1);
			expect(occupiedAfterAdd[0].claimId).toBe(added.claimId);
			expect(occupiedAfterAdd[0].occupantDisplay).toBe('Jordan Admin');
			expect(occupiedAfterAdd[0].adminAdded).toBe(true);
			// Source availability dropped by one; target untouched.
			expect(sourceAfterAdd.spots.filter((s) => s.claimId === null)).toHaveLength(
				sourceCapacity - 1
			);

			// Capture the claim's identity BEFORE the move to assert it is retained.
			const [beforeMove] = await db
				.select({
					status: claim.status,
					memberId: claim.memberId,
					memberDisplay: claim.memberDisplay,
					spotId: claim.spotId
				})
				.from(claim)
				.where(eq(claim.id, added.claimId));
			const fromSpotId = beforeMove.spotId;

			// 3. Move the person to another lane (Admin Req 4.1, 4.2). Gate overridden
			//    again (still before release). Identity (status/member/display) retained.
			const moved = await claims.moveClaim(eventId, added.claimId, target.laneId, now);
			expect(moved.ok).toBe(true);
			if (!moved.ok) throw new Error('moveClaim failed');
			expect(moved.claimId).toBe(added.claimId);
			expect(moved.fromSpotId).toBe(fromSpotId);

			const [afterMoveRow] = await db
				.select({
					status: claim.status,
					memberId: claim.memberId,
					memberDisplay: claim.memberDisplay,
					spotId: claim.spotId
				})
				.from(claim)
				.where(eq(claim.id, added.claimId));
			// Same identity, new spot.
			expect(afterMoveRow.status).toBe(beforeMove.status);
			expect(afterMoveRow.memberId).toBe(beforeMove.memberId);
			expect(afterMoveRow.memberDisplay).toBe(beforeMove.memberDisplay);
			expect(afterMoveRow.spotId).toBe(moved.toSpotId);
			expect(afterMoveRow.spotId).not.toBe(fromSpotId);

			// Availability shifted: source back to full, target down by one (Req 4.2).
			const afterMove = await adminLanes(eventId, now);
			const sourceAfterMove = afterMove.find((l) => l.laneId === source.laneId)!;
			const targetAfterMove = afterMove.find((l) => l.laneId === target.laneId)!;
			expect(sourceAfterMove.spots.filter((s) => s.claimId !== null)).toHaveLength(0);
			expect(targetAfterMove.spots.filter((s) => s.claimId !== null)).toHaveLength(1);
			expect(targetAfterMove.spots.filter((s) => s.claimId === null)).toHaveLength(
				targetCapacity - 1
			);

			// 4. Remove the claim; its spot frees and the target lane returns to full
			//    availability (Admin Req 2.1, 2.2).
			const removed = await claims.removeClaim(eventId, added.claimId);
			expect(removed.ok).toBe(true);
			if (!removed.ok) throw new Error('removeClaim failed');
			expect(removed.spotId).toBe(moved.toSpotId);

			const [afterRemoveRow] = await db
				.select({ status: claim.status })
				.from(claim)
				.where(eq(claim.id, added.claimId));
			expect(afterRemoveRow.status).toBe('released');

			const afterRemove = await adminLanes(eventId, now);
			const targetAfterRemove = afterRemove.find((l) => l.laneId === target.laneId)!;
			expect(targetAfterRemove.spots.filter((s) => s.claimId !== null)).toHaveLength(0);
			expect(targetAfterRemove.spots.filter((s) => s.claimId === null)).toHaveLength(
				targetCapacity
			);
		}
	);

	it(
		'a move into a FULL target lane is rejected with lane_full and performs no swap (Admin Req 4.3)',
		async () => {
			const now = new Date();
			const eventId = await seedNotYetOpenEvent(now);

			// Create a small single-spot target lane and a source lane, so we can fill
			// the target completely and then attempt to move another claim into it.
			const [smallTarget] = await db
				.insert(lane)
				.values({ eventId, name: 'AAA Small Target', spotCount: 1 })
				.returning({ id: lane.id });
			await db.insert(spot).values({ laneId: smallTarget.id, position: 0 });

			const [sourceLane] = await db
				.insert(lane)
				.values({ eventId, name: 'AAB Source', spotCount: 2 })
				.returning({ id: lane.id });
			await db.insert(spot).values([
				{ laneId: sourceLane.id, position: 0 },
				{ laneId: sourceLane.id, position: 1 }
			]);

			// Fill the single-spot target lane (admin add, gate overridden).
			const occupant = await claims.addManualClaim(eventId, smallTarget.id, 'Target Occupant', now);
			expect(occupant.ok).toBe(true);
			if (!occupant.ok) throw new Error('seed target occupant failed');

			// Add a second person to the source lane — this is the one we try to move.
			const mover = await claims.addManualClaim(eventId, sourceLane.id, 'Would-be Mover', now);
			expect(mover.ok).toBe(true);
			if (!mover.ok) throw new Error('seed mover failed');

			const [moverBefore] = await db
				.select({ spotId: claim.spotId, status: claim.status })
				.from(claim)
				.where(eq(claim.id, mover.claimId));

			// Move the mover into the FULL target lane -> rejected lane_full (Req 4.3).
			const moved = await claims.moveClaim(eventId, mover.claimId, smallTarget.id, now);
			expect(moved.ok).toBe(false);
			if (!moved.ok) expect(moved.error).toBe('lane_full');

			// No swap, no change: the mover stays on its original source spot, and the
			// target occupant is undisturbed.
			const [moverAfter] = await db
				.select({ spotId: claim.spotId, status: claim.status })
				.from(claim)
				.where(eq(claim.id, mover.claimId));
			expect(moverAfter.spotId).toBe(moverBefore.spotId);
			expect(moverAfter.status).toBe(moverBefore.status);

			const [occupantAfter] = await db
				.select({ status: claim.status })
				.from(claim)
				.where(eq(claim.id, occupant.claimId));
			expect(occupantAfter.status).toBe('confirmed');

			// The target lane still holds exactly its one occupant — never exceeded.
			const lanesAfter = await adminLanes(eventId, now);
			const targetAfter = lanesAfter.find((l) => l.laneId === smallTarget.id)!;
			expect(targetAfter.spots.filter((s) => s.claimId !== null)).toHaveLength(1);
		}
	);
});

describe.skipIf(hasRealDb)('Admin signup-management integration (no database configured)', () => {
	it('skips DB-backed admin integration tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
