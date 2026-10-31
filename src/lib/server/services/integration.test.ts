// src/lib/server/services/integration.test.ts
//
// Task 15.1 — END-TO-END INTEGRATION TESTS for the primary flows, driven at the
// SERVICE layer against REAL PostgreSQL (guarded by `hasRealDb`). These exercise
// the real cross-service flow without a browser so they run reliably in CI and
// need no chromium: the same services, auth boundary, and pending-claim cookie
// contract the routes use, wired together exactly as the live request paths wire
// them.
//
// Flows covered:
//   1. The primary claim journey, end to end (Req 3.3, 4.2, 4.6, 6.1, 6.3, 6.5):
//      createEvent -> getOrCreateShareLink -> resolveShareLink (availability) ->
//      ClaimService.fastClaim (reserve, availability decremented) ->
//      ClaimService.confirmClaim with an AuthenticatedPrincipal (bind) ->
//      EventService.getWeekForAdmin shows the occupied spot with the principal's
//      displayName.
//   2. The auth cookie -> confirm path via the shared `completeLogin` helper
//      (Req 4.6, 6.1): a success AuthResult + a fake cookies object carrying the
//      pending_claim cookie confirms the reserved claim and returns a redirect.
//   3. Home page reflects the created event with the right signup status and a
//      created social event appears (Req 7).
//   4. The sweep releases an expired reservation (Req 4.4 / 4.5) — a focused
//      check; Task 7 covers expiry deeply.
//
// These are deterministic, example-based integration flows (fast-check is not
// required here). Every test asserts, per `expect.requireAssertions`.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import * as schema from '../db/schema';
import { EventService } from './event-service';
import { ClaimService } from './claim-service';
import { SocialEventService } from './social-event-service';
import { HomePageService } from './home-page-service';
import { completeLogin, type CookieAccessor } from '../auth/complete-login';
import { PENDING_CLAIM_COOKIE } from '../../../routes/e/[token]/pending-claim';
import type { AuthResult, AuthenticatedPrincipal } from '../auth/provider';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const DATABASE_URL = process.env.DATABASE_URL as string;

/** Injected session secret so completeLogin's setSession works without env. */
const TEST_SESSION_SECRET = 'integration-test-session-secret';

