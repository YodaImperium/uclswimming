// src/lib/server/services/event-service.location.test.ts
//
// Tests for per-swim locations in EventService:
//   - addSwim with a location persists it and the projections carry it;
//   - addSwim without a location leaves location null;
//   - updateSwimLocation sets / changes / clears a swim's location, reusing an
//     existing location row by (normalized) name and refreshing its
//     address/coordinates, and is scoped to the week (not_found otherwise);
//   - invalid location input is rejected and changes nothing;
//   - listLocations returns every saved location ordered by name.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { count, eq } from 'drizzle-orm';
import { EventService } from './event-service';
import { db } from '../db';
import { location, swim } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const UCL_POOL = {
	name: 'UCL Pool',
	address: 'Gower Street, London WC1E 6BT',
	lat: 51.5246,
	lng: -0.134
};

const BLOOMSBURY_POOL = {
	name: 'Bloomsbury Pool',
	address: 'Coram’s Fields, London WC1H 0AH',
	lat: 51.5216,
	lng: -0.1198
};

/** Create a week released one minute ago with one swim in ~30 days. */
async function seedWeekWithSwim(service: EventService, locationInput?: typeof UCL_POOL) {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(
		week.weekId,
		{ swimDate, swimTime: '18:00', ...(locationInput ? { location: locationInput } : {}) },
		now
	);
	if (!added.ok) throw new Error('seed swim failed');
	return { weekId: week.weekId, swimId: added.swimId, now };
}

