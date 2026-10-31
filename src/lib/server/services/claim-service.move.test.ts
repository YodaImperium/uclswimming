// src/lib/server/services/claim-service.move.test.ts
//
// Task 5.3 — example tests for ClaimService.moveClaim rejection scenarios.
//
// Feature: admin-signup-management
//   Admin Req 4.5: moving a claim whose status is not active (released, or a
//     reserved claim already past its expiry under the lazy-expiry rule) is
//     rejected as not_active and changes no claim.
//   Admin Req 4.6: moving a claim id absent from the event, or moving to a target
//     lane that does not exist / is not under the event, is rejected as not_found
//     and changes no claim.
//
// These are concrete example tests (not property tests): each drives one precise
// rejection path through moveClaim and asserts both the discriminated result and
// that the database (claim rows: id, status, spotId) is untouched.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ClaimService, GRACE_PERIOD_MS, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

/**
 * Create an event whose release time is already in the past (so claims are
 * allowed) with the given lanes. Returns the event id and each lane's id in the
 * order the lanes were supplied.
 */
async function seedOpenSwim(
	events: EventService,
	lanes: Array<{ name: string; spotCount: number }>,
	now: Date
): Promise<{ swimId: string; laneIds: string[] }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed: ' + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));
	const swimId = added.swimId;

	const replaced = await events.replaceLaneConfiguration(swimId, lanes);
	if (!replaced.ok) throw new Error('seed lanes failed: ' + JSON.stringify(replaced));

	const rows = await db
		.select({ id: lane.id, name: lane.name })
		.from(lane)
		.where(eq(lane.swimId, swimId));
	// Map lane ids back in the order the caller supplied them by name.
	const byName = new Map(rows.map((r) => [r.name, r.id]));
	const laneIds = lanes.map((l) => {
		const id = byName.get(l.name);
		if (!id) throw new Error('seed lane missing: ' + l.name);
		return id;
	});
	return { swimId, laneIds };
}

/** Snapshot every claim row's (id, status, spotId) for an unchanged assertion. */
async function snapshotClaims(): Promise<Array<{ id: string; status: string; spotId: string }>> {
	const rows = await db
		.select({ id: claim.id, status: claim.status, spotId: claim.spotId })
		.from(claim);
	return rows
		.map((r) => ({ id: r.id, status: r.status, spotId: r.spotId }))
		.sort((a, b) => a.id.localeCompare(b.id));
}

