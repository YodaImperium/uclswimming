// src/lib/server/services/event-service.create.test.ts
//
// Property + unit tests for EventService.createWeek and EventService.addSwim.
//
// Feature: lane-signups (week → swim model)
//   Property 9:  Adding a swim produces the default lane configuration with a
//                unique swim id, and auto-seeds High/Intermediate/Low x 10 spots.
//   Property 10: Required fields are enforced — createWeek needs a release time;
//                addSwim needs a swim date and swim time.
//   Property 11: A swim is accepted iff the week's release time is on or before
//                the combined swim datetime.
//
// DB-backed and guarded: runs only with DB_TEST=1 + a real DATABASE_URL, else
// skips cleanly. beforeAll rebuilds the schema from drizzle/*.sql.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { EventService } from './event-service';
import { db } from '../db';
import { lane, spot, swim } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

describe.skipIf(!hasRealDb)('EventService.createWeek / addSwim (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 9: adding a swim auto-seeds the default
	// configuration (three lanes High/Intermediate/Low x 10 spots) with a unique id.
	it('Property 9: adding a swim produces default lanes and a unique swim id', async () => {
		const seenIds = new Set<string>();

		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 3650 }), // days in the future
				fc.integer({ min: 0, max: 23 }), // swim hour
				fc.integer({ min: 0, max: 59 }), // swim minute
				fc.integer({ min: 0, max: 60 * 24 * 365 }), // minutes before swim for release
				async (daysAhead, hh, mm, releaseLeadMinutes) => {
					const now = new Date();
					const swimDt = new Date(now.getTime() + daysAhead * 86_400_000);
					const swimDate = swimDt.toISOString().slice(0, 10);
					const swimTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
					const swimDatetime = new Date(`${swimDate}T${swimTime}:00Z`);
					const releaseTime = new Date(swimDatetime.getTime() - releaseLeadMinutes * 60_000);

					const week = await service.createWeek({ releaseTime });
					expect(week.ok).toBe(true);
					if (!week.ok) return;

					const res = await service.addSwim(week.weekId, { swimDate, swimTime });
					expect(res.ok).toBe(true);
					if (!res.ok) return;

					// Unique swim id across all created swims.
					expect(seenIds.has(res.swimId)).toBe(false);
					seenIds.add(res.swimId);

					const lanes = await db
						.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
						.from(lane)
						.where(eq(lane.swimId, res.swimId));

					expect(lanes).toHaveLength(3);
					const names = lanes.map((l) => l.name).sort();
					expect(names).toEqual(['High', 'Intermediate', 'Low']);
					for (const l of lanes) {
						expect(l.spotCount).toBe(10);
						const spots = await db.select({ id: spot.id }).from(spot).where(eq(spot.laneId, l.id));
						expect(spots).toHaveLength(10);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// A week may hold multiple swims on the same calendar date (morning + evening).
	it('allows multiple swims on the same calendar date', async () => {
		await truncateAll(sql);
		const now = new Date();
		const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
		const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T00:00:00Z`) });
		expect(week.ok).toBe(true);
		if (!week.ok) return;

		const morning = await service.addSwim(week.weekId, { swimDate, swimTime: '07:00' });
		const evening = await service.addSwim(week.weekId, { swimDate, swimTime: '19:00' });
		expect(morning.ok).toBe(true);
		expect(evening.ok).toBe(true);
	});

	// Feature: lane-signups, Property 10: required fields are enforced.
	it('Property 10a: createWeek rejects a missing release time with no week created', async () => {
		await truncateAll(sql);
		const res = await service.createWeek({ releaseTime: undefined });
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('validation');
		if (res.error !== 'validation') return;
		expect(res.fieldErrors.some((e) => e.field === 'releaseTime')).toBe(true);

		const swims = await db.select({ id: swim.id }).from(swim);
		expect(swims).toHaveLength(0);
	});

	it('Property 10b: addSwim rejects a missing swim date or time with no swim created', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom<'swimDate' | 'swimTime'>('swimDate', 'swimTime'),
				async (missing) => {
					await truncateAll(sql);

					const now = new Date();
					const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
					const week = await service.createWeek({
						releaseTime: new Date(`${swimDate}T00:00:00Z`)
					});
					expect(week.ok).toBe(true);
					if (!week.ok) return;

					const base = { swimDate, swimTime: '18:00' };
					const input = { ...base, [missing]: undefined };

					const res = await service.addSwim(week.weekId, input);
					expect(res.ok).toBe(false);
					if (res.ok) return;
					expect(res.error).toBe('validation');
					if (res.error !== 'validation') return;
					expect(res.fieldErrors.some((e) => e.field === missing)).toBe(true);

					// No swim (and therefore no lanes) created.
					const lanes = await db.select({ id: lane.id }).from(lane);
					expect(lanes).toHaveLength(0);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 11: a swim is accepted iff the week's
	// release time is on or before the combined swim datetime.
	it('Property 11: swim accepted iff the release time is on or before the swim datetime', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 3650 }),
				fc.integer({ min: 0, max: 23 }),
				fc.integer({ min: 0, max: 59 }),
				// Offset of release relative to swim datetime, in minutes (+ => after).
				fc.integer({ min: -60 * 24 * 30, max: 60 * 24 * 7 }),
				async (daysAhead, hh, mm, offsetMinutes) => {
					await truncateAll(sql);

					const now = new Date();
					const swimDt = new Date(now.getTime() + daysAhead * 86_400_000);
					const swimDate = swimDt.toISOString().slice(0, 10);
					const swimTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
					const swimDatetime = new Date(`${swimDate}T${swimTime}:00Z`);
					const releaseTime = new Date(swimDatetime.getTime() + offsetMinutes * 60_000);

					const week = await service.createWeek({ releaseTime });
					expect(week.ok).toBe(true);
					if (!week.ok) return;

					const res = await service.addSwim(week.weekId, { swimDate, swimTime });

					const shouldAccept = offsetMinutes <= 0;
					expect(res.ok).toBe(shouldAccept);

					if (!shouldAccept) {
						if (res.ok) return;
						expect(res.error).toBe('validation');
						if (res.error !== 'validation') return;
						// The release-ordering error is surfaced on the swimTime field.
						expect(res.fieldErrors.some((e) => e.field === 'swimTime')).toBe(true);
						const lanes = await db.select({ id: lane.id }).from(lane);
						expect(lanes).toHaveLength(0);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('EventService.createWeek / addSwim (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
