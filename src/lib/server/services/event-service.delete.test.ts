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

async function seedWeek(service: EventService): Promise<{ weekId: string; swimId: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	return { weekId: week.weekId, swimId: added.swimId };
}

describe.skipIf(!hasRealDb)('EventService.deleteWeek (real PostgreSQL)', () => {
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
	it('deletes the week and cascades to swims, lanes, spots, claims, and share link', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeek(service);

		// The week has a share link (created with it); occupy one spot with a claim
		// so there is something for the cascade to remove.
		const link = await service.getOrCreateShareLink(weekId);
		expect(link.ok).toBe(true);

		const lanes = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));
		expect(lanes.length).toBeGreaterThan(0);

		const [firstSpot] = await db
			.select({ id: spot.id })
			.from(spot)
			.where(eq(spot.laneId, lanes[0].id))
			.limit(1);

		await db.insert(claim).values({
			spotId: firstSpot.id,
			swimId,
			status: 'confirmed',
			memberId: `m-${randomUUID()}`,
			memberDisplay: 'Member Under Cascade',
			confirmedAt: new Date()
		});

		const result = await service.deleteWeek(weekId);
		expect(result.ok).toBe(true);

		// The week itself is gone.
		const after = await service.getWeekForAdmin(weekId);
		expect(after.ok).toBe(false);
		if (!after.ok) expect(after.error).toBe('not_found');

		// The cascade removed the lane, spot, claim, and share-link rows.
		const lanesAfter = await db
			.select({ id: lane.id })
			.from(lane)
			.where(eq(lane.swimId, swimId));
		expect(lanesAfter).toHaveLength(0);

		const spotsAfter = await db
			.select({ id: spot.id })
			.from(spot)
			.where(eq(spot.laneId, lanes[0].id));
		expect(spotsAfter).toHaveLength(0);

		const claimsAfter = await db
			.select({ id: claim.id })
			.from(claim)
			.where(eq(claim.swimId, swimId));
		expect(claimsAfter).toHaveLength(0);

		const linksAfter = await db
			.select({ id: shareLink.id })
			.from(shareLink)
			.where(eq(shareLink.eventId, weekId));
		expect(linksAfter).toHaveLength(0);
	});

	// Deleting an id that does not match any week is a not-found result.
	it('returns not-found when the week id does not exist', async () => {
		await truncateAll(sql);
		const result = await service.deleteWeek(randomUUID());
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('not_found');
	});
});

describe.skipIf(hasRealDb)('EventService.deleteWeek (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
