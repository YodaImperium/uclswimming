// src/routes/e/[token]/+page.server.ts
//
// Share-link claim interface (Requirements 3.3, 3.4, 4.1–4.3, 4.5, 4.7, 5.2,
// 6.2, 12.1, 12.2, 12.3, 13.2). This is a thin adapter over EventService +
// ClaimService + the auth module's session helper per the design's "Services
// are the only DB-touching layer" rule. It runs server-side only (it imports
// server services), hence `+page.server.ts`.
//
// A share token resolves to a WHOLE WEEK, so the page shows every swim in the
// week on one page. A claim targets a specific swim's lane: the form posts both
// `laneId` and `swimId`, and the action re-resolves the token server-side and
// validates the posted swim belongs to the resolved week before claiming — the
// week/swim are never trusted from the client.
//
// `load`  — resolves the share token to the week + its swims (each with per-lane
//           availability + occupant lists, Req 3.3). An unknown token throws a
//           SvelteKit 404 so the route renders a not-found page (Req 3.4; see
//           +error.svelte). It also detects a logged-in member via
//           `getSession(cookies)` and hands the page a `signedIn` indicator
//           (Req 12.1) — only the display name leaves the server.
//
// actions.claim — branches on the session (Req 12.1–12.3):
//   - SESSION-FIRST (valid session): claim with the REAL member identity and
//     immediately confirm it. A per-member (per-swim) duplicate surfaces as
//     `already_claimed` (Req 13.2). Returns `{ confirmed: true, laneId }`.
//   - NO SESSION: the PROVISIONAL fast-claim path — reserve under a generated id,
//     drop the short-lived `pending_claim` cookie carrying { claimId, expiresAt }
//     so /auth/callback can confirm it, and return the claim id + expiry so the
//     page shows the countdown + authenticate prompt (Req 4.2/4.3, 12.3).
//   Expected failures map to `fail(...)` with a user-facing message.

import { error, fail } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import {
	EventService,
	type SwimWithOccupants
} from '../../../lib/server/services/event-service';
import {
	ClaimService,
	GRACE_PERIOD_MS
} from '../../../lib/server/services/claim-service';
import { getSession } from '../../../lib/server/auth';
import { PENDING_CLAIM_COOKIE, type PendingClaimCookie } from './pending-claim';
import type { Actions, PageServerLoad } from './$types';

/** UUID shape guard so a malformed posted id fails as a 400, not a 500 uuid cast. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Parse the pending_claim cookie defensively; null when absent or malformed. */
function readPendingClaim(raw: string | undefined): PendingClaimCookie | null {
	if (!raw) return null;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (
			typeof parsed === 'object' &&
			parsed !== null &&
			typeof (parsed as PendingClaimCookie).claimId === 'string' &&
			UUID_RE.test((parsed as PendingClaimCookie).claimId) &&
			typeof (parsed as PendingClaimCookie).expiresAt === 'string'
		) {
			return parsed as PendingClaimCookie;
		}
		return null;
	} catch {
		return null;
	}
}

/** Serializable shape of the resolved share-link view handed to the page. */
interface ClaimPageData {
	token: string;
	week: { id: string; releaseTime: Date };
	swims: SwimWithOccupants[];
	/**
	 * Req 12.1: when a valid session is present, the page shows the member as
	 * already signed in and offers to claim directly. Only the display name is
	 * exposed — the session id/email never leave the server.
	 */
	signedIn: { displayName: string } | null;
	/**
	 * For a signed-in member: the lane they already hold an active claim in, per
	 * swim (at most one per swim). Used to grey out the other lanes' sign-up
	 * buttons and to show the cancel button on their own lane. Claim ids are
	 * never sent to the client — the release action re-derives them server-side
	 * from the session.
	 */
	myClaims: { swimId: string; laneId: string }[];
}

