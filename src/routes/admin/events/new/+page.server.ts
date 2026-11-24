// src/routes/admin/events/new/+page.server.ts
//
// Create a WEEK (Req 1). Thin adapter over EventService.createWeek: read the
// release date + time from the form, combine them into a UTC ISO string, create
// the week, then redirect to the week's management page where the admin adds
// swims. On validation error re-render with per-field messages.

import { fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../lib/server/auth';
import { EventService, type FieldError } from '../../../../lib/server/services/event-service';
import {
	WEEK_DEFAULTS,
	nextWeekPlan,
	parseWeekDefaults,
	type WeekPlan
} from '../../../../lib/server/config/week-defaults';
import type { Actions, PageServerLoad } from './$types';

/**
 * Preview of what "create next week (defaults)" would build right now, so the
 * admin sees the concrete release date/time and swims before clicking. A broken
 * defaults file surfaces as `defaultsError` instead of breaking the page.
 */
export const load: PageServerLoad = async ({ locals, url }) => {
	requireAdmin(locals, url.pathname + url.search);
	const parsed = parseWeekDefaults(WEEK_DEFAULTS);
	if (!parsed.ok) {
		return { defaultsError: parsed.message, plan: null };
	}
	const plan: WeekPlan = nextWeekPlan(parsed.config, new Date());
	return { defaultsError: null, plan };
};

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
	// Named (not `default`): SvelteKit forbids a `default` action once any named
	// action exists, and this page also has `createDefault`.
	createManual: async ({ request, locals, url }) => {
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
	},

	/**
	 * One-click "next week": compute the plan from the configurable defaults file
	 * (src/lib/server/config/week-defaults.ts) and create the week WITH its
	 * default swims in one transaction, then go to its management page.
	 */
	createDefault: async ({ locals, url }) => {
		requireAdmin(locals, url.pathname + url.search);

		const parsed = parseWeekDefaults(WEEK_DEFAULTS);
		if (!parsed.ok) {
			return fail(400, { error: 'defaults_invalid', message: parsed.message });
		}

		const now = new Date();
		const plan = nextWeekPlan(parsed.config, now);
		const result = await new EventService().createWeekWithSwims(
			{ releaseTime: plan.releaseTime, swims: plan.swims },
			now
		);

		if (!result.ok) {
			return fail(400, {
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				message: 'The default week could not be created — check week-defaults.ts.'
			});
		}

		redirect(303, `/admin/events/${result.weekId}`);
	}
};
