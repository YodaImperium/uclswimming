// src/lib/server/services/home-page-service.test.ts
//
// Task 9.4 — property + example tests for HomePageService.
//
// Feature: lane-signups
//   Property 17: Home page selects, orders, and labels swims correctly
//                (Req 7.1, 7.2, 7.3, 7.4)
//   Property 18: Home page selects and orders upcoming social events
//                (Req 7.5, 8.4)
//   Example: "no scheduled swims" message when none exist (Req 7.6)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import {
	HomePageService,
	homePageViewForSession,
	MAX_UPCOMING_WEEKS,
	NO_SWIMS_MESSAGE,
	SIGNED_OUT_WEEK_LIMIT,
	type HomePageView,
	type UpcomingWeek
} from './home-page-service';
import { SocialEventService } from './social-event-service';
import { combinedSwimDatetime, generateToken } from './event-service';
import { db } from '../db';
import { shareLink, signupEvent, swim } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

/** Fixed reference "now" so generated offsets are deterministic per run. */
const NOW = new Date('2025-06-15T12:00:00Z');

/** YYYY-MM-DD for a Date (UTC). */
function ymd(d: Date): string {
	return d.toISOString().slice(0, 10);
}

/** HH:MM:SS for a Date (UTC). */
function hms(d: Date): string {
	return d.toISOString().slice(11, 19);
}

/**
 * Insert a week (signup event) + a single swim directly (bypassing EventService
 * validation so we can freely place swims in the past or future). There is no
 * longer a table CHECK tying the release to the swim datetime — that rule lives
 * in the service — so the helper can place a swim anywhere. Returns the week id
 * and the swim id (home-page entries are keyed by swim).
 */
async function insertWeekSwim(
	swimAt: Date,
	releaseAt: Date
): Promise<{ weekId: string; swimId: string }> {
	const [week] = await db
		.insert(signupEvent)
		.values({ releaseTime: releaseAt })
		.returning({ id: signupEvent.id });
	const [s] = await db
		.insert(swim)
		.values({ eventId: week.id, swimDate: ymd(swimAt), swimTime: hms(swimAt) })
		.returning({ id: swim.id });
	return { weekId: week.id, swimId: s.id };
}

/** Create a share link for a week directly (bypassing the writing service). */
async function insertShareLink(weekId: string): Promise<string> {
	const token = generateToken();
	await db.insert(shareLink).values({ eventId: weekId, token });
	return token;
}