/** A stub cookies object (SvelteKit's `cookies` surface the helper needs). */
function makeCookies(initial: Record<string, string> = {}): CookieAccessor & {
	deleted: string[];
} {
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

describe.skipIf(!hasRealDb)('Lane Signups end-to-end integration (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	let events: EventService;
	let claims: ClaimService;
	let socials: SocialEventService;
	let home: HomePageService;

	beforeAll(async () => {
		sql = await rebuildSchema();
		const db = drizzle(sql, { schema });
		events = new EventService(db);
		claims = new ClaimService(db);
		socials = new SocialEventService(db);
		home = new HomePageService(db);
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	beforeEach(async () => {
		await truncateAll(sql);
	});

	/** Seed an already-open week with one swim (release in the past, swim future). */
	async function seedOpenSwim(now: Date): Promise<{ weekId: string; swimId: string }> {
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
		return { weekId: week.weekId, swimId: added.swimId };
	}

	it(
		'primary flow: create -> share -> resolve -> fast-claim -> confirm -> admin shows occupant (Req 3.3, 4.2, 4.6, 6.1, 6.3, 6.5)',
		async () => {
			const now = new Date();

			// 1. Admin creates a week + one swim (default High/Intermediate/Low x 10).
			const { weekId, swimId } = await seedOpenSwim(now);

			// 2. Admin gets the share link; a second request is idempotent (Req 3.2).
			const share = await events.getOrCreateShareLink(weekId);
			expect(share.ok).toBe(true);
			if (!share.ok) throw new Error('share failed');
			const shareAgain = await events.getOrCreateShareLink(weekId);
			expect(shareAgain.ok && shareAgain.token).toBe(share.token);

			// 3. A member opens the share link: week + its swims' per-lane availability.
			const resolved = await events.resolveShareLink(share.token, now);
			expect(resolved.ok).toBe(true);
			if (!resolved.ok) throw new Error('resolve failed');
			expect(resolved.week.id).toBe(weekId);
			expect(resolved.swims).toHaveLength(1);
			expect(resolved.swims[0].swimId).toBe(swimId);
			expect(resolved.swims[0].lanes).toHaveLength(3);
			const highBefore = resolved.swims[0].lanes.find((l) => l.name === 'High');
			expect(highBefore).toBeDefined();
			expect(highBefore!.spotCount).toBe(10);
			expect(highBefore!.available).toBe(10);
			const laneId = highBefore!.laneId;

			// 4. Fast-claim a spot in the High lane (reserve, Req 4.2).
			const identity = { memberId: 'provisional-1', memberDisplay: 'Pending member' };
			const claim = await claims.fastClaim(swimId, laneId, identity, now);
			expect(claim.ok).toBe(true);
			if (!claim.ok) throw new Error('fastClaim failed');
			// Req 4.3/6.4: expiry is exactly 3 minutes after the claim.
			expect(claim.expiresAt.getTime()).toBe(now.getTime() + 3 * 60 * 1000);

			// Availability for the High lane decremented by exactly one (Req 4.2/6.3).
			const afterClaim = await events.resolveShareLink(share.token, now);
			expect(afterClaim.ok).toBe(true);
			if (!afterClaim.ok) throw new Error('resolve after claim failed');
			const highAfter = afterClaim.swims[0].lanes.find((l) => l.laneId === laneId);
			expect(highAfter!.available).toBe(9);

			// 5. The member authenticates; confirmClaim binds the authenticated
			//    principal to the reserved spot (Req 4.6, 6.1).
			const principal: AuthenticatedPrincipal = {
				id: 'swimmer@example.com',
				role: 'member',
				displayName: 'Dana Swimmer',
				email: 'swimmer@example.com'
			};
			const confirmed = await claims.confirmClaim(claim.claimId, principal, now);
			expect(confirmed.ok).toBe(true);

			// 6. Admin view maps the occupied spot to the principal's display identity
			//    (Req 6.5) — and exactly one spot in the lane is occupied.
			const admin = await events.getWeekForAdmin(weekId, now);
			expect(admin.ok).toBe(true);
			if (!admin.ok) throw new Error('admin view failed');
			expect(admin.swims).toHaveLength(1);
			const adminHigh = admin.swims[0].lanes.find((l) => l.laneId === laneId);
			expect(adminHigh).toBeDefined();
			const occupied = adminHigh!.spots.filter((s) => s.occupantDisplay !== null);
			expect(occupied).toHaveLength(1);
			expect(occupied[0].occupantDisplay).toBe('Dana Swimmer');
			// Every other spot in the lane remains available.
			const free = adminHigh!.spots.filter((s) => s.occupantDisplay === null);
			expect(free).toHaveLength(9);
		}
	);

	it(
		'auth cookie -> confirm path: completeLogin with a success result confirms the pending claim and redirects (Req 4.6, 6.1)',
		async () => {
			const now = new Date();
			const { swimId } = await seedOpenSwim(now);

			// Reserve a spot exactly as the claim action does, then carry the claim
			// through the same pending_claim cookie contract the action sets.
			const [lane] = await sql<{ id: string }[]>`
				select id from lane where swim_id = ${swimId} order by name limit 1
			`;
			const identity = { memberId: 'provisional-2', memberDisplay: 'Pending member' };
			const claim = await claims.fastClaim(swimId, lane.id, identity, now);
			expect(claim.ok).toBe(true);
			if (!claim.ok) throw new Error('fastClaim failed');

			const cookies = makeCookies({
				[PENDING_CLAIM_COOKIE]: JSON.stringify({
					claimId: claim.claimId,
					expiresAt: claim.expiresAt.toISOString()
				})
			});

			const principal: AuthenticatedPrincipal = {
				id: 'member@example.com',
				role: 'member',
				displayName: 'Robin Member',
				email: 'member@example.com'
			};
			const result: AuthResult = { kind: 'success', principal };

			// The real completeLogin + real ClaimService (DB-backed) — the cookie ->
			// confirm path end to end, no mocks.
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

			// The claim is now a confirmed claim bound to the authenticated member.
			const [row] = await sql<{ status: string; member_display: string }[]>`
				select status, member_display from claim where id = ${claim.claimId}
			`;
			expect(row.status).toBe('confirmed');
			expect(row.member_display).toBe('Robin Member');
		}
	);

	it(
		'home page reflects the created event with the right signup status and shows a created social (Req 7)',
		async () => {
			const now = new Date();

			// An OPEN swim (its week released in the past) and a NOT-YET-OPEN swim (its
			// week releases in the future); both swim datetimes are in the future so
			// both are listed. Each swim lives in its own week here.
			const openSwimDate = new Date(now.getTime() + 10 * 86_400_000);
			const openWeek = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
			expect(openWeek.ok).toBe(true);
			if (!openWeek.ok) throw new Error('open week failed');
			const openCreated = await events.addSwim(
				openWeek.weekId,
				{ swimDate: openSwimDate.toISOString().slice(0, 10), swimTime: '18:00' },
				now
			);
			expect(openCreated.ok).toBe(true);
			if (!openCreated.ok) throw new Error('open swim failed');

			const laterSwimDate = new Date(now.getTime() + 20 * 86_400_000);
			const futureWeek = await events.createWeek({
				releaseTime: new Date(now.getTime() + 5 * 86_400_000) // not yet open
			});
			expect(futureWeek.ok).toBe(true);
			if (!futureWeek.ok) throw new Error('future week failed');
			const futureCreated = await events.addSwim(
				futureWeek.weekId,
				{ swimDate: laterSwimDate.toISOString().slice(0, 10), swimTime: '18:00' },
				now
			);
			expect(futureCreated.ok).toBe(true);
			if (!futureCreated.ok) throw new Error('future swim failed');

			// A social event dated today or later appears on the home page (Req 7.5).
			const socialDate = new Date(now.getTime() + 3 * 86_400_000).toISOString().slice(0, 10);
			const social = await socials.createSocialEvent({
				title: 'Pool Party',
				date: socialDate,
				description: 'Celebrate the start of term.'
			});
			expect(social.ok).toBe(true);

			const view = await home.getHomePage(now);

			// Both weeks are surfaced, ascending by their swim datetime, with correct
			// status. Each week here holds exactly one swim.
			expect(view.upcomingWeeks).toHaveLength(2);
			expect(view.upcomingWeeks[0].swims[0].swimId).toBe(openCreated.swimId);
			expect(view.upcomingWeeks[0].signupStatus).toBe('open');
			expect(view.upcomingWeeks[1].swims[0].swimId).toBe(futureCreated.swimId);
			expect(view.upcomingWeeks[1].signupStatus).toBe('not_yet_open');
			expect(view.noUpcomingSwims).toBe(false);

			// The created social appears.
			expect(view.socialEvents).toHaveLength(1);
			expect(view.socialEvents[0].title).toBe('Pool Party');
		}
	);

	it(
		'sweep releases an expired reservation and returns the expiry message (Req 4.4, 4.5)',
		async () => {
			const now = new Date();
			// Reserve a spot "in the past" so its 3-minute window has already lapsed
			// by `now`. The event must have released BEFORE `past`, so seed an event
			// whose release time is well before it (seedOpenEvent releases at
			// now - 60s, which is AFTER `past` and would gate the claim as not_open).
			const past = new Date(now.getTime() - 10 * 60 * 1000);
			const swim = new Date(now.getTime() + 365 * 86_400_000);
			const week = await events.createWeek({
				releaseTime: new Date(past.getTime() - 60_000) // released before `past`
			});
			expect(week.ok).toBe(true);
			if (!week.ok) throw new Error('seed week failed');
			const added = await events.addSwim(
				week.weekId,
				{ swimDate: swim.toISOString().slice(0, 10), swimTime: '18:00' },
				past
			);
			expect(added.ok).toBe(true);
			if (!added.ok) throw new Error('seed swim failed');
			const swimId = added.swimId;
			const [lane] = await sql<{ id: string }[]>`
				select id from lane where swim_id = ${swimId} order by name limit 1
			`;
			const identity = { memberId: 'provisional-3', memberDisplay: 'Pending member' };
			const claim = await claims.fastClaim(swimId, lane.id, identity, past);
			expect(claim.ok).toBe(true);
			if (!claim.ok) throw new Error('fastClaim failed');

			// Lazy expiry-on-read already frees the spot: availability is full again.
			const avail = await claims.availability(swimId, now);
			const laneAvail = avail.find((l) => l.laneId === lane.id);
			expect(laneAvail!.available).toBe(laneAvail!.spotCount);

			// The sweep flips the expired reservation to released and returns the
			// user-facing expiry message (Req 4.5).
			const swept = await claims.sweepExpired(now);
			expect(swept.released.map((r) => r.claimId)).toContain(claim.claimId);
			expect(swept.message).toBe(
				'Your reservation expired because authentication was not completed in time.'
			);

			const [row] = await sql<{ status: string }[]>`
				select status from claim where id = ${claim.claimId}
			`;
			expect(row.status).toBe('released');
		}
	);
});

describe.skipIf(hasRealDb)('Lane Signups integration (no database configured)', () => {
	it('skips DB-backed integration tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
