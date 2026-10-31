// src/lib/server/services/event-service.admin.test.ts
//
// Task 5.8 — property test for EventService.getWeekForAdmin.
//
// Feature: lane-signups
//   Property 8: Admin view maps every occupied spot to its claimant
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

async function seedWeek(service: EventService): Promise<{ weekId: string; swimId: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	return { weekId: week.weekId, swimId: added.swimId };
}

describe.skipIf(!hasRealDb)('EventService.getWeekForAdmin (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 8: for any event state, the admin view
	// associates each occupied spot with exactly the display identity of the
	// member whose ACTIVE claim occupies it; unoccupied spots show available.
	it('Property 8: admin view maps every occupied spot to its claimant', async () => {
		await fc.assert(
			fc.asyncProperty(
				// For each of the 3 default lanes, decide an occupancy "plan" for its
				// 10 spots: a mix of none / confirmed / reserved-active / reserved-expired.
				fc.array(
					fc.array(
						fc.constantFrom<'none' | 'confirmed' | 'reserved' | 'expired'>(
							'none',
							'confirmed',
							'reserved',
							'expired'
						),
						{ minLength: 10, maxLength: 10 }
					),
					{ minLength: 3, maxLength: 3 }
				),
				async (plans) => {
					await truncateAll(sql);
					const { weekId, swimId } = await seedWeek(service);

					const lanes = await db
						.select({ id: lane.id, name: lane.name })
						.from(lane)
						.where(eq(lane.swimId, swimId));

					const now = new Date();
					const future = new Date(now.getTime() + 60_000);
					const past = new Date(now.getTime() - 60_000);

					// Expected occupant display keyed by spotId (null = available).
					const expected = new Map<string, string | null>();

					for (let li = 0; li < lanes.length; li++) {
						const spots = await db
							.select({ id: spot.id, position: spot.position })
							.from(spot)
							.where(eq(spot.laneId, lanes[li].id));
						spots.sort((a, b) => a.position - b.position);

						for (let si = 0; si < spots.length; si++) {
							const plan = plans[li][si];
							const spotId = spots[si].id;
							if (plan === 'none') {
								expected.set(spotId, null);
								continue;
							}
							const display = `Member ${li}-${si}-${randomUUID().slice(0, 8)}`;
							if (plan === 'confirmed') {
								await db.insert(claim).values({
									spotId,
									swimId,
									status: 'confirmed',
									memberId: `m-${randomUUID()}`,
									memberDisplay: display,
									confirmedAt: now
								});
								expected.set(spotId, display);
							} else if (plan === 'reserved') {
								await db.insert(claim).values({
									spotId,
									swimId,
									status: 'reserved',
									memberId: `m-${randomUUID()}`,
									memberDisplay: display,
									reservedAt: new Date(now.getTime() - 30_000),
									expiresAt: future
								});
								expected.set(spotId, display);
							} else {
								// expired reserved — NOT active, spot shows available.
								await db.insert(claim).values({
									spotId,
									swimId,
									status: 'reserved',
									memberId: `m-${randomUUID()}`,
									memberDisplay: display,
									reservedAt: new Date(now.getTime() - 300_000),
									expiresAt: past
								});
								expected.set(spotId, null);
							}
						}
					}

					const view = await service.getWeekForAdmin(weekId, now);
					expect(view.ok).toBe(true);
					if (!view.ok) return;

					// The week has exactly the one seeded swim; assert its spot mapping.
					expect(view.swims).toHaveLength(1);
					let totalSpots = 0;
					for (const laneView of view.swims[0].lanes) {
						for (const s of laneView.spots) {
							totalSpots++;
							expect(expected.has(s.spotId)).toBe(true);
							expect(s.occupantDisplay).toBe(expected.get(s.spotId) ?? null);
						}
					}
					expect(totalSpots).toBe(30);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('EventService.getWeekForAdmin (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
