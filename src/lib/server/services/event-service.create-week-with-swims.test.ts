// src/lib/server/services/event-service.create-week-with-swims.test.ts
//
// Example tests for EventService.createWeekWithSwims — the one-transaction
// week+swims creation behind the admin "create next week (defaults)" button:
//   - creates the week, its share link, and every swim with the default
//     High/Intermediate/Low lanes (10 spots each);
//   - rejects a swim earlier than the week's release time and creates NOTHING;
//   - rejects a swim dated before today and creates NOTHING.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { count } from 'drizzle-orm';
import { EventService } from './event-service';
import { db } from '../db';
import { lane, shareLink, signupEvent, spot, swim } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

describe.skipIf(!hasRealDb)('EventService.createWeekWithSwims (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('creates the week, a share link, and each swim with default lanes and spots', async () => {
		const now = new Date();
		const releaseTime = new Date(now.getTime() + 2 * 86_400_000); // +2 days
		const swimDate = new Date(now.getTime() + 4 * 86_400_000).toISOString().slice(0, 10);

		const result = await service.createWeekWithSwims(
			{
				releaseTime,
				swims: [
					{ swimDate, swimTime: '18:00' },
					{ swimDate, swimTime: '19:30' }
				]
			},
			now
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		expect(result.swimIds).toHaveLength(2);

		const [weekCount] = await db.select({ n: count() }).from(signupEvent);
		const [linkCount] = await db.select({ n: count() }).from(shareLink);
		const [swimCount] = await db.select({ n: count() }).from(swim);
		const [laneCount] = await db.select({ n: count() }).from(lane);
		const [spotCount] = await db.select({ n: count() }).from(spot);

		expect(weekCount.n).toBe(1);
		expect(linkCount.n).toBe(1);
		expect(swimCount.n).toBe(2);
		// 2 swims x 3 default lanes, 10 spots each.
		expect(laneCount.n).toBe(6);
		expect(spotCount.n).toBe(60);

		await truncateAll(sql);
	});

	it('rejects a swim earlier than the release time and creates nothing', async () => {
		const now = new Date();
		const releaseTime = new Date(now.getTime() + 2 * 86_400_000);
		const swimDate = new Date(now.getTime() + 2 * 86_400_000).toISOString().slice(0, 10);

		const result = await service.createWeekWithSwims(
			{ releaseTime, swims: [{ swimDate, swimTime: '06:00' }] }, // 06:00 < release time-of-day
			now
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('validation');
		expect(result.fieldErrors.some((fe) => fe.field === 'swimTime')).toBe(true);

		const [weekCount] = await db.select({ n: count() }).from(signupEvent);
		const [swimCount] = await db.select({ n: count() }).from(swim);
		expect(weekCount.n).toBe(0);
		expect(swimCount.n).toBe(0);

		await truncateAll(sql);
	});

	it('rejects a swim dated before today and creates nothing', async () => {
		const now = new Date();
		const releaseTime = new Date(now.getTime() - 60_000); // already released
		const pastDate = new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);

		const result = await service.createWeekWithSwims(
			{ releaseTime, swims: [{ swimDate: pastDate, swimTime: '18:00' }] },
			now
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.fieldErrors.some((fe) => fe.field === 'swimDate')).toBe(true);

		const [weekCount] = await db.select({ n: count() }).from(signupEvent);
		expect(weekCount.n).toBe(0);

		await truncateAll(sql);
	});
});
