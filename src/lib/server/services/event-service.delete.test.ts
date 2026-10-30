// src/lib/server/services/event-service.delete.test.ts
//
// Example tests for EventService.deleteEvent.
//
//   Example: deleting an event removes it and cascades to its lanes, spots,
//            claims, and share link.
//   Example: deleting an unknown event id returns a not-found result.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane, shareLink, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

async function seedEvent(service: EventService): Promise<string> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const res = await service.createEvent({
		swimDate,
		swimTime: '18:00',
		releaseTime: new Date(`${swimDate}T10:00:00Z`)
	});
	if (!res.ok) throw new Error('seed event failed');
	return res.eventId;
}

describe.skipIf(!hasRealDb)('EventService.deleteEvent (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Deleting an event succeeds, makes it unreadable, and cascades to its
	// lanes, spots, claims, and share link (all gone).
	it('deletes the event and cascades to lanes, spots, claims, and share link', async () => {
		await truncateAll(sql);
		const eventId = await seedEvent(service);

		// Give the event a share link and occupy one spot with a claim, so there
		// is something for the cascade to remove.
		const link = await service.getOrCreateShareLink(eventId);
		expect(link.ok).toBe(true);

		const lanes = await db.select({ id: lane.id }).from(lane).where(eq(lane.eventId, eventId));
		expect(lanes.length).toBeGreaterThan(0);

		const [firstSpot] = await db
			.select({ id: spot.id })
			.from(spot)
			.where(eq(spot.laneId, lanes[0].id))
			.limit(1);

		await db.insert(claim).values({
			spotId: firstSpot.id,
			signupEventId: eventId,
			status: 'confirmed',
			memberId: `m-${randomUUID()}`,
			memberDisplay: 'Member Under Cascade',
			confirmedAt: new Date()
		});

		const result = await service.deleteEvent(eventId);
		expect(result.ok).toBe(true);

		// The event itself is gone.
		const after = await service.getEventForAdmin(eventId);
		expect(after.ok).toBe(false);
		if (!after.ok) expect(after.error).toBe('not_found');

		// The cascade removed the lane, spot, claim, and share-link rows.
		const lanesAfter = await db
			.select({ id: lane.id })
			.from(lane)
			.where(eq(lane.eventId, eventId));
		expect(lanesAfter).toHaveLength(0);

		const spotsAfter = await db
			.select({ id: spot.id })
			.from(spot)
			.where(eq(spot.laneId, lanes[0].id));
		expect(spotsAfter).toHaveLength(0);

		const claimsAfter = await db
			.select({ id: claim.id })
			.from(claim)
			.where(eq(claim.signupEventId, eventId));
		expect(claimsAfter).toHaveLength(0);

		const linksAfter = await db
			.select({ id: shareLink.id })
			.from(shareLink)
			.where(eq(shareLink.eventId, eventId));
		expect(linksAfter).toHaveLength(0);
	});

	// Deleting an id that does not match any event is a not-found result.
	it('returns not-found when the event id does not exist', async () => {
		await truncateAll(sql);
		const result = await service.deleteEvent(randomUUID());
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('not_found');
	});
});

describe.skipIf(hasRealDb)('EventService.deleteEvent (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
