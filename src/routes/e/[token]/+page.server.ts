// src/routes/e/[token]/+page.server.ts
//
// Share-link claim interface (Task 11 + Task 20, Requirements 3.3, 3.4, 4.1–4.3,
// 4.5, 4.7, 5.2, 6.2, 12.1, 12.2, 12.3, 13.2). This is a thin adapter over
// EventService + ClaimService + the auth module's session helper per the
// design's "Services are the only DB-touching layer" rule — it holds no business
// logic beyond mapping discriminated service results onto the shape the page
// needs. It runs server-side only (it imports server services), hence
// `+page.server.ts`.
//
// `load`  — resolves the share token to an event + per-lane availability (Req
//           3.3). An unknown token throws a SvelteKit 404 so the route renders a
//           not-found page (Req 3.4; see +error.svelte). It also detects a
//           logged-in member via `getSession(cookies)` and hands the page a
//           `signedIn` indicator (Req 12.1) — only the display name, so the id
//           and email never leave the server.
//
// actions.claim — branches on the session (Task 20, Req 12.1–12.3):
//   - SESSION-FIRST (valid session): claim with the REAL member identity
//     (session.id / session.displayName) and immediately confirm it, so the
//     authenticated member is done in one action — no countdown, no
//     `pending_claim` cookie. A per-member duplicate surfaces as `already_claimed`
//     (Req 13.2). Returns `{ confirmed: true, laneId }`.
//   - NO SESSION: the existing PROVISIONAL fast-claim path, unchanged — reserve
//     under a generated id, drop the short-lived `pending_claim` cookie carrying
//     { claimId, expiresAt } so Task 12's /auth/callback can confirm it, and
//     return the claim id + expiry so the page shows the countdown + authenticate
//     prompt (Req 4.2/4.3, 12.3). Identity (and the one-per-event rule) is bound
//     at confirm time (Task 18.2).
//   Expected failures map to `fail(...)` with a user-facing message
//   (Req 6.2 / 4.7 / 5.2 / 13.2).

import { error, fail } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { EventService } from '../../../lib/server/services/event-service';
import {
	ClaimService,
	GRACE_PERIOD_MS
} from '../../../lib/server/services/claim-service';
import { getSession } from '../../../lib/server/auth';
import { PENDING_CLAIM_COOKIE } from './pending-claim';
import type { Actions, PageServerLoad } from './$types';

/** Serializable shape of the resolved share-link view handed to the page. */
interface ClaimPageData {
	token: string;
	event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
	lanes: {
		laneId: string;
		name: string;
		spotCount: number;
		available: number;
		occupants: { display: string; adminAdded: boolean }[];
	}[];
	/**
	 * Req 12.1: when a valid session is present, the page shows the member as
	 * already signed in and offers to claim directly. Only the display name is
	 * exposed — the session id/email never leave the server.
	 */
	signedIn: { displayName: string } | null;
}

export const load: PageServerLoad = async ({ params, cookies }): Promise<ClaimPageData> => {
	const eventService = new EventService();
	const result = await eventService.resolveShareLink(params.token);

	if (!result.ok) {
		// Req 3.4: unknown token -> not-found page (rendered by +error.svelte).
		throw error(404, 'This sign-up link could not be found.');
	}

	// Fetch the public attendee list per lane so the page can show who has
	// already signed up.
	const lanes = await eventService.laneOccupants(result.event.id);

	// Req 12.1: detect a logged-in member through the auth module (never by
	// reading the cookie directly). Expose only the display name to the page.
	const session = await getSession(cookies);

	return {
		token: params.token,
		event: result.event,
		lanes,
		signedIn: session ? { displayName: session.displayName } : null
	};
};

