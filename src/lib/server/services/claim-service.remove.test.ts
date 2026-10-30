// src/lib/server/services/claim-service.remove.test.ts
//
// Task 3.3 — example tests for ClaimService.removeClaim rejection scenarios.
//
// Feature: admin-signup-management
//   Admin Req 2.4: removing a claim that does not exist in the event is rejected
//     as not_found and changes no claim.
//   Admin Req 2.5: removing a claim whose status is already released is rejected
//     as not_active and changes no claim.
//
// These are concrete example tests (not property tests): each drives one precise
// rejection path through removeClaim and asserts both the discriminated result
// and that the database is untouched.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ClaimService, type ClaimIdentity } from './claim-service';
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
 * allowed) with a single custom lane of `spotCount` spots. Returns ids.
 */
async function seedOpenEvent(
	events: EventService,
	spotCount: number,
	now: Date
): Promise<{ eventId: string; laneId: string }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const created = await events.createEvent(
		{
			swimDate,
			swimTime: '18:00',
			releaseTime: new Date(now.getTime() - 60_000)
		},
		now
	);
	if (!created.ok) throw new Error('seed event failed: ' + JSON.stringify(created));
	const eventId = created.eventId;

	const replaced = await events.replaceLaneConfiguration(eventId, [{ name: 'Lane A', spotCount }]);
	if (!replaced.ok) throw new Error('seed lane failed: ' + JSON.stringify(replaced));

	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.eventId, eventId));
	return { eventId, laneId: l.id };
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

describe.skipIf(!hasRealDb)('ClaimService.removeClaim rejection scenarios (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Admin Req 2.4: a claim id absent from the event is rejected as not_found and
	// no claim changes.
	it('Admin Req 2.4: removing a nonexistent claim id returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const { eventId, laneId } = await seedOpenEvent(events, 2, now);

		// Seed one real active claim so we can prove it is left untouched.
		const seeded = await claims.fastClaim(eventId, laneId, identity(), now);
		expect(seeded.ok).toBe(true);

		const before = await snapshotClaims();

		// A random uuid that is not any existing claim id.
		const res = await claims.removeClaim(eventId, randomUUID());
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});

	// Admin Req 2.4: a claim that exists but belongs to a DIFFERENT event is not
	// "in the event" scoped by the request, so it is also rejected as not_found
	// and neither event's claims change.
	it('Admin Req 2.4: removing a claim scoped to the wrong event returns not_found with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const eventA = await seedOpenEvent(events, 2, now);
		const eventB = await seedOpenEvent(events, 2, now);

		// A real active claim lives in event A.
		const seeded = await claims.fastClaim(eventA.eventId, eventA.laneId, identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const before = await snapshotClaims();

		// Try to remove event A's claim id but scoped to event B.
		const res = await claims.removeClaim(eventB.eventId, seeded.claimId);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');

		// The claim is still active in event A; nothing changed anywhere.
		const after = await snapshotClaims();
		expect(after).toEqual(before);
		const [row] = await db
			.select({ status: claim.status })
			.from(claim)
			.where(eq(claim.id, seeded.claimId));
		expect(row.status).toBe('reserved');
	});

	// Admin Req 2.5: a claim that is already released is rejected as not_active and
	// no claim changes (the release is idempotent-by-rejection, not a second flip).
	it('Admin Req 2.5: removing an already-released claim returns not_active with no change', async () => {
		await truncateAll(sql);
		const now = new Date();
		const { eventId, laneId } = await seedOpenEvent(events, 2, now);

		// Create an active claim, then release it once (the legitimate path).
		const seeded = await claims.fastClaim(eventId, laneId, identity(), now);
		expect(seeded.ok).toBe(true);
		if (!seeded.ok) return;

		const firstRemove = await claims.removeClaim(eventId, seeded.claimId);
		expect(firstRemove.ok).toBe(true);

		// The claim is now released; snapshot after the legitimate release.
		const before = await snapshotClaims();
		expect(before).toHaveLength(1);
		expect(before[0].status).toBe('released');

		// A second remove of the now-released claim must be rejected as not_active.
		const res = await claims.removeClaim(eventId, seeded.claimId);
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_active');

		// No claim changed: still exactly one row, still released.
		const after = await snapshotClaims();
		expect(after).toEqual(before);
	});
});

describe.skipIf(hasRealDb)('ClaimService.removeClaim rejection scenarios (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
