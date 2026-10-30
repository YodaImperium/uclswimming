// src/routes/admin/events/[id]/+page.server.ts
//
// Event management page (Task 13, Req 6.5). Thin adapter over
// EventService.getEventForAdmin: loads the event with every lane and spot, each
// occupied spot carrying the claimant's display identity. An unknown id throws
// a 404 (rendered by +error.svelte). Server-only (imports a server service).

import { error, fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../lib/server/auth';
import {
	EventService,
	type AdminLaneView,
	type FieldError
} from '../../../../lib/server/services/event-service';
import { ClaimService } from '../../../../lib/server/services/claim-service';
import type { Actions, PageServerLoad } from './$types';

interface AdminEventPageData {
	event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
	lanes: AdminLaneView[];
}

export const load: PageServerLoad = async ({
	params,
	locals,
	url
}): Promise<AdminEventPageData> => {
	// Req 14.5: this view reveals the claimant identity for each occupied spot —
	// authorize the administrator before loading it.
	requireAdmin(locals, url.pathname + url.search);
	const result = await new EventService().getEventForAdmin(params.id);

	if (!result.ok) {
		throw error(404, 'This sign-up event could not be found.');
	}

	return { event: result.event, lanes: result.lanes };
};

/**
 * Build a per-field error map from the service's FieldError[], mirroring the
 * sibling lanes action's `toFieldErrorMap` convention (first message per field
 * wins) so the view keys messages by field name.
 */
function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

export const actions: Actions = {
	// Admin Req 2 — release an active claim. Reads `claimId`, calls
	// ClaimService.removeClaim, translates the discriminated result.
	removeClaim: async ({ request, params, locals, url }) => {
		// Req 1.1–1.3 / 14.x: authorize before mutating (fail-closed, identical to
		// the lanes action — requireAdmin 303-redirects with no session, 403s a
		// non-admin).
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const claimId = String(form.get('claimId') ?? '');

		const result = await new ClaimService().removeClaim(params.id, claimId);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This claim could not be found.');
			}
			// not_active (Admin Req 2.5) — a conflict with the claim's current state.
			return fail(409, { error: result.error, message: result.message });
		}

		// Admin Req 2.1 — released; back to the event page.
		redirect(303, `/admin/events/${params.id}`);
	},

	// Admin Req 3 — manually add a confirmed claim to a lane. Reads `laneId` and
	// `displayName`, calls ClaimService.addManualClaim, translates the result.
	addManualClaim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const laneId = String(form.get('laneId') ?? '');
		const displayName = String(form.get('displayName') ?? '');

		const result = await new ClaimService().addManualClaim(params.id, laneId, displayName);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This lane could not be found.');
			}
			if (result.error === 'validation') {
				// Admin Req 3.4 — reject and re-render retaining the submitted name.
				return fail(400, {
					error: 'validation',
					fieldErrors: toFieldErrorMap(result.fieldErrors),
					displayName
				});
			}
			// lane_full / already_claimed / spot_taken (Admin Req 3.6, 3.7, 5.1).
			return fail(409, { error: result.error, message: result.message });
		}

		// Admin Req 3.1 — added; back to the event page.
		redirect(303, `/admin/events/${params.id}`);
	},

	// Admin Req 4 — move an active claim to a free spot in a target lane. Reads
	// `claimId` and `targetLaneId`, calls ClaimService.moveClaim.
	moveClaim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const claimId = String(form.get('claimId') ?? '');
		const targetLaneId = String(form.get('targetLaneId') ?? '');

		const result = await new ClaimService().moveClaim(params.id, claimId, targetLaneId);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This claim or lane could not be found.');
			}
			// lane_full / not_active / spot_taken (Admin Req 4.3, 4.5, 4.7).
			return fail(409, { error: result.error, message: result.message });
		}

		// Admin Req 4.1 — moved; back to the event page.
		redirect(303, `/admin/events/${params.id}`);
	},

	// Delete the entire event. The DB schema cascades, so this removes all the
	// event's lanes, spots, claims, and its share link. Authorize before
	// mutating (fail-closed, identical to the sibling actions).
	deleteEvent: async ({ params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);

		const result = await new EventService().deleteEvent(params.id);

		if (!result.ok) {
			throw error(404, 'This sign-up event could not be found.');
		}

		// The event no longer exists — return to the admin index.
		redirect(303, '/admin');
	}
};
