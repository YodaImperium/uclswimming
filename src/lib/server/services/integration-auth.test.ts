// src/lib/server/services/integration-auth.test.ts
//
// Task 24.1 — END-TO-END INTEGRATION TESTS for the auth / session / one-per-event
// work (Requirements 11, 12, 13), driven at the SERVICE + auth-module layer
// against REAL PostgreSQL (guarded by `hasRealDb`). These exercise the REAL
// cross-service wiring exactly as the `/e/[token]` route and `completeLogin`
// wire it together — no browser, no mocks — so the one-active-claim-per-member-
// per-event guarantee and the session-first binding are proven end to end.
//
// Flows covered:
//   1. SESSION-FIRST claim binding (Req 12.1/12.2, 13.2): establish a session for
//      member M (setSession with an injected test secret into a makeCookies
//      stub; getSession detects M), then run the session-first action logic —
//      fastClaim with M's real identity, then confirmClaim with M's principal —
//      and assert the persisted claim is CONFIRMED and bound to M, and that the
//      admin view shows the occupied spot with M's display identity.
//   2. AUTHENTICATED DUPLICATE rejected (Req 13.2): with M already holding an
//      active claim, a second session-first fastClaim for M returns
//      `already_claimed`; M still holds exactly one active claim; the admin view
//      still shows exactly one occupied spot for M.
//   3. CONFIRM-TIME DUPLICATE retained (Req 13.4): M holds a confirmed claim; a
//      SECOND provisional fast-claim (random member id) is then confirmed with
//      M's principal -> `already_claimed`; the second claim becomes `released`,
//      and M's original claim remains active/confirmed. This mirrors the
//      no-session path where the authenticating user already holds a spot.
//   4. completeLogin END TO END (Req 4.6/6.1, 12.4): a provisional fast-claim
//      sets a pending_claim cookie; completeLogin with a success AuthResult for M
//      confirms it AND establishes a session — assert the session cookie was set
//      and getSession returns M.
//
// Deterministic example-based flows (fast-check not required). Every test
// asserts, per `expect.requireAssertions`. Uses the shared harness so they skip
// cleanly without a database, and an injected session secret so they never
// depend on `$app/env/private`.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import * as schema from '../db/schema';
import { EventService } from './event-service';
import { ClaimService } from './claim-service';
import { completeLogin, type CookieAccessor } from '../auth/complete-login';
import {
	getSession,
	setSession,
	SESSION_COOKIE,
	type SessionCookies
} from '../auth/session';
import { PENDING_CLAIM_COOKIE } from '../../../routes/e/[token]/pending-claim';
import type { AuthResult, AuthenticatedPrincipal } from '../auth/provider';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

/** Injected session secret so setSession/getSession work without env. */
const TEST_SESSION_SECRET = 'integration-auth-test-session-secret-0123456789';

/**
 * A stub cookies object that satisfies BOTH the completeLogin `CookieAccessor`
 * surface and the session `SessionCookies` surface (so one stub drives the full
 * flow). Tracks deleted names for assertions.
 */
function makeCookies(
	initial: Record<string, string> = {}
): CookieAccessor & SessionCookies & { deleted: string[] } {
	const store = new Map(Object.entries(initial));
	const deleted: string[] = [];
	return {
		get: (name) => store.get(name),
		set: (name, value) => {
			store.set(name, value);
		},
		delete: (name) => {
			store.delete(name);
			deleted.push(name);
		},
		deleted
	};
}

