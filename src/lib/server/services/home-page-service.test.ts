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
import { HomePageService, MAX_UPCOMING_SWIMS, NO_SWIMS_MESSAGE } from './home-page-service';
import { SocialEventService } from './social-event-service';
import { combinedSwimDatetime, generateToken } from './event-service';
import { db } from '../db';
import { shareLink, signupEvent } from '../db/schema';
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
 * Insert a signup event directly (bypassing EventService validation so we can
 * freely place swims in the past or future). The DB CHECK requires
 * release_time <= swim datetime, so the caller must honour that.
 */
async function insertEvent(swimAt: Date, releaseAt: Date): Promise<string> {
	const [row] = await db
		.insert(signupEvent)
		.values({
			swimDate: ymd(swimAt),
			swimTime: hms(swimAt),
			releaseTime: releaseAt
		})
		.returning({ id: signupEvent.id });
	return row.id;
}

/** Create a share link for an event directly (bypassing the writing service). */
async function insertShareLink(eventId: string): Promise<string> {
	const token = generateToken();
	await db.insert(shareLink).values({ eventId, token });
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

					const expected: { id: string; swimMs: number; releaseMs: number }[] = [];

					for (const spec of specs) {
						const swimAt = new Date(NOW.getTime() + spec.swimOffsetMin * 60_000);
						const releaseAt = new Date(swimAt.getTime() - spec.releaseBeforeSwimMin * 60_000);
						const id = await insertEvent(swimAt, releaseAt);

						// Compare using the SAME combined-datetime convention the service
						// uses (second-truncated swim date+time, UTC).
						const swimMs = combinedSwimDatetime(ymd(swimAt), hms(swimAt)).getTime();
						if (swimMs > NOW.getTime()) {
							expected.push({ id, swimMs, releaseMs: releaseAt.getTime() });
						}
					}

					// Expected: future swims ascending by swim datetime, capped at 20.
					expected.sort((a, b) => a.swimMs - b.swimMs);
					const expectedTop = expected.slice(0, MAX_UPCOMING_SWIMS);

					const view = await service.getHomePage(NOW);

					// Count & cap (Req 7.1).
					expect(view.upcomingSwims.length).toBe(expectedTop.length);
					expect(view.upcomingSwims.length).toBeLessThanOrEqual(MAX_UPCOMING_SWIMS);

					// Ascending order by swim datetime (Req 7.1).
					for (let i = 1; i < view.upcomingSwims.length; i++) {
						const prev = view.upcomingSwims[i - 1];
						const cur = view.upcomingSwims[i];
						const prevMs = combinedSwimDatetime(prev.swimDate, prev.swimTime).getTime();
						const curMs = combinedSwimDatetime(cur.swimDate, cur.swimTime).getTime();
						expect(prevMs).toBeLessThanOrEqual(curMs);
						// Every selected swim is strictly in the future (Req 7.1).
						expect(curMs).toBeGreaterThan(NOW.getTime());
					}

					// Release time (Req 7.2) and open / not-yet-open status (Req 7.3/7.4).
					const expectedById = new Map(expectedTop.map((e) => [e.id, e]));
					for (const swim of view.upcomingSwims) {
						const exp = expectedById.get(swim.eventId);
						expect(exp).toBeDefined();
						if (!exp) continue;
						expect(swim.releaseTime.getTime()).toBe(exp.releaseMs);
						const expectedStatus = exp.releaseMs <= NOW.getTime() ? 'open' : 'not_yet_open';
						expect(swim.signupStatus).toBe(expectedStatus);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 17b: each upcoming swim carries the share
	// link token of its event when a share link exists, and null when it does
	// not. The home page reads the token read-only (it never creates a link), so
	// only events seeded with a share_link row expose a token (Req 3.x, 7.x).
	it('Property 17: upcoming swims expose the event share token, or null when none exists', async () => {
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

					// eventId -> expected token (string when linked, null otherwise).
					const expectedToken = new Map<string, string | null>();

					for (const spec of specs) {
						const swimAt = new Date(NOW.getTime() + spec.swimOffsetMin * 60_000);
						// Release in the past so the swim is 'open' and surely listed.
						const releaseAt = new Date(NOW.getTime() - 60_000);
						const id = await insertEvent(swimAt, releaseAt);
						const token = spec.hasLink ? await insertShareLink(id) : null;
						expectedToken.set(id, token);
					}

					const view = await service.getHomePage(NOW);

					expect(view.upcomingSwims.length).toBe(expectedToken.size);
					for (const swim of view.upcomingSwims) {
						expect(expectedToken.has(swim.eventId)).toBe(true);
						expect(swim.shareToken).toBe(expectedToken.get(swim.eventId) ?? null);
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
		await insertEvent(pastSwim, new Date(pastSwim.getTime() - 3_600_000));

		const view = await service.getHomePage(NOW);
		expect(view.upcomingSwims).toHaveLength(0);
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
