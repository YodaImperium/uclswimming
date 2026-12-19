// src/lib/server/services/home-page-service.ts
//
// HomePageService — composes the public home-page view (Requirement 7). Like the
// other services it is a DB-touching layer; routes/load functions are thin
// adapters over `getHomePage`. It composes SocialEventService for the upcoming
// socials (Req 7.5 / 8.4) and queries signup events for the upcoming WEEKS
// (Req 7.1–7.4, 7.6).
//
// The home page lists WEEKS: each week is one clickable card linking to its
// claim page (which shows the whole week). A week qualifies when it has at least
// one swim still in the future. Swim date+time are combined with the SAME UTC
// convention EventService uses (`${swimDate}T${swimTime}Z`, via
// `combinedSwimDatetime`), so "later than now" and the open / not-yet-open
// labelling agree with the rest of the system.

import { asc, eq } from 'drizzle-orm';
import { db as defaultDb } from '../db';
import { shareLink, signupEvent, swim } from '../db/schema';
import { combinedSwimDatetime, type Database } from './event-service';
import { SocialEventService, type UpcomingSocialEvent } from './social-event-service';

// --- Constants --------------------------------------------------------------

/** Req 7.1: show at most the next 20 upcoming weeks. */
export const MAX_UPCOMING_WEEKS = 20;

/** Req 7.6: message shown when there are no qualifying upcoming weeks. */
export const NO_SWIMS_MESSAGE = 'There are no scheduled swims.';

// --- View types -------------------------------------------------------------

/** Req 7.3 / 7.4: whether sign-ups for a week are open yet. */
export type SignupStatus = 'not_yet_open' | 'open';

/** A single swim within an upcoming week, for the week card's day list. */
export interface UpcomingWeekSwim {
	swimId: string;
	/** Calendar date as YYYY-MM-DD. */
	swimDate: string;
	/** Time of day as HH:MM:SS. */
	swimTime: string;
}

export interface UpcomingWeek {
	/** The week (signup event) this entry represents. */
	weekId: string;
	/** Req 7.2: the single release time for this week. */
	releaseTime: Date;
	/** Req 7.3 / 7.4: 'not_yet_open' while now < releaseTime, else 'open'. */
	signupStatus: SignupStatus;
	/**
	 * Req 3.x: the existing share-link token for this week, or null when no share
	 * link has been created yet. Read-only — the public home-page load never
	 * creates a link. The home page makes the week card link to its claim page
	 * (/e/{shareToken}, which shows the WHOLE week) only when this is non-null.
	 */
	shareToken: string | null;
	/** The week's swims that have not fully passed, ascending by datetime. */
	swims: UpcomingWeekSwim[];
	/** Earliest upcoming swim date in the week (YYYY-MM-DD). */
	firstSwimDate: string;
	/** Latest upcoming swim date in the week (YYYY-MM-DD). */
	lastSwimDate: string;
}

export interface HomePageView {
	/** Req 7.1: up to the next 20 upcoming weeks, ascending by first swim datetime. */
	upcomingWeeks: UpcomingWeek[];
	/** Req 7.5 / 8.4: upcoming social events (date >= today), ascending. */
	socialEvents: UpcomingSocialEvent[];
	/** Req 7.6: true when there are no qualifying upcoming weeks. */
	noUpcomingSwims: boolean;
	/** Req 7.6: the no-swims message, present only when noUpcomingSwims is true. */
	noUpcomingSwimsMessage?: string;
}

// --- Signed-out privacy gate (home-page LIST only) ---------------------------

/**
 * How many weeks the home-page list sends to a visitor WITHOUT a session.
 * The page renders that single week blurred with a sign-in prompt over it.
 */
export const SIGNED_OUT_WEEK_LIMIT = 1;

/**
 * Privacy gate for the home-page LIST only. The week / sign-up pages
 * themselves (/e/{token}) stay public for anyone holding the link — this
 * function never blocks those routes; it only limits what the home page
 * hands out in its payload:
 *
 *  - signed in:  the full view, returned unchanged;
 *  - signed out: at most SIGNED_OUT_WEEK_LIMIT weeks (the blurred teaser)
 *    with share tokens stripped, so the list neither shows nor links weeks.
 *
 * `noUpcomingSwims` and its message stay consistent without recomputation:
 * truncating to >= 1 week never empties a non-empty list, and an already
 * empty view keeps its flag and message. Social events are untouched.
 *
 * Pure and DB-free so the policy is unit-testable in isolation (the load in
 * +page.server.ts applies it with `locals.session !== null`).
 */
export function homePageViewForSession(view: HomePageView, signedIn: boolean): HomePageView {
	if (signedIn) return view;
	return {
		...view,
		upcomingWeeks: view.upcomingWeeks
			.slice(0, SIGNED_OUT_WEEK_LIMIT)
			.map((week) => ({ ...week, shareToken: null }))
	};
}