describe.skipIf(!hasRealDb)('HomePageService (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new HomePageService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 17: the home page returns at most the next
	// 20 swims whose combined swim datetime is later than now, ordered ascending
	// by swim datetime, each carrying its release time and a status of 'open'
	// when now >= releaseTime and 'not_yet_open' otherwise.
	it('Property 17: home page selects, orders, and labels swims correctly', async () => {
		await fc.assert(
			fc.asyncProperty(
				// Each generated swim: minutes-from-now for the swim (can be negative =
				// past), and how long before the swim its release is (>= 0 minutes),
				// plus whether the release is already past relative to now.
				fc.array(
					fc.record({
						// swim offset in minutes from NOW, range roughly +/- 40 days.
						swimOffsetMin: fc.integer({ min: -60 * 24 * 40, max: 60 * 24 * 40 }),
						// release offset in minutes BEFORE the swim (release <= swim).
						releaseBeforeSwimMin: fc.integer({ min: 0, max: 60 * 24 * 30 })
					}),
					{ minLength: 0, maxLength: 25 }
				),
				async (specs) => {
					await truncateAll(sql);

					// Each spec seeds a distinct WEEK with ONE swim, so each future swim
					// maps 1:1 to an upcoming-week entry keyed by its weekId.
					const expected: { weekId: string; swimMs: number; releaseMs: number }[] = [];

					for (const spec of specs) {
						const swimAt = new Date(NOW.getTime() + spec.swimOffsetMin * 60_000);
						const releaseAt = new Date(swimAt.getTime() - spec.releaseBeforeSwimMin * 60_000);
						const { weekId } = await insertWeekSwim(swimAt, releaseAt);

						// Compare using the SAME combined-datetime convention the service
						// uses (second-truncated swim date+time, UTC).
						const swimMs = combinedSwimDatetime(ymd(swimAt), hms(swimAt)).getTime();
						if (swimMs > NOW.getTime()) {
							expected.push({ weekId, swimMs, releaseMs: releaseAt.getTime() });
						}
					}

					// Expected: future weeks ascending by their swim datetime, capped at 20.
					expected.sort((a, b) => a.swimMs - b.swimMs);
					const expectedTop = expected.slice(0, MAX_UPCOMING_WEEKS);

					const view = await service.getHomePage(NOW);

					// Count & cap (Req 7.1).
					expect(view.upcomingWeeks.length).toBe(expectedTop.length);
					expect(view.upcomingWeeks.length).toBeLessThanOrEqual(MAX_UPCOMING_WEEKS);

					// Ascending order by the week's earliest swim datetime (Req 7.1).
					for (let i = 1; i < view.upcomingWeeks.length; i++) {
						const prev = view.upcomingWeeks[i - 1];
						const cur = view.upcomingWeeks[i];
						const prevMs = combinedSwimDatetime(
							prev.swims[0].swimDate,
							prev.swims[0].swimTime
						).getTime();
						const curMs = combinedSwimDatetime(
							cur.swims[0].swimDate,
							cur.swims[0].swimTime
						).getTime();
						expect(prevMs).toBeLessThanOrEqual(curMs);
						// Every selected swim is strictly in the future (Req 7.1).
						expect(curMs).toBeGreaterThan(NOW.getTime());
					}

					// Release time (Req 7.2) and open / not-yet-open status (Req 7.3/7.4).
					const expectedById = new Map(expectedTop.map((e) => [e.weekId, e]));
					for (const weekEntry of view.upcomingWeeks) {
						const exp = expectedById.get(weekEntry.weekId);
						expect(exp).toBeDefined();
						if (!exp) continue;
						expect(weekEntry.releaseTime.getTime()).toBe(exp.releaseMs);
						const expectedStatus = exp.releaseMs <= NOW.getTime() ? 'open' : 'not_yet_open';
						expect(weekEntry.signupStatus).toBe(expectedStatus);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 17b: each upcoming week carries the share
	// link token of its week when a share link exists, and null when it does
	// not. The home page reads the token read-only (it never creates a link), so
	// only weeks seeded with a share_link row expose a token (Req 3.x, 7.x).
	it('Property 17: upcoming weeks expose the week share token, or null when none exists', async () => {
		await fc.assert(
			fc.asyncProperty(
				// Each future swim: minutes-from-now (> 0) and whether it has a share link.
				fc.array(
					fc.record({
						swimOffsetMin: fc.integer({ min: 1, max: 60 * 24 * 30 }),
						hasLink: fc.boolean()
					}),
					{ minLength: 0, maxLength: 20 }
				),
				async (specs) => {
					await truncateAll(sql);

					// weekId -> expected token (string when the week is linked, null otherwise).
					const expectedToken = new Map<string, string | null>();

					for (const spec of specs) {
						const swimAt = new Date(NOW.getTime() + spec.swimOffsetMin * 60_000);
						// Release in the past so the week is 'open' and surely listed.
						const releaseAt = new Date(NOW.getTime() - 60_000);
						const { weekId } = await insertWeekSwim(swimAt, releaseAt);
						const token = spec.hasLink ? await insertShareLink(weekId) : null;
						expectedToken.set(weekId, token);
					}

					const view = await service.getHomePage(NOW);

					expect(view.upcomingWeeks.length).toBe(expectedToken.size);
					for (const weekEntry of view.upcomingWeeks) {
						expect(expectedToken.has(weekEntry.weekId)).toBe(true);
						expect(weekEntry.shareToken).toBe(expectedToken.get(weekEntry.weekId) ?? null);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 18: the home page displays exactly those
	// social events whose date is on or after today, ordered ascending by date.
	it('Property 18: home page selects and orders upcoming social events', async () => {
		const socialService = new SocialEventService();

		await fc.assert(
			fc.asyncProperty(
				// Each social: day offset from NOW's date (can be negative = past).
				fc.array(fc.integer({ min: -60, max: 60 }), { minLength: 0, maxLength: 15 }),
				async (dayOffsets) => {
					await truncateAll(sql);

					const today = ymd(NOW);
					const expectedDates: string[] = [];

					for (let i = 0; i < dayOffsets.length; i++) {
						const d = new Date(NOW.getTime() + dayOffsets[i] * 86_400_000);
						const date = ymd(d);
						const created = await socialService.createSocialEvent({
							title: `Social ${i}`,
							date,
							description: `Description ${i}`
						});
						expect(created.ok).toBe(true);
						if (date >= today) expectedDates.push(date);
					}

					expectedDates.sort();

					const view = await service.getHomePage(NOW);

					// Exactly the upcoming socials (date >= today).
					expect(view.socialEvents.length).toBe(expectedDates.length);

					// Ascending by date, and all on/after today.
					const actualDates = view.socialEvents.map((s) => s.date);
					for (let i = 1; i < actualDates.length; i++) {
						expect(actualDates[i - 1] <= actualDates[i]).toBe(true);
					}
					for (const d of actualDates) {
						expect(d >= today).toBe(true);
					}
					expect(actualDates).toEqual(expectedDates);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Example (Req 7.6): no qualifying upcoming swims -> no-swims message.
	it('Req 7.6: home page returns the no-swims message when none exist', async () => {
		await truncateAll(sql);

		// Insert only a PAST swim so there is nothing upcoming.
		const pastSwim = new Date(NOW.getTime() - 86_400_000);
		await insertWeekSwim(pastSwim, new Date(pastSwim.getTime() - 3_600_000));

		const view = await service.getHomePage(NOW);
		expect(view.upcomingWeeks).toHaveLength(0);
		expect(view.noUpcomingSwims).toBe(true);
		expect(view.noUpcomingSwimsMessage).toBe(NO_SWIMS_MESSAGE);
	});
});

describe.skipIf(hasRealDb)('HomePageService (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});

// --- Signed-out privacy gate (pure, DB-free) ---------------------------------
//
// homePageViewForSession is a pure function, so these tests run WITH or
// WITHOUT a database. They pin the home-page-list privacy policy: signed-in
// members get the full view; signed-out visitors get a one-week teaser with
// share tokens stripped. The /e/{token} week pages are NOT gated by this.

describe('homePageViewForSession (pure privacy gate, no DB)', () => {
	const makeWeek = (id: string, shareToken: string | null = `token-${id}`): UpcomingWeek => ({
		weekId: id,
		releaseTime: new Date('2025-06-01T00:00:00Z'),
		signupStatus: 'open',
		shareToken,
		swims: [{ swimId: `swim-${id}`, swimDate: '2025-06-16', swimTime: '18:00:00' }],
		firstSwimDate: '2025-06-16',
		lastSwimDate: '2025-06-16'
	});

	const makeView = (weeks: UpcomingWeek[]): HomePageView => ({
		upcomingWeeks: weeks,
		socialEvents: [],
		noUpcomingSwims: weeks.length === 0,
		...(weeks.length === 0 ? { noUpcomingSwimsMessage: NO_SWIMS_MESSAGE } : {})
	});

	it('returns the full view unchanged when signed in', () => {
		const view = makeView([makeWeek('a'), makeWeek('b'), makeWeek('c')]);

		const result = homePageViewForSession(view, true);

		expect(result).toBe(view);
		expect(result.upcomingWeeks).toHaveLength(3);
		expect(result.upcomingWeeks.map((w) => w.shareToken)).toEqual([
			'token-a',
			'token-b',
			'token-c'
		]);
	});

	it('limits signed-out visitors to one teaser week and strips share tokens', () => {
		const view = makeView([makeWeek('a'), makeWeek('b'), makeWeek('c')]);

		const result = homePageViewForSession(view, false);

		expect(result.upcomingWeeks).toHaveLength(SIGNED_OUT_WEEK_LIMIT);
		// The earliest week survives as the teaser...
		expect(result.upcomingWeeks[0].weekId).toBe('a');
		// ...with its share token stripped so the list leaks no links...
		expect(result.upcomingWeeks[0].shareToken).toBeNull();
		// ...but the rest of the teaser data is kept (it renders blurred).
		expect(result.upcomingWeeks[0].swims).toEqual(view.upcomingWeeks[0].swims);
		expect(result.upcomingWeeks[0].firstSwimDate).toBe('2025-06-16');
		// The signed-in view passed in is not mutated.
		expect(view.upcomingWeeks).toHaveLength(3);
		expect(view.upcomingWeeks[0].shareToken).toBe('token-a');
	});

	it('keeps the no-swims state consistent when signed out', () => {
		const result = homePageViewForSession(makeView([]), false);

		expect(result.upcomingWeeks).toHaveLength(0);
		expect(result.noUpcomingSwims).toBe(true);
		expect(result.noUpcomingSwimsMessage).toBe(NO_SWIMS_MESSAGE);
	});

	it('keeps noUpcomingSwims false when a teaser week remains', () => {
		const result = homePageViewForSession(makeView([makeWeek('a'), makeWeek('b')]), false);

		expect(result.upcomingWeeks).toHaveLength(1);
		expect(result.noUpcomingSwims).toBe(false);
	});

	it('leaves social events untouched for signed-out visitors', () => {
		const view = makeView([makeWeek('a')]);

		const result = homePageViewForSession(view, false);

		expect(result.socialEvents).toBe(view.socialEvents);
	});
});
