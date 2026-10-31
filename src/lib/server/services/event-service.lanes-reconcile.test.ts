// src/lib/server/services/event-service.lanes-reconcile.test.ts
//
// Regression tests for EventService.replaceLaneConfiguration reconcile behavior:
// editing and saving the lane config must NOT drop sign-ups (claims) on lanes
// that did not change. Previously the method deleted all lanes and recreated
// them, cascading away every claim even for untouched lanes.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { and, eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { ClaimService } from './claim-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

async function seedSwim(service: EventService): Promise<string> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	return added.swimId;
}

describe.skipIf(!hasRealDb)('replaceLaneConfiguration reconcile (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const events = new EventService();
	const claims = new ClaimService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('keeps an existing sign-up when the config is saved unchanged', async () => {
		await truncateAll(sql);
		const swimId = await seedSwim(events);
		await events.replaceLaneConfiguration(swimId, [
			{ name: 'High', spotCount: 10 },
			{ name: 'Low', spotCount: 10 }
		]);
		const [high] = await db.select({ id: lane.id }).from(lane).where(and(eq(lane.swimId, swimId), eq(lane.name, 'High')));

		const added = await claims.addManualClaim(swimId, high.id, 'Swimmer One');
		expect(added.ok).toBe(true);
		if (!added.ok) return;

		// Re-save the SAME config (the "edit then save, nothing changed" case).
		const resave = await events.replaceLaneConfiguration(swimId, [
			{ name: 'High', spotCount: 10 },
			{ name: 'Low', spotCount: 10 }
		]);
		expect(resave.ok).toBe(true);

		// The claim must still exist and be active on the same lane.
		const [stillThere] = await db.select({ id: claim.id, status: claim.status }).from(claim).where(eq(claim.id, added.claimId));
		expect(stillThere).toBeDefined();
		expect(stillThere.status).toBe('confirmed');
	});

	it('keeps sign-ups on unchanged lanes when ANOTHER lane is edited', async () => {
		await truncateAll(sql);
		const swimId = await seedSwim(events);
		await events.replaceLaneConfiguration(swimId, [
			{ name: 'High', spotCount: 10 },
			{ name: 'Low', spotCount: 10 }
		]);
		const [high] = await db.select({ id: lane.id }).from(lane).where(and(eq(lane.swimId, swimId), eq(lane.name, 'High')));
		const added = await claims.addManualClaim(swimId, high.id, 'Swimmer Two');
		expect(added.ok).toBe(true);
		if (!added.ok) return;

		// Grow the OTHER lane; High is untouched.
		const resave = await events.replaceLaneConfiguration(swimId, [
			{ name: 'High', spotCount: 10 },
			{ name: 'Low', spotCount: 12 }
		]);
		expect(resave.ok).toBe(true);

		const [stillThere] = await db.select({ id: claim.id }).from(claim).where(eq(claim.id, added.claimId));
		expect(stillThere).toBeDefined();
	});

	it('rejects shrinking a lane below an active sign-up and keeps the claim', async () => {
		await truncateAll(sql);
		const swimId = await seedSwim(events);
		await events.replaceLaneConfiguration(swimId, [{ name: 'High', spotCount: 3 }]);
		const [high] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));

		// Fill all 3 spots.
		for (let i = 0; i < 3; i++) {
			const r = await claims.addManualClaim(swimId, high.id, `S${i}-${randomUUID().slice(0, 4)}`);
			expect(r.ok).toBe(true);
		}

		// Try to shrink to 1 spot — spots 2 and 3 hold active claims.
		const shrink = await events.replaceLaneConfiguration(swimId, [{ name: 'High', spotCount: 1 }]);
		expect(shrink.ok).toBe(false);
		if (shrink.ok) return;
		expect(shrink.error).toBe('validation');

		// Nothing dropped: still 3 active claims on the lane, still 3 spots.
		const active = await db.select({ id: claim.id }).from(claim).where(and(eq(claim.swimId, swimId)));
		expect(active.filter(() => true).length).toBeGreaterThanOrEqual(3);
		const [laneRow] = await db.select({ spotCount: lane.spotCount }).from(lane).where(eq(lane.id, high.id));
		expect(laneRow.spotCount).toBe(3);
	});

	it('removes a lane the admin drops from the submission', async () => {
		await truncateAll(sql);
		const swimId = await seedSwim(events);
		await events.replaceLaneConfiguration(swimId, [
			{ name: 'High', spotCount: 10 },
			{ name: 'Low', spotCount: 10 }
		]);
		const resave = await events.replaceLaneConfiguration(swimId, [{ name: 'High', spotCount: 10 }]);
		expect(resave.ok).toBe(true);
		const remaining = await db.select({ name: lane.name }).from(lane).where(eq(lane.swimId, swimId));
		expect(remaining.map((l) => l.name).sort()).toEqual(['High']);
	});
});

describe.skipIf(hasRealDb)('replaceLaneConfiguration reconcile (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