// --- Service ----------------------------------------------------------------

export class HomePageService {
	private readonly socialEvents: SocialEventService;

	constructor(
		private readonly db: Database = defaultDb,
		socialEventService?: SocialEventService
	) {
		this.socialEvents = socialEventService ?? new SocialEventService(db);
	}

	/**
	 * Req 7.1–7.6 — compose the home-page view.
	 *
	 * The home page lists WEEKS, not individual swims: each week is one clickable
	 * card that links to its claim page (/e/{shareToken}), which shows the whole
	 * week. A week qualifies when it has at least one swim whose combined date+time
	 * is still later than `now`. Within a card the still-upcoming swims are listed
	 * for context, but the week appears as long as any one of them is in the
	 * future — so a week never silently disappears just because its earliest swim
	 * has passed while later swims remain.
	 *
	 *  - upcomingWeeks: weeks with >= 1 future swim, ordered ascending by their
	 *    earliest upcoming swim datetime, capped at 20 (Req 7.1). Each carries its
	 *    release time (Req 7.2) and a signup status of 'not_yet_open' while
	 *    `now < releaseTime` (Req 7.3) or 'open' once `releaseTime <= now` (Req 7.4).
	 *  - socialEvents: via SocialEventService.listUpcoming(now) — date >= today,
	 *    ascending (Req 7.5 / 8.4).
	 *  - noUpcomingSwims / message: set when no qualifying weeks exist (Req 7.6).
	 *
	 * Filtering/ordering uses the shared `combinedSwimDatetime` convention so
	 * comparisons match EventService.
	 */
	async getHomePage(now: Date = new Date()): Promise<HomePageView> {
		const nowMs = now.getTime();

		// Read every swim joined to its WEEK (for the single release time) and the
		// week's share_link (unique per week; null when none) — one read, no N+1,
		// and WITHOUT creating any link (a public home-page load must be read-only).
		const rows = await this.db
			.select({
				swimId: swim.id,
				weekId: signupEvent.id,
				swimDate: swim.swimDate,
				swimTime: swim.swimTime,
				releaseTime: signupEvent.releaseTime,
				shareToken: shareLink.token
			})
			.from(swim)
			.innerJoin(signupEvent, eq(swim.eventId, signupEvent.id))
			.leftJoin(shareLink, eq(shareLink.eventId, signupEvent.id))
			.orderBy(asc(swim.swimDate), asc(swim.swimTime));

		// Aggregate still-upcoming swims by week, preserving swim-datetime order.
		const byWeek = new Map<
			string,
			{
				weekId: string;
				releaseTime: Date;
				shareToken: string | null;
				swims: UpcomingWeekSwim[];
				firstSwimMs: number;
			}
		>();

		for (const row of rows) {
			const swimMs = combinedSwimDatetime(row.swimDate, row.swimTime).getTime();
			// Only swims strictly later than now contribute (Req 7.1).
			if (swimMs <= nowMs) continue;

			const existing = byWeek.get(row.weekId);
			if (existing) {
				existing.swims.push({ swimId: row.swimId, swimDate: row.swimDate, swimTime: row.swimTime });
				if (swimMs < existing.firstSwimMs) existing.firstSwimMs = swimMs;
			} else {
				byWeek.set(row.weekId, {
					weekId: row.weekId,
					releaseTime: row.releaseTime,
					shareToken: row.shareToken ?? null,
					swims: [{ swimId: row.swimId, swimDate: row.swimDate, swimTime: row.swimTime }],
					firstSwimMs: swimMs
				});
			}
		}

		// Order weeks by their earliest upcoming swim datetime, cap at 20 (Req 7.1).
		const upcomingWeeks: UpcomingWeek[] = Array.from(byWeek.values())
			.sort((a, b) => a.firstSwimMs - b.firstSwimMs)
			.slice(0, MAX_UPCOMING_WEEKS)
			.map((w) => {
				const signupStatus: SignupStatus =
					w.releaseTime.getTime() <= nowMs ? 'open' : 'not_yet_open';
				return {
					weekId: w.weekId,
					releaseTime: w.releaseTime,
					signupStatus,
					shareToken: w.shareToken,
					swims: w.swims,
					firstSwimDate: w.swims[0].swimDate,
					lastSwimDate: w.swims[w.swims.length - 1].swimDate
				};
			});

		const socialEvents = await this.socialEvents.listUpcoming(now);

		const noUpcomingSwims = upcomingWeeks.length === 0;
		return {
			upcomingWeeks,
			socialEvents,
			noUpcomingSwims,
			...(noUpcomingSwims ? { noUpcomingSwimsMessage: NO_SWIMS_MESSAGE } : {})
		};
	}
}