describe.skipIf(!hasRealDb)('EventService swim locations (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('addSwim with a location persists it and both projections carry it', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);

		const [locCount] = await db.select({ n: count() }).from(location);
		expect(locCount.n).toBe(1);

		const share = await service.getOrCreateShareLink(weekId);
		if (!share.ok) throw new Error('share link failed');
		const publicView = await service.resolveShareLink(share.token);
		expect(publicView.ok).toBe(true);
		if (publicView.ok) {
			expect(publicView.swims).toHaveLength(1);
			expect(publicView.swims[0].location).toEqual({ locationId: expect.any(String), ...UCL_POOL });
		}

		const admin = await service.getWeekForAdmin(weekId);
		expect(admin.ok).toBe(true);
		if (admin.ok) {
			expect(admin.swims[0].swimId).toBe(swimId);
			expect(admin.swims[0].location?.name).toBe('UCL Pool');
			expect(admin.swims[0].location?.lat).toBeCloseTo(51.5246);
		}

		await truncateAll(sql);
	});

	it('addSwim without a location leaves the swim location null', async () => {
		await truncateAll(sql);
		const { weekId } = await seedWeekWithSwim(service);

		const admin = await service.getWeekForAdmin(weekId);
		expect(admin.ok).toBe(true);
		if (admin.ok) expect(admin.swims[0].location).toBeNull();

		await truncateAll(sql);
	});

	it('updateSwimLocation sets a location on a swim that had none', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service);

		const result = await service.updateSwimLocation(weekId, swimId, { location: UCL_POOL });
		expect(result.ok).toBe(true);

		const rows = await db
			.select({ locationId: swim.locationId })
			.from(swim)
			.where(eq(swim.id, swimId));
		expect(rows[0].locationId).not.toBeNull();

		await truncateAll(sql);
	});

	it('updateSwimLocation reuses an existing location by normalized name and refreshes it', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);

		// Same name, different case/whitespace + new coordinates -> same row, updated.
		const result = await service.updateSwimLocation(weekId, swimId, {
			location: { ...UCL_POOL, name: ' ucl POOL ', lat: 51.53, lng: -0.14 }
		});
		expect(result.ok).toBe(true);

		const [locCount] = await db.select({ n: count() }).from(location);
		expect(locCount.n).toBe(1); // still one row — matched by name

		const locs = await db
			.select({ name: location.name, lat: location.lat, lng: location.lng })
			.from(location);
		expect(locs[0].name).toBe('UCL Pool'); // stored name kept
		expect(locs[0].lat).toBeCloseTo(51.53); // coordinates refreshed
		expect(locs[0].lng).toBeCloseTo(-0.14);

		await truncateAll(sql);
	});

	it('updateSwimLocation with a new name creates a second location row', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);

		const result = await service.updateSwimLocation(weekId, swimId, {
			location: BLOOMSBURY_POOL
		});
		expect(result.ok).toBe(true);

		const [locCount] = await db.select({ n: count() }).from(location);
		expect(locCount.n).toBe(2);

		const admin = await service.getWeekForAdmin(weekId);
		if (admin.ok) expect(admin.swims[0].location?.name).toBe('Bloomsbury Pool');

		await truncateAll(sql);
	});

	it('updateSwimLocation with null clears the swim location', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);

		const result = await service.updateSwimLocation(weekId, swimId, { location: null });
		expect(result.ok).toBe(true);

		const rows = await db
			.select({ locationId: swim.locationId })
			.from(swim)
			.where(eq(swim.id, swimId));
		expect(rows[0].locationId).toBeNull();

		await truncateAll(sql);
	});

	it('updateSwimLocation rejects an invalid location and changes nothing', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);
		const before = await db
			.select({ locationId: swim.locationId })
			.from(swim)
			.where(eq(swim.id, swimId));

		const result = await service.updateSwimLocation(weekId, swimId, {
			location: { ...UCL_POOL, name: '   ', lat: 999 }
		});
		expect(result.ok).toBe(false);
		if (result.ok || result.error !== 'validation') return;
		expect(result.fieldErrors.some((fe) => fe.field === 'location.name')).toBe(true);
		expect(result.fieldErrors.some((fe) => fe.field === 'location.lat')).toBe(true);

		const after = await db
			.select({ locationId: swim.locationId })
			.from(swim)
			.where(eq(swim.id, swimId));
		expect(after[0].locationId).toBe(before[0].locationId);
		const [locCount] = await db.select({ n: count() }).from(location);
		expect(locCount.n).toBe(1);

		await truncateAll(sql);
	});

	it('updateSwimLocation is scoped to the week: a swim of another week is not_found', async () => {
		await truncateAll(sql);
		const a = await seedWeekWithSwim(service, UCL_POOL);
		const b = await seedWeekWithSwim(service); // different week

		const result = await service.updateSwimLocation(b.weekId, a.swimId, {
			location: BLOOMSBURY_POOL
		});
		expect(result).toEqual({ ok: false, error: 'not_found', message: 'Swim not found in this week' });

		// The swim in week A is untouched.
		const rows = await db
			.select({ locationId: swim.locationId })
			.from(swim)
			.where(eq(swim.id, a.swimId));
		const locs = await db.select({ id: location.id, name: location.name }).from(location);
		expect(locs.find((l) => l.id === rows[0].locationId)?.name).toBe('UCL Pool');

		await truncateAll(sql);
	});

	it('listLocations returns every saved location ordered by name', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeekWithSwim(service, UCL_POOL);
		await service.updateSwimLocation(weekId, swimId, { location: BLOOMSBURY_POOL });
		// Add a third location through a second swim.
		const now = new Date();
		const swimDate = new Date(now.getTime() + 31 * 86_400_000).toISOString().slice(0, 10);
		const added = await service.addSwim(
			weekId,
			{
				swimDate,
				swimTime: '19:00',
				location: { name: 'Archway Pool', address: 'Archway Rd, N6 5AA', lat: 51.5649, lng: -0.1034 }
			},
			now
		);
		if (!added.ok) throw new Error('seed second swim failed');

		const locs = await service.listLocations();
		expect(locs.map((l) => l.name)).toEqual(['Archway Pool', 'Bloomsbury Pool', 'UCL Pool']);
		expect(locs[0]).toMatchObject({ address: 'Archway Rd, N6 5AA', lat: 51.5649, lng: -0.1034 });
		expect(locs[0].locationId).toBeTruthy();

		await truncateAll(sql);
	});
});
