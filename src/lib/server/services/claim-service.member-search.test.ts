// src/lib/server/services/claim-service.member-search.test.ts
//
// Example tests for the admin "add a real member" flow:
//   - searchMembers finds real (Entra-bound) members case-insensitively and
//     never returns synthetic `admin:` guest ids; an empty query lists recent
//     real members;
//   - addManualClaim with a real memberId binds the claim to that account
//     (adminAdded=false) and enforces the one-per-swim rule (already_claimed);
//   - addManualClaim with an unknown memberId is rejected as validation and
//     creates nothing.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { ClaimService, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const ALICE = { id: 'entra-sub-alice-123', role: 'member' as const, displayName: 'Alice Example' };

async function seedOpenSwim(
	events: EventService
): Promise<{ swimId: string; laneId: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
	const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	const [l] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, added.swimId));
	return { swimId: added.swimId, laneId: l.id };
}

/** A confirmed claim for a real Entra identity, as /auth/callback would create. */
async function claimAsRealMember(
	claims: ClaimService,
	swimId: string,
	laneId: string,
	principal: { id: string; role: 'member'; displayName: string }
): Promise<string> {
	const identity: ClaimIdentity = { memberId: `provisional-${principal.id}`, memberDisplay: 'Pending' };
	const fast = await claims.fastClaim(swimId, laneId, identity);
	if (!fast.ok) throw new Error('fastClaim failed: ' + JSON.stringify(fast));
	const confirmed = await claims.confirmClaim(fast.claimId, principal);
	if (!confirmed.ok) throw new Error('confirmClaim failed: ' + JSON.stringify(confirmed));
	return fast.claimId;
}

describe.skipIf(!hasRealDb)('ClaimService member search + member-bound manual add (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const claims = new ClaimService();
	const events = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('searchMembers finds real members case-insensitively and excludes admin: guests', async () => {
		const { swimId, laneId } = await seedOpenSwim(events);
		await claimAsRealMember(claims, swimId, laneId, ALICE);
		// A synthetic guest add must NOT appear in member search.
		const guest = await claims.addManualClaim(swimId, laneId, 'Bob Guest');
		expect(guest.ok).toBe(true);

		const found = await claims.searchMembers('ALICE');
		expect(found).toEqual([{ memberId: ALICE.id, displayName: ALICE.displayName }]);

		const all = await claims.searchMembers('');
		expect(all.some((m) => m.memberId === ALICE.id)).toBe(true);
		expect(all.every((m) => !m.memberId.startsWith('admin:'))).toBe(true);

		await truncateAll(sql);
	});

	it('addManualClaim with a real memberId binds the claim to that account', async () => {
		const { swimId, laneId } = await seedOpenSwim(events);
		await claimAsRealMember(claims, swimId, laneId, ALICE);

		// Another swim of the same week — same member may hold one claim per swim.
		const now = new Date();
		const swimDate = new Date(now.getTime() + 366 * 86_400_000).toISOString().slice(0, 10);
		const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
		if (!week.ok) throw new Error('seed week failed');
		const added = await events.addSwim(week.weekId, { swimDate, swimTime: '19:00' }, now);
		if (!added.ok) throw new Error('seed swim failed');
		const [l2] = await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, added.swimId));

		const result = await claims.addManualClaim(added.swimId, l2.id, ALICE.displayName, now, {
			memberId: ALICE.id
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.memberId).toBe(ALICE.id);

		const [row] = await db
			.select({ memberId: claim.memberId, adminAdded: claim.adminAdded, status: claim.status })
			.from(claim)
			.where(eq(claim.id, result.claimId));
		expect(row.memberId).toBe(ALICE.id);
		expect(row.adminAdded).toBe(false);
		expect(row.status).toBe('confirmed');

		await truncateAll(sql);
	});

	it('addManualClaim for a member already holding a spot in the same swim -> already_claimed', async () => {
		const { swimId, laneId } = await seedOpenSwim(events);
		await claimAsRealMember(claims, swimId, laneId, ALICE);
		// Alice already has an active (confirmed) claim in this swim; a second lane
		// in the same swim must be rejected by the per-member index.
		const [l2] = await db
			.select({ id: lane.id })
			.from(lane)
			.where(eq(lane.swimId, swimId))
			.limit(1);
		const otherLane = l2.id === laneId ? (await db.select({ id: lane.id }).from(lane).where(eq(lane.swimId, swimId)))[1].id : l2.id;

		const result = await claims.addManualClaim(swimId, otherLane, ALICE.displayName, new Date(), {
			memberId: ALICE.id
		});
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('already_claimed');

		await truncateAll(sql);
	});

	it('addManualClaim with an unknown memberId is rejected and creates nothing', async () => {
		const { swimId, laneId } = await seedOpenSwim(events);
		const result = await claims.addManualClaim(swimId, laneId, 'Nobody', new Date(), {
			memberId: 'does-not-exist'
		});
		expect(result.ok).toBe(false);
		if (result.ok || result.error !== 'validation') return;
		expect(result.fieldErrors.some((fe) => fe.field === 'memberId')).toBe(true);

		const rows = await db.select({ id: claim.id }).from(claim);
		expect(rows).toHaveLength(0);

		await truncateAll(sql);
	});
});