export const load: PageServerLoad = async ({ params, cookies }): Promise<ClaimPageData> => {
	const eventService = new EventService();
	const result = await eventService.resolveShareLink(params.token);

	if (!result.ok) {
		// Req 3.4: unknown token -> not-found page (rendered by +error.svelte).
		throw error(404, 'This sign-up link could not be found.');
	}

	// Req 12.1: detect a logged-in member through the auth module (never by
	// reading the cookie directly). Expose only the display name to the page.
	const session = await getSession(cookies);

	const myClaims = session
		? await new ClaimService()
				.memberActiveClaimsForWeek(result.week.id, session.id)
				.then((rows) => rows.map((r) => ({ swimId: r.swimId, laneId: r.laneId })))
		: [];

	return {
		token: params.token,
		week: result.week,
		swims: result.swims,
		signedIn: session ? { displayName: session.displayName } : null,
		myClaims
	};
};

export const actions: Actions = {
	/**
	 * Fast-claim a spot in the chosen swim's lane (Req 4.1–4.3). Thin adapter:
	 * validate the form input, re-resolve the token server-side, confirm the
	 * posted swim belongs to the resolved week, call ClaimService.fastClaim, and
	 * translate the discriminated result into either a success payload (with the
	 * countdown data) or a `fail(...)` carrying the right user-facing message.
	 */
	claim: async ({ request, params, cookies }) => {
		const form = await request.formData();
		const laneIdRaw = form.get('laneId');
		const swimIdRaw = form.get('swimId');
		const laneId = typeof laneIdRaw === 'string' ? laneIdRaw.trim() : '';
		const swimId = typeof swimIdRaw === 'string' ? swimIdRaw.trim() : '';

		if (!UUID_RE.test(laneId)) {
			return fail(400, { error: 'invalid', message: 'Please choose a lane.' });
		}
		if (!UUID_RE.test(swimId)) {
			return fail(400, { error: 'invalid', message: 'Please choose a swim.' });
		}

		// Verify the posted swim belongs to this token's week with ONE cheap
		// query — the week/swim are never trusted from the client. (A full
		// resolveShareLink here cost 1 + 3-per-swim queries on every click.)
		const check = await new EventService().checkShareLinkSwim(params.token, swimId);
		if (!check.ok) {
			return fail(404, {
				error: 'not_found',
				laneId,
				swimId,
				message: check.message
			});
		}

		// Req 12.1/12.2/12.3: detect a logged-in member and branch on it.
		const session = await getSession(cookies);
		const claims = new ClaimService();

		if (session) {
			// SESSION-FIRST path (Req 12.1/12.2). Claim with the member's VERIFIED
			// identity. A per-member (per-swim) duplicate is rejected as
			// `already_claimed` by `one_active_claim_per_swim_per_member` (Req 13.2).
			const result = await claims.fastClaim(swimId, laneId, {
				memberId: session.id,
				memberDisplay: session.displayName
			});

			if (result.ok) {
				// The spot is already bound to the authenticated member. Confirm it
				// immediately to flip it to `confirmed` — no countdown, no auth step.
				const confirmed = await claims.confirmClaim(result.claimId, {
					id: session.id,
					role: session.role,
					displayName: session.displayName,
					...(session.email !== undefined ? { email: session.email } : {})
				});

				if (confirmed.ok) {
					return { confirmed: true, laneId, swimId };
				}

				return fail(409, {
					error: confirmed.error === 'already_claimed' ? 'already_claimed' : confirmed.error,
					laneId,
					swimId,
					message:
						confirmed.error === 'already_claimed'
							? 'You already hold a spot in this swim'
							: 'We could not confirm your spot. Please try again.'
				});
			}

			return mapClaimFailure(result.error, laneId, swimId);
		}

		// NO-SESSION path (Req 12.3): provisional fast-claim. Identity captured at
		// claim time (Req 6.1); the real identity is bound by confirmClaim once the
		// user authenticates (/auth/callback), with the one-per-swim rule enforced
		// at confirm time.
		//
		// Idempotency backstop: if this browser already holds a still-valid pending
		// reservation for THIS swim+lane (carried in the pending_claim cookie),
		// return it instead of inserting another "Pending member" row — a
		// double-clicked or retried submit of the same form costs nothing.
		const pendingCookie = readPendingClaim(cookies.get(PENDING_CLAIM_COOKIE));
		if (pendingCookie) {
			const existing = await claims.activeReservation(pendingCookie.claimId);
			if (existing && existing.swimId === swimId && existing.laneId === laneId) {
				return {
					claimed: true,
					claimId: existing.claimId,
					laneId,
					swimId,
					expiresAt: existing.expiresAt.toISOString()
				};
			}
		}

		const identity = {
			memberId: randomUUID(),
			memberDisplay: 'Pending member'
		};

		const result = await claims.fastClaim(swimId, laneId, identity);

		if (result.ok) {
			// Carry the pending claim so /auth/callback can confirm it. Short-lived,
			// httpOnly, lax — just long enough to cover the grace window.
			cookies.set(
				PENDING_CLAIM_COOKIE,
				JSON.stringify({ claimId: result.claimId, expiresAt: result.expiresAt.toISOString() }),
				{
					path: '/',
					httpOnly: true,
					sameSite: 'lax',
					maxAge: Math.ceil(GRACE_PERIOD_MS / 1000)
				}
			);

			return {
				claimed: true,
				claimId: result.claimId,
				laneId,
				swimId,
				expiresAt: result.expiresAt.toISOString()
			};
		}

		return mapClaimFailure(result.error, laneId, swimId);
	},

	/**
	 * Member-facing: release (cancel) the signed-in member's OWN spot in a swim.
	 * Reads only `swimId` from the form — the claim is re-derived server-side from
	 * the verified session, so a user can only ever cancel their own spot. Returns
	 * without redirecting so `use:enhance` re-renders in place (scroll preserved).
	 */
	release: async ({ request, params, cookies }) => {
		const session = await getSession(cookies);
		if (!session) {
			return fail(401, { error: 'unauthenticated', message: 'Sign in to cancel your spot.' });
		}

		const form = await request.formData();
		const swimIdRaw = form.get('swimId');
		const swimId = typeof swimIdRaw === 'string' ? swimIdRaw.trim() : '';
		if (!UUID_RE.test(swimId)) {
			return fail(400, { error: 'invalid', message: 'Please choose a swim.' });
		}

		// Confirm the swim belongs to this share token before releasing — one
		// cheap query instead of resolving the whole week.
		const check = await new EventService().checkShareLinkSwim(params.token, swimId);
		if (!check.ok) {
			return fail(404, { error: 'not_found', swimId, message: check.message });
		}

		const result = await new ClaimService().releaseOwnClaim(swimId, session.id);
		if (!result.ok) {
			return fail(409, { error: result.error, swimId, message: result.message });
		}

		return { released: true, swimId };
	}
};

/**
 * Map an expected fastClaim failure to a `fail(...)` with the right status and
 * user-facing message (Req 6.2 / 4.7 / 5.2 / 13.2). Shared by both the
 * session-first and no-session paths so the two branches stay consistent.
 */
function mapClaimFailure(
	kind: 'not_open' | 'lane_full' | 'spot_taken' | 'already_claimed' | 'not_found',
	laneId: string,
	swimId: string
) {
	switch (kind) {
		case 'not_open':
			return fail(409, { error: kind, laneId, swimId, message: 'Sign-ups are not yet open' });
		case 'lane_full':
			return fail(409, { error: kind, laneId, swimId, message: 'This lane is full' });
		case 'spot_taken':
			return fail(409, {
				error: kind,
				laneId,
				swimId,
				message: 'That spot is no longer available'
			});
		case 'already_claimed':
			// Req 13.2: the member already holds an active claim in this swim.
			return fail(409, {
				error: kind,
				laneId,
				swimId,
				message: 'You already hold a spot in this swim'
			});
		case 'not_found':
			return fail(404, {
				error: kind,
				laneId,
				swimId,
				message: 'This sign-up link could not be found.'
			});
	}
}