export const actions: Actions = {
	/**
	 * Fast-claim a spot in the chosen lane (Req 4.1–4.3). Thin adapter: validate
	 * the form input, call ClaimService.fastClaim, and translate the discriminated
	 * result into either a success payload (with the countdown data) or a
	 * `fail(...)` carrying the right user-facing message.
	 */
	claim: async ({ request, params, cookies }) => {
		const form = await request.formData();
		const laneId = form.get('laneId');

		if (typeof laneId !== 'string' || laneId.trim().length === 0) {
			return fail(400, { error: 'invalid', message: 'Please choose a lane.' });
		}

		// resolveShareLink gave us the token; we need the event id to claim. Resolve
		// it again (cheap) so the action stays self-contained and the event id is
		// never trusted from the client.
		const resolved = await new EventService().resolveShareLink(params.token);
		if (!resolved.ok) {
			return fail(404, {
				error: 'not_found',
				message: 'This sign-up link could not be found.'
			});
		}

		// Req 12.1/12.2/12.3: detect a logged-in member and branch on it.
		const session = await getSession(cookies);
		const claims = new ClaimService();

		if (session) {
			// SESSION-FIRST path (Req 12.1/12.2). Claim with the member's VERIFIED
			// identity — no provisional id, no `pending_claim` cookie. The claim-time
			// insert carries the real member_id, so a per-member duplicate is rejected
			// as `already_claimed` by `one_active_claim_per_member_per_event` (Req 13.2)
			// before we ever confirm.
			const result = await claims.fastClaim(resolved.event.id, laneId, {
				memberId: session.id,
				memberDisplay: session.displayName
			});

			if (result.ok) {
				// The spot is already bound to the authenticated member. fastClaim
				// always creates a `reserved` row with a 3-minute expiry, so confirm it
				// immediately to flip it to `confirmed` — the session user is done,
				// with no countdown and no authenticate step (Req 12.2).
				const confirmed = await claims.confirmClaim(result.claimId, {
					id: session.id,
					role: session.role,
					displayName: session.displayName,
					...(session.email !== undefined ? { email: session.email } : {})
				});

				if (confirmed.ok) {
					return { confirmed: true, laneId };
				}

				// A confirm-time per-member collision is still `already_claimed`
				// (Req 13.4); anything else (expired/not_found) is unexpected for a
				// just-created reservation but surface it rather than silently 200.
				return fail(409, {
					error: confirmed.error === 'already_claimed' ? 'already_claimed' : confirmed.error,
					laneId,
					message:
						confirmed.error === 'already_claimed'
							? 'You already hold a spot in this swim'
							: 'We could not confirm your spot. Please try again.'
				});
			}

			return mapClaimFailure(result.error, laneId);
		}

		// NO-SESSION path (Req 12.3): the existing provisional fast-claim flow,
		// unchanged. Provisional identity captured at claim time (Req 6.1); the real
		// member identity is bound by confirmClaim once the user authenticates
		// (Task 12 /auth/callback), with the one-per-event rule enforced at confirm
		// time (Task 18.2).
		const identity = {
			memberId: randomUUID(),
			memberDisplay: 'Pending member'
		};

		const result = await claims.fastClaim(resolved.event.id, laneId, identity);

		if (result.ok) {
			// Carry the pending claim so Task 12's /auth/callback can confirm it.
			// Short-lived, httpOnly, lax — just long enough to cover the grace window.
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
				expiresAt: result.expiresAt.toISOString()
			};
		}

		return mapClaimFailure(result.error, laneId);
	}
};

/**
 * Map an expected fastClaim failure to a `fail(...)` with the right status and
 * user-facing message (Req 6.2 / 4.7 / 5.2 / 13.2). Shared by both the
 * session-first and no-session paths so the two branches stay consistent.
 */
function mapClaimFailure(
	kind: 'not_open' | 'lane_full' | 'spot_taken' | 'already_claimed' | 'not_found',
	laneId: string
) {
	switch (kind) {
		case 'not_open':
			return fail(409, { error: kind, laneId, message: 'Sign-ups are not yet open' });
		case 'lane_full':
			return fail(409, { error: kind, laneId, message: 'This lane is full' });
		case 'spot_taken':
			return fail(409, { error: kind, laneId, message: 'That spot is no longer available' });
		case 'already_claimed':
			// Req 13.2: the member already holds an active claim in this swim.
			return fail(409, {
				error: kind,
				laneId,
				message: 'You already hold a spot in this swim'
			});
		case 'not_found':
			return fail(404, {
				error: kind,
				laneId,
				message: 'This sign-up link could not be found.'
			});
	}
}
