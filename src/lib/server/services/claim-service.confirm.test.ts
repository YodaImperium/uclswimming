// src/lib/server/services/claim-service.confirm.test.ts
//
// Task 7.5 — property test for confirmation.
//
// Feature: lane-signups
//   Property 6: Confirmation binds the member within the window only
//
// For any reservation, confirming it BEFORE expires_at sets status to
// 'confirmed', records confirmed_at, and binds the claiming member's identity;
// confirming it AT or AFTER expires_at fails and leaves no active claim.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { ClaimService, GRACE_PERIOD_MS, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import type { AuthenticatedPrincipal } from '../auth/provider';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `prov-${id}`, memberDisplay: `Provisional ${id.slice(0, 8)}` };
}

function principal(): AuthenticatedPrincipal {
	const id = randomUUID();
	return {
		id: `auth-${id}`,
		role: 'member',
		displayName: `Authenticated ${id.slice(0, 8)}`,
		email: `${id.slice(0, 8)}@example.test`
	};
}

async function seedOpenSwimWithSpot(
	events: EventService,
	now: Date
): Promise<{ swimId: string; laneId: string }> {
	const swim = new Date(now.getTime() + 365 * 86_400_000);
	const swimDate = swim.toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed: ' + JSON.stringify(week));
	// use the same clock for the "swim date not earlier than today" check
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));
	const swimId = added.swimId;
	const replaced = await events.replaceLaneConfiguration(swimId, [{ name: 'Lane A', spotCount: 1 }]);
	if (!replaced.ok) throw new Error('seed lane failed');
	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId));
	return { swimId, laneId: l.id };
}

describe.skipIf(!hasRealDb)('ClaimService.confirmClaim (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 6: confirmation binds the member within the
	// window only; at/after expiry it fails leaving no active claim.
	it('Property 6: confirmation binds the member within the window only', async () => {
		await fc.assert(
			fc.asyncProperty(
				// Offset (ms) of the confirmation time relative to expires_at.
				// Negative => before expiry (should succeed); >= 0 => at/after (fail).
				fc.integer({ min: -GRACE_PERIOD_MS + 1, max: GRACE_PERIOD_MS }),
				async (confirmOffsetMs) => {
					await truncateAll(sql);
					const claimNow = new Date(Date.UTC(2025, 5, 1, 9, 0, 0));
					const { swimId, laneId } = await seedOpenSwimWithSpot(events, claimNow);

					const reserved = await claims.fastClaim(swimId, laneId, identity(), claimNow);
					expect(reserved.ok).toBe(true);
					if (!reserved.ok) return;

					const expiresAt = reserved.expiresAt;
					const confirmAt = new Date(expiresAt.getTime() + confirmOffsetMs);
					const withinWindow = confirmOffsetMs < 0; // strictly before expires_at

					const p = principal();
					const result = await claims.confirmClaim(reserved.claimId, p, confirmAt);

					const [row] = await db
						.select({
							status: claim.status,
							memberId: claim.memberId,
							memberDisplay: claim.memberDisplay,
							confirmedAt: claim.confirmedAt
						})
						.from(claim)
						.where(eq(claim.id, reserved.claimId));

					if (withinWindow) {
						expect(result.ok).toBe(true);
						expect(row.status).toBe('confirmed');
						expect(row.confirmedAt).not.toBeNull();
						// Member identity is bound to the authenticated principal.
						expect(row.memberId).toBe(p.id);
						expect(row.memberDisplay).toBe(p.displayName);
					} else {
						// At or after expiry: confirmation fails...
						expect(result.ok).toBe(false);
						if (result.ok) return;
						expect(result.error).toBe('expired');
						// ...and the claim is NOT confirmed (still reserved, but expired,
						// so it is not active under the lazy-expiry rule).
						expect(row.status).toBe('reserved');
						expect(row.confirmedAt).toBeNull();

						// No ACTIVE claim remains on the lane at confirmAt.
						const avail = await claims.availability(swimId, confirmAt);
						expect(avail.find((l) => l.laneId === laneId)!.available).toBe(1);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService.confirmClaim (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