describe.skipIf(!hasRealDb)('ClaimService.moveClaim rejection scenarios (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Admin Req 4.5: a claim that was released is not active, so a move is rejected
	// as not_active and no claim changes.
	it('Admin Req 4.5: moving a released claim returns not_active with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const {
			swimId,
			laneIds: [laneA, laneB]
		} = await seedOpenSwim(events, [{ name: 'Lane A', spotCount: 2 }, { name: 'Lane B', spotCount: 2 }], now);

		// Claim a spot in Lane A, then release it so the claim is non-active.
		const seeded = await claims.fastClaim(swimId, laneA, identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;
		const removed = await claims.removeClaim(swimId, seeded.claimId);
		expect(removed.ok).toBe(true);

		const before = await snapshotClaims();
		expect(before).toHaveLength(1);
		expect(before[0].status).toBe('released');

		// Attempt to move the now-released claim into Lane B.
		const res = await claims.moveClaim(swimId, seeded.claimId, laneB, now);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_active');

		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});

	// Admin Req 4.5: a reserved claim already past its expiry is non-active under
	// the shared lazy-expiry rule, so a move is rejected as not_active and nothing
	// changes — the expired row keeps its original spot and reserved status.
	it('Admin Req 4.5: moving a reserved-and-expired claim returns not_active with no change', async () => {
		await truncateAll(sql);
		const reservedAt = new Date();
		const {
			swimId,
			laneIds: [laneA, laneB]
		} = await seedOpenSwim(
			events,
			[{ name: 'Lane A', spotCount: 2 }, { name: 'Lane B', spotCount: 2 }],
			reservedAt
		);

		// Reserve a spot in Lane A; the reservation expires after the grace window.
		const seeded = await claims.fastClaim(swimId, laneA, identity(), reservedAt);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const before = await snapshotClaims();
		expect(before).toHaveLength(1);
		expect(before[0].status).toBe('reserved');

		// Move with a `now` strictly past the expiry: the claim is no longer active.
		const afterExpiry = new Date(reservedAt.getTime() + GRACE_PERIOD_MS + 60_000);
		const res = await claims.moveClaim(swimId, seeded.claimId, laneB, afterExpiry);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_active');

		// Nothing changed: still one reserved row sitting on its original spot.
		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});

	// Admin Req 4.6: a claim id that is not any claim in the event is rejected as
	// not_found and no claim changes.
	it('Admin Req 4.6: moving a nonexistent claim id returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const {
			swimId,
			laneIds: [laneA, laneB]
		} = await seedOpenSwim(events, [{ name: 'Lane A', spotCount: 2 }, { name: 'Lane B', spotCount: 2 }], now);

		// Seed one real active claim so we can prove it is left untouched.
		const seeded = await claims.fastClaim(swimId, laneA, identity(), now);
		expect(seeded.ok).toBe(true);

		const before = await snapshotClaims();

		const res = await claims.moveClaim(swimId, randomUUID(), laneB, now);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});

	// Admin Req 4.6: a claim that exists but belongs to a DIFFERENT event is not
	// "in the event" scoped by the request, so it is rejected as not_found and
	// neither event's claims change.
	it('Admin Req 4.6: moving a claim scoped to the wrong event returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const eventA = await seedOpenSwim(events, [{ name: 'Lane A', spotCount: 2 }], now);
		const eventB = await seedOpenSwim(events, [{ name: 'Lane B', spotCount: 2 }], now);

		// A real active claim lives in event A.
		const seeded = await claims.fastClaim(eventA.swimId, eventA.laneIds[0], identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const before = await snapshotClaims();

		// Try to move event A's claim id but scoped to event B (into event B's lane).
		const res = await claims.moveClaim(eventB.swimId, seeded.claimId, eventB.laneIds[0], now);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		// The claim is still active in event A on its original spot; nothing changed.
		const after = await snapshotClaims();
		expect(after).toEqual(before);
		const [row] = await db
			.select({ status: claim.status })
			.from(claim)
			.where(eq(claim.id, seeded.claimId));
		expect(row.status).toBe('reserved');
	});

	// Admin Req 4.6: a target lane id that does not exist at all is rejected as
	// not_found and no claim changes.
	it('Admin Req 4.6: moving to a nonexistent target lane returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const {
			swimId,
			laneIds: [laneA]
		} = await seedOpenSwim(events, [{ name: 'Lane A', spotCount: 2 }], now);

		const seeded = await claims.fastClaim(swimId, laneA, identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const before = await snapshotClaims();

		const res = await claims.moveClaim(swimId, seeded.claimId, randomUUID(), now);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});

	// Admin Req 4.6: a target lane that exists but belongs to a DIFFERENT event is
	// not "in the event", so it is rejected as not_found and no claim changes.
	it('Admin Req 4.6: moving to a foreign-event target lane returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const eventA = await seedOpenSwim(events, [{ name: 'Lane A', spotCount: 2 }], now);
		const eventB = await seedOpenSwim(events, [{ name: 'Lane B', spotCount: 2 }], now);

		// Active claim lives in event A; the target lane belongs to event B.
		const seeded = await claims.fastClaim(eventA.swimId, eventA.laneIds[0], identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const before = await snapshotClaims();

		const res = await claims.moveClaim(eventA.swimId, seeded.claimId, eventB.laneIds[0], now);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});
});

describe.skipIf(hasRealDb)('ClaimService.moveClaim rejection scenarios (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
