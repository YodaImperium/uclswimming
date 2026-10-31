// src/routes/admin/events/new/+page.server.ts
//
// Create a WEEK (Req 1). Thin adapter over EventService.createWeek: read the
// release date + time from the form, combine them into a UTC ISO string, create
// the week, then redirect to the week's management page where the admin adds
// swims. On validation error re-render with per-field messages.

import { fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../lib/server/auth';
import { EventService, type FieldError } from '../../../../lib/server/services/event-service';
import type { Actions } from './$types';

/** Collapse the service's FieldError[] into a per-field lookup for the form. */
function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

/**
 * Combine a `type="date"` (YYYY-MM-DD) and `type="time"` (HH:MM) value into a
 * UTC ISO string. Mirrors EventService.combinedSwimDatetime's `...Z` convention
 * so release-vs-swim comparisons line up when swims are added. Returns null if
 * either part is missing so the service's "required" validation fires.
 */
function combineReleaseDateTime(date: string, time: string): string | null {
	if (!date || !time) return null;
	const hhmmss = time.length === 5 ? `${time}:00` : time;
	return `${date}T${hhmmss}Z`;
}

export const actions: Actions = {
	default: async ({ request, locals, url }) => {
		// Req 14.4: authorize before performing the create operation.
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const releaseDate = String(form.get('releaseDate') ?? '');
		const releaseTimeOfDay = String(form.get('releaseTime') ?? '');

		const releaseTime = combineReleaseDateTime(releaseDate, releaseTimeOfDay);

		const result = await new EventService().createWeek({ releaseTime });

		if (!result.ok) {
			return fail(400, {
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values: { releaseDate, releaseTime: releaseTimeOfDay }
			});
		}

		// Req 1.1/1.5: created — go to the new week's management page to add swims.
		redirect(303, `/admin/events/${result.weekId}`);
	}
};
