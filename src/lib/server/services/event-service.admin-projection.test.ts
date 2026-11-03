// src/lib/server/services/event-service.admin-projection.test.ts
//
// Task 2.2 (admin-signup-management) — example test for the extended
// getWeekForAdmin projection.
//
// Feature: admin-signup-management
//   Asserts that every occupied spot returns the active claim's `claimId`
//   and `adminAdded` flag, and that free spots return `claimId: null` and
//   `adminAdded: false`. Covers both an admin-added claim (adminAdded true)
//   and a regular member claim (adminAdded false).
//   _Requirements: 1.4_
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane, spot } from '../db/schema';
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

describe.skipIf(!hasRealDb)('EventService.getWeekForAdmin claim handle projection (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// _Requirements: 1.4_ — each occupied spot carries the active claim's
	// claimId and adminAdded; free spots carry null/false.
	it('returns claimId and adminAdded for occupied spots, null/false for free spots', async () => {
		await truncateAll(sql);
		const { weekId, swimId } = await seedWeek(service);
		const now = new Date();

		// First lane in position order; use its first two spots for two claims.
		const lanes = await db
			.select({ id: lane.id, name: lane.name })
			.from(lane)
			.where(eq(lane.swimId, swimId))
			.orderBy(lane.name);
		const targetLane = lanes[0];

		const spots = await db
			.select({ id: spot.id, position: spot.position })
			.from(spot)
			.where(eq(spot.laneId, targetLane.id));
		spots.sort((a, b) => a.position - b.position);

		// Occupied spot #1: a regular member claim (adminAdded false).
		const regularDisplay = 'Regular Member';
		const [regularClaim] = await db
			.insert(claim)
			.values({
				spotId: spots[0].id,
				swimId,
				status: 'confirmed',
				memberId: `m-${randomUUID()}`,
				memberDisplay: regularDisplay,
				confirmedAt: now
			})
			.returning({ id: claim.id });

		// Occupied spot #2: an admin-added claim (adminAdded true).
		const adminDisplay = 'Admin Added Person';
		const [adminClaim] = await db
			.insert(claim)
			.values({
				spotId: spots[1].id,
				swimId,
				status: 'confirmed',
				memberId: `admin:${randomUUID()}`,
				memberDisplay: adminDisplay,
				confirmedAt: now,
				adminAdded: true
			})
			.returning({ id: claim.id });

		const view = await service.getWeekForAdmin(weekId, now);
		expect(view.ok).toBe(true);
		if (!view.ok) return;

		expect(view.swims).toHaveLength(1);
		const swimView = view.swims[0];
		const laneView = swimView.lanes.find((l) => l.laneId === targetLane.id);
		expect(laneView).toBeDefined();
		if (!laneView) return;

		const bySpot = new Map(laneView.spots.map((s) => [s.spotId, s]));

		// Occupied spot #1 — regular claim: claimId matches, adminAdded false.
		const regularSpot = bySpot.get(spots[0].id);
		expect(regularSpot).toBeDefined();
		expect(regularSpot?.occupantDisplay).toBe(regularDisplay);
		expect(regularSpot?.claimId).toBe(regularClaim.id);
		expect(regularSpot?.adminAdded).toBe(false);

		// Occupied spot #2 — admin-added claim: claimId matches, adminAdded true.
		const adminSpot = bySpot.get(spots[1].id);
		expect(adminSpot).toBeDefined();
		expect(adminSpot?.occupantDisplay).toBe(adminDisplay);
		expect(adminSpot?.claimId).toBe(adminClaim.id);
		expect(adminSpot?.adminAdded).toBe(true);

		// Every remaining (free) spot across all lanes: claimId null, adminAdded false.
		let freeSpotCount = 0;
		for (const l of swimView.lanes) {
			for (const s of l.spots) {
				if (s.spotId === spots[0].id || s.spotId === spots[1].id) continue;
				freeSpotCount++;
				expect(s.claimId).toBeNull();
				expect(s.adminAdded).toBe(false);
				expect(s.occupantDisplay).toBeNull();
			}
		}
		// 3 default lanes * 10 spots = 30 total; 2 are occupied, 28 free.
		expect(freeSpotCount).toBe(28);
	});
});

describe.skipIf(hasRealDb)('EventService.getWeekForAdmin claim handle projection (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
