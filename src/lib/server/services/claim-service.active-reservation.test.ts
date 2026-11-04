// src/lib/server/services/claim-service.active-reservation.test.ts
//
// Example tests for ClaimService.activeReservation — the lookup behind the
// pending_claim cookie idempotency backstop in the no-session claim action:
//   - returns the reservation (with swim + lane + expiry) while it is reserved
//     and unexpired;
//   - returns null for an unknown claim id;
//   - returns null once the reservation has been released;
//   - returns null once the reservation has expired (lazy-expiry rule).
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { ClaimService, GRACE_PERIOD_MS, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

async function seedOpenSwimLane(
	events: EventService
): Promise<{ swimId: string; laneId: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	const lanes = await events.laneAvailability(added.swimId, now);
	if (lanes.length === 0) throw new Error('seed lanes failed');
	return { swimId: added.swimId, laneId: lanes[0].laneId };
}

describe.skipIf(!hasRealDb)('ClaimService.activeReservation (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('returns the reserved claim with its swim, lane and expiry', async () => {
		const { swimId, laneId } = await seedOpenSwimLane(events);
		const now = new Date();
		const fast = await claims.fastClaim(swimId, laneId, identity(), now);
		expect(fast.ok).toBe(true);
		if (!fast.ok) return;

		const found = await claims.activeReservation(fast.claimId, now);
		expect(found).not.toBeNull();
		expect(found?.claimId).toBe(fast.claimId);
		expect(found?.swimId).toBe(swimId);
		expect(found?.laneId).toBe(laneId);
		expect(found?.expiresAt.getTime()).toBe(now.getTime() + GRACE_PERIOD_MS);
		await truncateAll(sql);
	});

	it('returns null for an unknown claim id', async () => {
		expect(await claims.activeReservation(randomUUID())).toBeNull();
	});

	it('returns null once the reservation is released', async () => {
		const { swimId, laneId } = await seedOpenSwimLane(events);
		const now = new Date();
		const fast = await claims.fastClaim(swimId, laneId, identity(), now);
		expect(fast.ok).toBe(true);
		if (!fast.ok) return;

		const removed = await claims.removeClaim(swimId, fast.claimId);
		expect(removed.ok).toBe(true);
		expect(await claims.activeReservation(fast.claimId, now)).toBeNull();
		await truncateAll(sql);
	});

	it('returns null once the reservation is expired (lazy-expiry rule)', async () => {
		const { swimId, laneId } = await seedOpenSwimLane(events);
		const now = new Date();
		const fast = await claims.fastClaim(swimId, laneId, identity(), now);
		expect(fast.ok).toBe(true);
		if (!fast.ok) return;

		const afterExpiry = new Date(now.getTime() + GRACE_PERIOD_MS + 1000);
		expect(await claims.activeReservation(fast.claimId, afterExpiry)).toBeNull();
		await truncateAll(sql);
	});
});
