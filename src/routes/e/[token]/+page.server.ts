// src/routes/e/[token]/+page.server.ts
//
// Share-link claim interface (Task 11, Requirements 3.3, 3.4, 4.1–4.3, 4.5,
// 4.7, 5.2, 6.2). This is a thin adapter over EventService + ClaimService per
// the design's "Services are the only DB-touching layer" rule — it holds no
// business logic beyond mapping discriminated service results onto the shape the
// page needs. It runs server-side only (it imports server services), hence
// `+page.server.ts`.
//
// `load`  — resolves the share token to an event + per-lane availability (Req
//           3.3). An unknown token throws a SvelteKit 404 so the route renders a
//           not-found page (Req 3.4; see +error.svelte).
//
// actions.claim — reads the chosen laneId, derives a PROVISIONAL identity (the
//           real member identity is bound later at confirm time by Task 12's
//           /auth/callback), and calls ClaimService.fastClaim. On success it
//           drops a short-lived `pending_claim` cookie carrying { claimId,
//           expiresAt } so the auth callback can consume it, and returns the
//           claim id + expiry so the page shows the countdown + authenticate
//           prompt (Req 4.2/4.3). Expected failures map to `fail(...)` with a
//           user-facing message (Req 6.2 / 4.7 / 5.2).

import { error, fail } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { EventService } from '../../../lib/server/services/event-service';
import {
	ClaimService,
	GRACE_PERIOD_MS
} from '../../../lib/server/services/claim-service';
import { PENDING_CLAIM_COOKIE } from './pending-claim';
import type { Actions, PageServerLoad } from './$types';

/** Serializable shape of the resolved share-link view handed to the page. */
interface ClaimPageData {
	token: string;
	event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
	lanes: { laneId: string; name: string; spotCount: number; available: number }[];
}

export const load: PageServerLoad = async ({ params }): Promise<ClaimPageData> => {
	const result = await new EventService().resolveShareLink(params.token);

	if (!result.ok) {
		// Req 3.4: unknown token -> not-found page (rendered by +error.svelte).
		throw error(404, 'This sign-up link could not be found.');
	}

	return {
		token: params.token,
		event: result.event,
		lanes: result.lanes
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

		// Provisional identity captured at claim time (Req 6.1). The real member
		// identity is bound by confirmClaim once the user authenticates (Task 12),
		// so until then we use a generated id and a placeholder display name.
		const identity = {
			memberId: randomUUID(),
			memberDisplay: 'Pending member'
		};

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

		const result = await new ClaimService().fastClaim(resolved.event.id, laneId, identity);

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

		// Map each expected failure to a status + message (Req 6.2 / 4.7 / 5.2).
		switch (result.error) {
			case 'not_open':
				return fail(409, {
					error: result.error,
					laneId,
					message: 'Sign-ups are not yet open'
				});
			case 'lane_full':
				return fail(409, {
					error: result.error,
					laneId,
					message: 'This lane is full'
				});
			case 'spot_taken':
				return fail(409, {
					error: result.error,
					laneId,
					message: 'That spot is no longer available'
				});
			case 'not_found':
				return fail(404, {
					error: result.error,
					laneId,
					message: 'This sign-up link could not be found.'
				});
		}
	}
};