describe.skipIf(!hasRealDb)(
	'Lane Signups auth/session/one-per-event integration (real PostgreSQL)',
	() => {
		let sql: postgres.Sql;
		let events: EventService;
		let claims: ClaimService;

		beforeAll(async () => {
			sql = await rebuildSchema();
			const db = drizzle(sql, { schema });
			events = new EventService(db);
			claims = new ClaimService(db);
		}, 60_000);

		afterAll(async () => {
			if (sql) await sql.end({ timeout: 5 });
		});

		beforeEach(async () => {
			await truncateAll(sql);
		});

		/** Seed an already-open week+swim and return its swim id + the first lane's id. */
		async function seedOpenSwim(
			now: Date
		): Promise<{ weekId: string; swimId: string; laneId: string }> {
			const swim = new Date(now.getTime() + 365 * 86_400_000);
			const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
			expect(week.ok).toBe(true);
			if (!week.ok) throw new Error('seed week failed');
			const added = await events.addSwim(
				week.weekId,
				{ swimDate: swim.toISOString().slice(0, 10), swimTime: '18:00' },
				now
			);
			expect(added.ok).toBe(true);
			if (!added.ok) throw new Error('seed swim failed');
			const [lane] = await sql<{ id: string }[]>`
				select id from lane where swim_id = ${added.swimId} order by name limit 1
			`;
			return { weekId: week.weekId, swimId: added.swimId, laneId: lane.id };
		}

		it(
			'session-first: a detected session binds the real identity; confirm + admin view show M (Req 12.1, 12.2, 13.2)',
			async () => {
				const now = new Date();
				const { weekId, swimId, laneId } = await seedOpenSwim(now);

				// Member M signs in: establish a session cookie, then detect it exactly
				// as the `/e/[token]` load/action does (Req 12.1).
				const principal: AuthenticatedPrincipal = {
					id: `member-${randomUUID()}`,
					role: 'member',
					displayName: 'Morgan Swimmer',
					email: 'morgan@example.com'
				};
				const cookies = makeCookies();
				await setSession(cookies, principal, { secret: TEST_SESSION_SECRET });
				const session = await getSession(cookies, { secret: TEST_SESSION_SECRET });
				expect(session).not.toBeNull();
				if (!session) throw new Error('session not detected');
				expect(session.id).toBe(principal.id);
				expect(session.displayName).toBe(principal.displayName);

				// Session-first action logic: claim with the REAL identity (no
				// provisional id, no pending_claim cookie), then confirm immediately
				// (Req 12.2).
				const claimed = await claims.fastClaim(
					swimId,
					laneId,
					{ memberId: session.id, memberDisplay: session.displayName },
					now
				);
				expect(claimed.ok).toBe(true);
				if (!claimed.ok) throw new Error('session-first fastClaim failed');

				const confirmed = await claims.confirmClaim(
					claimed.claimId,
					{
						id: session.id,
						role: session.role,
						displayName: session.displayName,
						email: session.email
					},
					now
				);
				expect(confirmed.ok).toBe(true);

				// Persisted claim is CONFIRMED and bound to M's verified identity.
				const [row] = await sql<
					{ member_id: string; member_display: string; status: string }[]
				>`
					select member_id, member_display, status from claim where id = ${claimed.claimId}
				`;
				expect(row.status).toBe('confirmed');
				expect(row.member_id).toBe(session.id);
				expect(row.member_display).toBe(session.displayName);

				// Admin view maps the one occupied spot to M's display identity (Req 6.5).
				const admin = await events.getWeekForAdmin(weekId, now);
				expect(admin.ok).toBe(true);
				if (!admin.ok) throw new Error('admin view failed');
				const adminLane = admin.swims[0].lanes.find((l) => l.laneId === laneId);
				expect(adminLane).toBeDefined();
				const occupied = adminLane!.spots.filter((s) => s.occupantDisplay !== null);
				expect(occupied).toHaveLength(1);
				expect(occupied[0].occupantDisplay).toBe('Morgan Swimmer');
			}
		);

		it(
			'authenticated duplicate: a second session-first claim for M returns already_claimed; M keeps exactly one spot (Req 13.2)',
			async () => {
				const now = new Date();
				const { weekId, swimId, laneId } = await seedOpenSwim(now);

				const principal: AuthenticatedPrincipal = {
					id: `member-${randomUUID()}`,
					role: 'member',
					displayName: 'Jordan Member',
					email: 'jordan@example.com'
				};
				const identity = { memberId: principal.id, memberDisplay: principal.displayName };

				// M's first active claim (confirmed).
				const first = await claims.fastClaim(swimId, laneId, identity, now);
				expect(first.ok).toBe(true);
				if (!first.ok) throw new Error('first fastClaim failed');
				const firstConfirm = await claims.confirmClaim(first.claimId, principal, now);
				expect(firstConfirm.ok).toBe(true);

				// A SECOND session-first claim for the SAME member is rejected by the
				// DB-enforced per-member index -> already_claimed, reserving nothing.
				const second = await claims.fastClaim(swimId, laneId, identity, now);
				expect(second.ok).toBe(false);
				if (second.ok) throw new Error('expected already_claimed');
				expect(second.error).toBe('already_claimed');

				// M still holds EXACTLY ONE active claim in the event.
				const [{ active }] = await sql<{ active: number }[]>`
					select count(*)::int as active from claim
					where swim_id = ${swimId}
					  and member_id = ${principal.id}
					  and status in ('reserved','confirmed')
				`;
				expect(Number(active)).toBe(1);

				// Admin view still shows exactly one occupied spot for M.
				const admin = await events.getWeekForAdmin(weekId, now);
				expect(admin.ok).toBe(true);
				if (!admin.ok) throw new Error('admin view failed');
				const occupied = admin.swims[0].lanes
					.flatMap((l) => l.spots)
					.filter((s) => s.occupantDisplay !== null);
				expect(occupied).toHaveLength(1);
				expect(occupied[0].occupantDisplay).toBe('Jordan Member');
			}
		);

		it(
			'confirm-time duplicate: confirming a second fast-claim as M is rejected; M keeps the original (Req 13.4)',
			async () => {
				const now = new Date();
				const { swimId, laneId } = await seedOpenSwim(now);

				const principal: AuthenticatedPrincipal = {
					id: `member-${randomUUID()}`,
					role: 'member',
					displayName: 'Casey Member',
					email: 'casey@example.com'
				};

				// M's first claim, confirmed and bound to M.
				const first = await claims.fastClaim(
					swimId,
					laneId,
					{ memberId: principal.id, memberDisplay: principal.displayName },
					now
				);
				expect(first.ok).toBe(true);
				if (!first.ok) throw new Error('first fastClaim failed');
				const firstConfirm = await claims.confirmClaim(first.claimId, principal, now);
				expect(firstConfirm.ok).toBe(true);

				// A SECOND, PROVISIONAL fast-claim (random/anonymous member id) reserves
				// another spot — this is the no-session path, where the claimant's real
				// identity is unknown until authentication.
				const provisional = {
					memberId: `provisional-${randomUUID()}`,
					memberDisplay: 'Pending member'
				};
				const second = await claims.fastClaim(swimId, laneId, provisional, now);
				expect(second.ok).toBe(true);
				if (!second.ok) throw new Error('provisional fastClaim failed');

				// At confirm time the authenticating user turns out to be M, who already
				// holds a spot. The confirm is rejected (already_claimed), the just-
				// reserved spot is released, and M's original claim is retained (Req 13.4).
				const confirm = await claims.confirmClaim(second.claimId, principal, now);
				expect(confirm.ok).toBe(false);
				if (confirm.ok) throw new Error('expected already_claimed at confirm');
				expect(confirm.error).toBe('already_claimed');

				// The second claim is released; M's original claim is still confirmed.
				const [secondRow] = await sql<{ status: string }[]>`
					select status from claim where id = ${second.claimId}
				`;
				expect(secondRow.status).toBe('released');
				const [firstRow] = await sql<{ status: string; member_id: string }[]>`
					select status, member_id from claim where id = ${first.claimId}
				`;
				expect(firstRow.status).toBe('confirmed');
				expect(firstRow.member_id).toBe(principal.id);

				// And M still holds exactly one active claim in the event.
				const [{ active }] = await sql<{ active: number }[]>`
					select count(*)::int as active from claim
					where swim_id = ${swimId}
					  and member_id = ${principal.id}
					  and status in ('reserved','confirmed')
				`;
				expect(Number(active)).toBe(1);
			}
		);

		it(
			'completeLogin end to end: a success result confirms the pending claim AND establishes a session (Req 4.6, 6.1, 12.4)',
			async () => {
				const now = new Date();
				const { swimId, laneId } = await seedOpenSwim(now);

				// Reserve a spot exactly as the no-session claim action does, then carry
				// it through the same pending_claim cookie contract the action sets.
				const provisional = {
					memberId: `provisional-${randomUUID()}`,
					memberDisplay: 'Pending member'
				};
				const claim = await claims.fastClaim(swimId, laneId, provisional, now);
				expect(claim.ok).toBe(true);
				if (!claim.ok) throw new Error('fastClaim failed');

				const cookies = makeCookies({
					[PENDING_CLAIM_COOKIE]: JSON.stringify({
						claimId: claim.claimId,
						expiresAt: claim.expiresAt.toISOString()
					})
				});

				const principal: AuthenticatedPrincipal = {
					id: `member-${randomUUID()}`,
					role: 'member',
					displayName: 'Riley Member',
					email: 'riley@example.com'
				};
				const result: AuthResult = { kind: 'success', principal };

				// The real completeLogin + real ClaimService (DB-backed): the cookie ->
				// confirm path end to end, establishing a session along the way.
				const outcome = await completeLogin(result, cookies, {
					returnTo: '/e/some-token',
					claimService: claims,
					now,
					sessionSecret: TEST_SESSION_SECRET
				});

				expect(outcome).toEqual({
					status: 'redirect',
					location: '/e/some-token',
					confirmed: true
				});
				// The pending cookie was cleared so it cannot be replayed.
				expect(cookies.deleted).toContain(PENDING_CLAIM_COOKIE);

				// The claim is now confirmed and bound to the authenticated member.
				const [row] = await sql<{ status: string; member_id: string; member_display: string }[]>`
					select status, member_id, member_display from claim where id = ${claim.claimId}
				`;
				expect(row.status).toBe('confirmed');
				expect(row.member_id).toBe(principal.id);
				expect(row.member_display).toBe('Riley Member');

				// A session cookie was established (Req 12.4): it is present and
				// getSession detects M through the same auth module the routes use.
				expect(cookies.get(SESSION_COOKIE)).toBeTruthy();
				const session = await getSession(cookies, { secret: TEST_SESSION_SECRET });
				expect(session).not.toBeNull();
				if (!session) throw new Error('session not established');
				expect(session.id).toBe(principal.id);
				expect(session.displayName).toBe('Riley Member');
				expect(session.role).toBe('member');
			}
		);
	}
);

describe.skipIf(hasRealDb)(
	'Lane Signups auth/session integration (no database configured)',
	() => {
		it('skips DB-backed integration tests when no real database is configured', () => {
			expect(hasRealDb).toBe(false);
			console.info(skipReason);
		});
	}
);
