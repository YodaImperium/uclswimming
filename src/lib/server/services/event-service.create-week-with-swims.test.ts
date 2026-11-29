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
import { lane, location, shareLink, signupEvent, spot, swim } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const UCL_POOL = {
	name: 'UCL Pool',
	address: 'Gower Street, London WC1E 6BT',
	lat: 51.5246,
	lng: -0.134
};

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

	it('gives each swim its location, sharing one location row per name', async () => {
		const now = new Date();
		const releaseTime = new Date(now.getTime() + 2 * 86_400_000);
		const swimDate = new Date(now.getTime() + 4 * 86_400_000).toISOString().slice(0, 10);
		const otherPool = { name: 'Bloomsbury Pool', address: 'Coram’s Fields, WC1H 0AH', lat: 51.52, lng: -0.12 };

		const result = await service.createWeekWithSwims(
			{
				releaseTime,
				swims: [
					{ swimDate, swimTime: '18:00', location: UCL_POOL },
					// Same name with different case/whitespace -> the SAME location row.
					{ swimDate, swimTime: '19:30', location: { ...UCL_POOL, name: ' ucl pool ' } },
					{ swimDate, swimTime: '20:30', location: otherPool }
				]
			},
			now
		);
		expect(result.ok).toBe(true);
		if (!result.ok) return;

		const [locationCount] = await db.select({ n: count() }).from(location);
		expect(locationCount.n).toBe(2); // UCL Pool + Bloomsbury Pool, shared by name

		const swimRows = await db
			.select({ id: swim.id, locationId: swim.locationId })
			.from(swim)
			.orderBy(swim.swimTime);
		expect(swimRows).toHaveLength(3);
		expect(swimRows.every((r) => r.locationId !== null)).toBe(true);
		// The two UCL Pool swims share one location row; the Bloomsbury swim has its own.
		expect(swimRows[0].locationId).toBe(swimRows[1].locationId);
		expect(swimRows[2].locationId).not.toBe(swimRows[0].locationId);

		// The admin projection carries the resolved location per swim.
		const admin = await service.getWeekForAdmin(result.weekId);
		expect(admin.ok).toBe(true);
		if (admin.ok) {
			const byTime = [...admin.swims].sort((a, b) => a.swimTime.localeCompare(b.swimTime));
			expect(byTime[0].location?.name).toBe('UCL Pool');
			expect(byTime[0].location?.address).toBe(UCL_POOL.address);
			expect(byTime[2].location?.name).toBe('Bloomsbury Pool');
		}

		await truncateAll(sql);
	});

	it('rejects an invalid swim location and creates nothing', async () => {
		const now = new Date();
		const releaseTime = new Date(now.getTime() + 2 * 86_400_000);
		const swimDate = new Date(now.getTime() + 4 * 86_400_000).toISOString().slice(0, 10);

		const result = await service.createWeekWithSwims(
			{
				releaseTime,
				swims: [
					{ swimDate, swimTime: '18:00', location: { ...UCL_POOL, lat: 999 } }
				]
			},
			now
		);
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('validation');
		expect(result.fieldErrors.some((fe) => fe.field === 'location.lat')).toBe(true);

		const [weekCount] = await db.select({ n: count() }).from(signupEvent);
		const [swimCount] = await db.select({ n: count() }).from(swim);
		const [locationCount] = await db.select({ n: count() }).from(location);
		expect(weekCount.n).toBe(0);
		expect(swimCount.n).toBe(0);
		expect(locationCount.n).toBe(0);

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
