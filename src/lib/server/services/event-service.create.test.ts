// src/lib/server/services/event-service.create.test.ts
//
// Task 5.2 — property + unit tests for EventService.createEvent.
//
// Feature: lane-signups
//   Property 9:  Event creation produces the default configuration with a unique id
//   Property 10: Required event fields are enforced
//   Property 11: Release time must be on or before the swim datetime
//
// DB-backed and guarded: runs only with DB_TEST=1 + a real DATABASE_URL, else
// skips cleanly. beforeAll rebuilds the schema from drizzle/*.sql.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { EventService } from './event-service';
import { db } from '../db';
import { lane, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

describe.skipIf(!hasRealDb)('EventService.createEvent (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 9: Event creation produces the default
	// configuration (three lanes High/Intermediate/Low x 10 spots) with a unique id.
	it('Property 9: valid create produces default config and a unique id', async () => {
		const seenIds = new Set<string>();

		await fc.assert(
			fc.asyncProperty(
				// A swim datetime comfortably in the future and a release time on/before it.
				fc.integer({ min: 1, max: 3650 }), // days in the future
				fc.integer({ min: 0, max: 23 }), // swim hour
				fc.integer({ min: 0, max: 59 }), // swim minute
				fc.integer({ min: 0, max: 60 * 24 * 365 }), // minutes before swim for release
				async (daysAhead, hh, mm, releaseLeadMinutes) => {
					const now = new Date();
					const swim = new Date(now.getTime() + daysAhead * 86_400_000);
					const swimDate = swim.toISOString().slice(0, 10);
					const swimTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
					const swimDatetime = new Date(`${swimDate}T${swimTime}:00Z`);
					const releaseTime = new Date(swimDatetime.getTime() - releaseLeadMinutes * 60_000);

					const res = await service.createEvent({ swimDate, swimTime, releaseTime });
					expect(res.ok).toBe(true);
					if (!res.ok) return;

					// Unique id across all created events.
					expect(seenIds.has(res.eventId)).toBe(false);
					seenIds.add(res.eventId);

					const lanes = await db
						.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
						.from(lane)
						.where(eq(lane.eventId, res.eventId));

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

	// Feature: lane-signups, Property 10: Required event fields are enforced —
	// a request missing swim date, swim time, or release time is rejected,
	// names the missing field, and creates no event.
	it('Property 10: missing required fields are rejected with no event created', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.constantFrom<'swimDate' | 'swimTime' | 'releaseTime'>(
					'swimDate',
					'swimTime',
					'releaseTime'
				),
				async (missing) => {
					await truncateAll(sql);

					// A fully valid base request, then drop one required field.
					const now = new Date();
					const swim = new Date(now.getTime() + 30 * 86_400_000);
					const swimDate = swim.toISOString().slice(0, 10);
					const base = {
						swimDate,
						swimTime: '18:00',
						releaseTime: new Date(`${swimDate}T10:00:00Z`)
					};
					const input = { ...base, [missing]: undefined };

					const res = await service.createEvent(input);
					expect(res.ok).toBe(false);
					if (res.ok) return;
					expect(res.error).toBe('validation');
					if (res.error !== 'validation') return;
					expect(res.fieldErrors.some((e) => e.field === missing)).toBe(true);

					// No event (and therefore no lanes) created.
					const lanes = await db.select({ id: lane.id }).from(lane);
					expect(lanes).toHaveLength(0);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 11: Release time must be on or before the
	// combined swim datetime — accepted iff release <= swim datetime.
	it('Property 11: event accepted iff release time is on or before swim datetime', async () => {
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
					const swim = new Date(now.getTime() + daysAhead * 86_400_000);
					const swimDate = swim.toISOString().slice(0, 10);
					const swimTime = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
					const swimDatetime = new Date(`${swimDate}T${swimTime}:00Z`);
					const releaseTime = new Date(swimDatetime.getTime() + offsetMinutes * 60_000);

					const res = await service.createEvent({ swimDate, swimTime, releaseTime });

					const shouldAccept = offsetMinutes <= 0;
					expect(res.ok).toBe(shouldAccept);

					if (!shouldAccept) {
						if (res.ok) return;
						expect(res.error).toBe('validation');
						if (res.error !== 'validation') return;
						expect(res.fieldErrors.some((e) => e.field === 'releaseTime')).toBe(true);
						const lanes = await db.select({ id: lane.id }).from(lane);
						expect(lanes).toHaveLength(0);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('EventService.createEvent (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
