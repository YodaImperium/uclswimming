// src/routes/admin/events/[id]/+page.server.ts
//
// Week management page (Task 4/5, Req 6.5). Thin adapter over
// EventService.getWeekForAdmin: loads the week with every swim, and for each
// swim every lane and spot (each occupied spot carrying the claimant's display
// identity). An unknown id throws a 404 (rendered by +error.svelte).
//
// Actions:
//   - updateRelease: change the week's release time (re-validated against swims).
//   - addSwim / removeSwim: manage the swims in this week (Req 1/2).
//   - deleteWeek: delete the whole week (cascades swims/lanes/spots/claims).
//   - removeClaim / addManualClaim / moveClaim: per-swim sign-up management;
//     each carries a hidden `swimId` identifying which swim it targets.
// Server-only (imports server services) and every action authorizes first.

import { error, fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../lib/server/auth';
import {
	EventService,
	type AdminSwimView,
	type FieldError,
	type SwimLocationInput,
	type SwimLocationView
} from '../../../../lib/server/services/event-service';
import { ClaimService } from '../../../../lib/server/services/claim-service';
import type { Actions, PageServerLoad } from './$types';

interface AdminWeekPageData {
	week: { id: string; releaseTime: Date };
	swims: AdminSwimView[];
	/** Full share URL for this week (created on first read), for the inline copy bar. */
	shareUrl: string;
	/** Every saved location, for the "use a saved location" picker in the forms. */
	locations: SwimLocationView[];
}

export const load: PageServerLoad = async ({
	params,
	locals,
	url
}): Promise<AdminWeekPageData> => {
	// Req 14.5: this view reveals the claimant identity for each occupied spot —
	// authorize the administrator before loading it.
	requireAdmin(locals, url.pathname + url.search);
	const eventService = new EventService();
	const result = await eventService.getWeekForAdmin(params.id);

	if (!result.ok) {
		throw error(404, 'This sign-up week could not be found.');
	}

	// getOrCreateShareLink WRITES a token on first use — authorized above (Req 14.4).
	const share = await eventService.getOrCreateShareLink(params.id);
	const shareUrl = share.ok ? `${url.origin}/e/${share.token}` : '';

	const locations = await eventService.listLocations();

	return { week: result.week, swims: result.swims, shareUrl, locations };
};

/**
 * Build a per-field error map from the service's FieldError[] (first message per
 * field wins) so the view keys messages by field name.
 */
function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

/**
 * Combine a `type="date"` (YYYY-MM-DD) and `type="time"` (HH:MM) value into a
 * UTC ISO string — the same `...Z` convention as EventService's combined swim
 * datetime. Returns null if either part is missing so validation fires.
 */
function combineReleaseDateTime(date: string, time: string): string | null {
	if (!date || !time) return null;
	const hhmmss = time.length === 5 ? `${time}:00` : time;
	return `${date}T${hhmmss}Z`;
}

/** The location fields as submitted, for retaining values after a failed submit. */
interface LocationFormValues {
	locationName: string;
	locationAddress: string;
	locationLat: string;
	locationLng: string;
}

/**
 * Read the optional location fields (locationName/locationAddress/locationLat/
 * locationLng) from a form. When ALL four are empty the location is null — for
 * addSwim that means "no location", for updateSwimLocation it means "clear".
 * Empty coordinate fields become NaN so the service's number validation
 * reports them instead of silently treating them as 0.
 */
function readLocationFields(form: FormData): {
	location: SwimLocationInput | null;
	values: LocationFormValues;
} {
	const locationName = String(form.get('locationName') ?? '').trim();
	const locationAddress = String(form.get('locationAddress') ?? '').trim();
	const locationLat = String(form.get('locationLat') ?? '').trim();
	const locationLng = String(form.get('locationLng') ?? '').trim();
	const values: LocationFormValues = { locationName, locationAddress, locationLat, locationLng };
	if (!locationName && !locationAddress && !locationLat && !locationLng) {
		return { location: null, values };
	}
	return {
		location: {
			name: locationName,
			address: locationAddress,
			lat: locationLat === '' ? NaN : Number(locationLat),
			lng: locationLng === '' ? NaN : Number(locationLng)
		},
		values
	};
}

export const actions: Actions = {
	// Req 1/2 — add a swim (a dated session) to this week; auto-seeds the default
	// lanes. Reads `swimDate` + `swimTime` plus the optional location fields,
	// calls EventService.addSwim, surfacing the date/release/location validation
	// errors while retaining the entered values.
	addSwim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimDate = String(form.get('swimDate') ?? '');
		const swimTime = String(form.get('swimTime') ?? '');
		const { location: swimLocation, values: locationValues } = readLocationFields(form);

		const result = await new EventService().addSwim(params.id, {
			swimDate,
			swimTime,
			location: swimLocation
		});

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This sign-up week could not be found.');
			}
			// validation — re-render retaining the submitted values.
			return fail(400, {
				action: 'addSwim',
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values: { swimDate, swimTime, ...locationValues }
			});
		}

		// No redirect: with `use:enhance` SvelteKit re-runs load in place, so the
		// admin keeps their scroll position and drag-and-drop context.
		return { ok: true, action: 'addSwim' as const };
	},

	// Change (or clear) one swim's location. Reads `swimId` + the four location
	// fields; an empty name clears the swim's location. Scoped to this week by
	// the service, so a swim id from another week is a 404.
	updateSwimLocation: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');
		const { location, values } = readLocationFields(form);

		const result = await new EventService().updateSwimLocation(params.id, swimId, { location });

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This swim could not be found.');
			}
			return fail(400, {
				action: 'updateSwimLocation',
				error: 'validation',
				swimId,
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values
			});
		}

		return { ok: true, action: 'updateSwimLocation' as const, swimId };
	},

	// Remove a swim from this week (cascades its lanes, spots, and claims).
	removeSwim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');

		const result = await new EventService().removeSwim(params.id, swimId);

		if (!result.ok) {
			throw error(404, 'This swim could not be found.');
		}

		return { ok: true, action: 'removeSwim' as const };
	},

	// Admin Req 2 — release an active claim. Reads `swimId` + `claimId`.
	removeClaim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');
		const claimId = String(form.get('claimId') ?? '');

		const result = await new ClaimService().removeClaim(swimId, claimId);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This claim could not be found.');
			}
			return fail(409, { error: result.error, message: result.message });
		}

		return { ok: true, action: 'removeClaim' as const };
	},

	// Admin Req 3 — manually add a confirmed claim to a lane. Reads `swimId`,
	// `laneId`, and `displayName`, plus an optional `memberId`: when the admin
	// picked a real (previously Entra-signed-in) member in the search picker, the
	// claim is bound to that member's account instead of a synthetic guest id.
	addManualClaim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');
		const laneId = String(form.get('laneId') ?? '');
		const displayName = String(form.get('displayName') ?? '');
		const memberId = String(form.get('memberId') ?? '').trim();

		const result = await new ClaimService().addManualClaim(swimId, laneId, displayName, new Date(), {
			...(memberId ? { memberId } : {})
		});

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This lane could not be found.');
			}
			if (result.error === 'validation') {
				return fail(400, {
					error: 'validation',
					fieldErrors: toFieldErrorMap(result.fieldErrors),
					displayName,
					message: result.fieldErrors[0]?.message
				});
			}
			return fail(409, { error: result.error, message: result.message });
		}

		return { ok: true, action: 'addManualClaim' as const };
	},

	// Admin Req 4 — move an active claim to a free spot in a target lane of the
	// SAME swim. Reads `swimId`, `claimId`, and `targetLaneId`.
	moveClaim: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');
		const claimId = String(form.get('claimId') ?? '');
		const targetLaneId = String(form.get('targetLaneId') ?? '');

		const result = await new ClaimService().moveClaim(swimId, claimId, targetLaneId);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This claim or lane could not be found.');
			}
			return fail(409, { error: result.error, message: result.message });
		}

		return { ok: true, action: 'moveClaim' as const };
	},

	// Change the week's release time (when sign-ups open). Reads `releaseDate` +
	// `releaseTime`, re-validates against the week's existing swims (release must
	// stay on or before every swim), and re-renders in place on success.
	updateRelease: async ({ request, params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const releaseDate = String(form.get('releaseDate') ?? '');
		const releaseTimeOfDay = String(form.get('releaseTime') ?? '');
		const releaseTime = combineReleaseDateTime(releaseDate, releaseTimeOfDay);

		const result = await new EventService().updateWeekReleaseTime(params.id, { releaseTime });

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This sign-up week could not be found.');
			}
			return fail(400, {
				action: 'updateRelease',
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values: { releaseDate, releaseTime: releaseTimeOfDay }
			});
		}

		return { ok: true, action: 'updateRelease' as const };
	},

	// Delete the entire week. The DB schema cascades, so this removes all the
	// week's swims, lanes, spots, claims, and its share link.
	deleteWeek: async ({ params, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);

		const result = await new EventService().deleteWeek(params.id);

		if (!result.ok) {
			throw error(404, 'This sign-up week could not be found.');
		}

		redirect(303, '/admin');
	},

	// Replace one swim's lane configuration from the edit-lanes dialog on this
	// page (same validation/retention shape as the standalone lanes page, but
	// returns in place via use:enhance instead of redirecting).
	replaceLanes: async ({ request, locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const swimId = String(form.get('swimId') ?? '');
		const rawRows = form.get('rows');

		let parsed: unknown;
		try {
			parsed = typeof rawRows === 'string' ? JSON.parse(rawRows) : [];
		} catch {
			parsed = [];
		}
		const rows = (Array.isArray(parsed) ? parsed : []).map((r) => ({
			name: typeof (r as { name?: unknown })?.name === 'string' ? (r as { name: string }).name : '',
			spotCount:
				typeof (r as { spotCount?: unknown })?.spotCount === 'string'
					? (r as { spotCount: string }).spotCount
					: String((r as { spotCount?: unknown })?.spotCount ?? '')
		}));

		const lanes = rows.map((r) => ({
			name: r.name,
			spotCount: r.spotCount.trim() === '' ? NaN : Number(r.spotCount)
		}));

		const result = await new EventService().replaceLaneConfiguration(swimId, lanes);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This swim could not be found.');
			}
			return fail(400, {
				error: 'validation',
				action: 'replaceLanes' as const,
				swimId,
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				rows
			});
		}

		return { ok: true, action: 'replaceLanes' as const, swimId };
	}
};
