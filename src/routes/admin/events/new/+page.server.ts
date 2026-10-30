// src/routes/admin/events/new/+page.server.ts
//
// Create a signup event (Task 13, Req 1.1–1.4). Thin adapter over
// EventService.createEvent: read the form, build the releaseTime from the
// release date + time inputs using the same UTC convention the service uses to
// combine swim date + time (so the release-before-swim comparison lines up),
// then translate the discriminated result. On validation error re-render with
// per-field messages (Req 1.2/1.3/1.4); on success redirect to the event's
// management page.

import { fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../lib/server/auth';
import {
	EventService,
	type FieldError
} from '../../../../lib/server/services/event-service';
import type { Actions } from './$types';

/** Collapse the service's FieldError[] into a per-field lookup for the form. */
function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		// Keep the first message per field.
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

/**
 * Combine a `type="date"` (YYYY-MM-DD) and `type="time"` (HH:MM) value into a
 * UTC ISO string. Mirrors EventService.combinedSwimDatetime's `...Z` convention
 * so the release-vs-swim comparison is consistent. Returns null if either part
 * is missing so the service's "required" validation fires with a field error.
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
		const swimDate = String(form.get('swimDate') ?? '');
		const swimTime = String(form.get('swimTime') ?? '');
		const releaseDate = String(form.get('releaseDate') ?? '');
		const releaseTimeOfDay = String(form.get('releaseTime') ?? '');

		const releaseTime = combineReleaseDateTime(releaseDate, releaseTimeOfDay);

		const result = await new EventService().createEvent({
			swimDate,
			swimTime,
			releaseTime
		});

		if (!result.ok) {
			return fail(400, {
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values: { swimDate, swimTime, releaseDate, releaseTime: releaseTimeOfDay }
			});
		}

		// Req 1.1/1.5: created — go to the new event's management page.
		redirect(303, `/admin/events/${result.eventId}`);
	}
};
