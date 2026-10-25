// src/lib/server/services/claim-service.expiry.test.ts
//
// Task 7.7 — property + example tests for reservation expiry.
//
// Feature: lane-signups
//   Property 5: Expired reservation returns the spot to available
//   Example: the sweep returns the Req 4.5 expiry message
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import {
	ClaimService,
	EXPIRY_MESSAGE,
	GRACE_PERIOD_MS,
	type ClaimIdentity
} from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

async function seedOpenEventWithSpot(
	events: EventService,
	now: Date,
	spotCount = 1
): Promise<{ eventId: string; laneId: string }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const created = await events.createEvent(
		{
			swimDate,
			swimTime: '18:00',
			releaseTime: new Date(now.getTime() - 60_000)
		},
		now // use the same clock for the "swim date not earlier than today" check
	);
	if (!created.ok) throw new Error('seed event failed: ' + JSON.stringify(created));
	const eventId = created.eventId;
	const replaced = await events.replaceLaneConfiguration(eventId, [
		{ name: 'Lane A', spotCount }
	]);
	if (!replaced.ok) throw new Error('seed lane failed: ' + JSON.stringify(replaced));
	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.eventId, eventId));
	return { eventId, laneId: l.id };
}

describe.skipIf(!hasRealDb)('ClaimService expiry (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 5: a reserved claim whose expires_at <= now
	// is treated as free by availability AND the claim path (a subsequent claim on
	// that single-spot lane succeeds), and the sweep releases it.
	it('Property 5: expired reservation returns the spot to available', async () => {
		await fc.assert(
			fc.asyncProperty(
				// How long past expiry we observe, in ms (>= 0 means expired).
				fc.integer({ min: 0, max: 86_400_000 }),
				async (pastMs) => {
					await truncateAll(sql);
					const claimNow = new Date(Date.UTC(2025, 2, 10, 8, 0, 0));
					const { eventId, laneId } = await seedOpenEventWithSpot(events, claimNow, 1);

					// Reserve the only spot.
					const first = await claims.fastClaim(eventId, laneId, identity(), claimNow);
					expect(first.ok).toBe(true);
					if (!first.ok) return;

					// At claim time the lane is full.
					const availNow = await claims.availability(eventId, claimNow);
					expect(availNow.find((l) => l.laneId === laneId)!.available).toBe(0);

					// Observation time is at/after expiry (expires_at = claimNow + 3 min).
					const later = new Date(first.expiresAt.getTime() + pastMs);

					// (a) Availability treats the expired reservation as free.
					const availLater = await claims.availability(eventId, later);
					expect(availLater.find((l) => l.laneId === laneId)!.available).toBe(1);

					// (b) The sweep releases the original expired reservation (run it
					// BEFORE any reclaim so the sweep is the one that releases it).
					const swept = await claims.sweepExpired(later);
					expect(swept.released.some((r) => r.claimId === first.claimId)).toBe(true);

					const [original] = await db
						.select({ status: claim.status })
						.from(claim)
						.where(eq(claim.id, first.claimId));
					expect(original.status).toBe('released');

					// (c) The spot is reclaimable: a fresh claim on the now-free spot
					// succeeds and lands on the SAME spot.
					const second = await claims.fastClaim(eventId, laneId, identity(), later);
					expect(second.ok).toBe(true);
					if (!second.ok) return;
					expect(second.spotId).toBe(first.spotId);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Req 4.4 (lazy expiry is authoritative): a fresh claim on an expired spot
	// succeeds even when the sweep has NOT run — correctness does not depend on
	// the sweep. The reclaim releases the stale reservation in its own transaction.
	it('Req 4.4: expired spot is reclaimable without any sweep', async () => {
		await truncateAll(sql);
		const claimNow = new Date(Date.UTC(2025, 6, 4, 10, 0, 0));
		const { eventId, laneId } = await seedOpenEventWithSpot(events, claimNow, 1);

		const first = await claims.fastClaim(eventId, laneId, identity(), claimNow);
		expect(first.ok).toBe(true);
		if (!first.ok) return;

		// Just past expiry, no sweep invoked.
		const later = new Date(first.expiresAt.getTime() + 1);
		const second = await claims.fastClaim(eventId, laneId, identity(), later);
		expect(second.ok).toBe(true);
		if (!second.ok) return;
		expect(second.spotId).toBe(first.spotId);

		// The stale reservation was released by the reclaim; exactly one active claim.
		const [stale] = await db
			.select({ status: claim.status })
			.from(claim)
			.where(eq(claim.id, first.claimId));
		expect(stale.status).toBe('released');
		const avail = await claims.availability(eventId, later);
		expect(avail.find((l) => l.laneId === laneId)!.available).toBe(0);
	});

	// Example (Req 4.5): sweepExpired returns the user-facing expiry message and
	// the ids of the claims it released.
	it('Req 4.5: sweep returns the expiry message and released claim ids', async () => {
		await truncateAll(sql);
		const claimNow = new Date(Date.UTC(2025, 2, 10, 8, 0, 0));
		const { eventId, laneId } = await seedOpenEventWithSpot(events, claimNow, 2);

		const a = await claims.fastClaim(eventId, laneId, identity(), claimNow);
		const b = await claims.fastClaim(eventId, laneId, identity(), claimNow);
		expect(a.ok && b.ok).toBe(true);
		if (!a.ok || !b.ok) return;

		// Sweep after both reservations have expired.
		const later = new Date(claimNow.getTime() + GRACE_PERIOD_MS + 1000);
		const result = await claims.sweepExpired(later);

		expect(result.message).toBe(EXPIRY_MESSAGE);
		expect(result.message).toContain('reservation expired because authentication was not completed in time');
		const releasedIds = result.released.map((r) => r.claimId).sort();
		expect(releasedIds).toEqual([a.claimId, b.claimId].sort());
	});
});

describe.skipIf(hasRealDb)('ClaimService expiry (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
