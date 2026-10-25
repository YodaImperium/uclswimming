// src/lib/server/services/home-page-service.ts
//
// HomePageService — composes the public home-page view (Requirement 7). Like the
// other services it is a DB-touching layer; routes/load functions are thin
// adapters over `getHomePage`. It composes SocialEventService for the upcoming
// socials (Req 7.5 / 8.4) and queries signup events directly for the upcoming
// swims (Req 7.1–7.4, 7.6).
//
// Swim date+time are combined with the SAME UTC convention EventService uses
// (`${swimDate}T${swimTime}Z`, via `combinedSwimDatetime`), so "later than now"
// and the open / not-yet-open labelling agree with the rest of the system.

import { asc, eq } from 'drizzle-orm';
import { db as defaultDb } from '../db';
import { shareLink, signupEvent } from '../db/schema';
import { combinedSwimDatetime, type Database } from './event-service';
import { SocialEventService, type UpcomingSocialEvent } from './social-event-service';

// --- Constants --------------------------------------------------------------

/** Req 7.1: show at most the next 20 upcoming swims. */
export const MAX_UPCOMING_SWIMS = 20;

/** Req 7.6: message shown when there are no qualifying upcoming swims. */
export const NO_SWIMS_MESSAGE = 'There are no scheduled swims.';

// --- View types -------------------------------------------------------------

/** Req 7.3 / 7.4: whether sign-ups for a swim are open yet. */
export type SignupStatus = 'not_yet_open' | 'open';

export interface UpcomingSwim {
	eventId: string;
	/** Calendar date as YYYY-MM-DD. */
	swimDate: string;
	/** Time of day as HH:MM:SS. */
	swimTime: string;
	/** Req 7.2: the release time for this swim's signup event. */
	releaseTime: Date;
	/** Req 7.3 / 7.4: 'not_yet_open' while now < releaseTime, else 'open'. */
	signupStatus: SignupStatus;
	/**
	 * Req 3.x: the existing share-link token for this swim's event, or null when
	 * no share link has been created yet. Read-only — the public home-page load
	 * never creates a link. The home page links an open swim to its claim page
	 * (/e/{shareToken}) only when this is non-null.
	 */
	shareToken: string | null;
}

export interface HomePageView {
	/** Req 7.1: up to the next 20 future swims, ascending by swim datetime. */
	upcomingSwims: UpcomingSwim[];
	/** Req 7.5 / 8.4: upcoming social events (date >= today), ascending. */
	socialEvents: UpcomingSocialEvent[];
	/** Req 7.6: true when there are no qualifying upcoming swims. */
	noUpcomingSwims: boolean;
	/** Req 7.6: the no-swims message, present only when noUpcomingSwims is true. */
	noUpcomingSwimsMessage?: string;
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
	 *  - upcomingSwims: swims whose combined swim date+time is strictly later than
	 *    `now`, ordered ascending by swim datetime, capped at 20 (Req 7.1). Each
	 *    carries its release time (Req 7.2) and a signup status of 'not_yet_open'
	 *    while `now < releaseTime` (Req 7.3) or 'open' once `releaseTime <= now`
	 *    and the swim datetime is still in the future (Req 7.4).
	 *  - socialEvents: via SocialEventService.listUpcoming(now) — date >= today,
	 *    ascending (Req 7.5 / 8.4).
	 *  - noUpcomingSwims / message: set when no qualifying swims exist (Req 7.6).
	 *
	 * Filtering/ordering is done in application code using the shared
	 * `combinedSwimDatetime` convention so comparisons match EventService. The DB
	 * orders by (swim_date, swim_time) which, for valid times, agrees with the
	 * combined-datetime ordering.
	 */
	async getHomePage(now: Date = new Date()): Promise<HomePageView> {
		const nowMs = now.getTime();

		// Left-join share_link (unique per event) so events without a link get a
		// null token and events with one carry it — in a single read, no N+1, and
		// WITHOUT creating any link (a public home-page load must be read-only).
		const rows = await this.db
			.select({
				id: signupEvent.id,
				swimDate: signupEvent.swimDate,
				swimTime: signupEvent.swimTime,
				releaseTime: signupEvent.releaseTime,
				shareToken: shareLink.token
			})
			.from(signupEvent)
			.leftJoin(shareLink, eq(shareLink.eventId, signupEvent.id))
			.orderBy(asc(signupEvent.swimDate), asc(signupEvent.swimTime));

		const upcomingSwims: UpcomingSwim[] = [];
		for (const row of rows) {
			const swimMs = combinedSwimDatetime(row.swimDate, row.swimTime).getTime();
			// Req 7.1: only swims strictly later than now.
			if (swimMs <= nowMs) continue;

			const releaseTime = row.releaseTime;
			// Req 7.3 / 7.4: open once the release time is at or before now.
			const signupStatus: SignupStatus = releaseTime.getTime() <= nowMs ? 'open' : 'not_yet_open';

			upcomingSwims.push({
				eventId: row.id,
				swimDate: row.swimDate,
				swimTime: row.swimTime,
				releaseTime,
				signupStatus,
				shareToken: row.shareToken ?? null
			});

			// Req 7.1: cap at the next 20.
			if (upcomingSwims.length >= MAX_UPCOMING_SWIMS) break;
		}

		const socialEvents = await this.socialEvents.listUpcoming(now);

		const noUpcomingSwims = upcomingSwims.length === 0;
		return {
			upcomingSwims,
			socialEvents,
			noUpcomingSwims,
			...(noUpcomingSwims ? { noUpcomingSwimsMessage: NO_SWIMS_MESSAGE } : {})
		};
	}
}
