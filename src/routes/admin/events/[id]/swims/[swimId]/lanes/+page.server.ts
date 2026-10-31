// src/routes/admin/events/[id]/swims/[swimId]/lanes/+page.server.ts
//
// Edit the lane configuration for ONE SWIM (Task 4, Req 2.1–2.8). Thin adapter
// over EventService: `load` reads the swim's current lanes (via the week admin
// view, filtered to this swim) to prefill the form; the default action parses
// the submitted rows (serialized as JSON in a hidden field) and calls
// replaceLaneConfiguration(swimId). On validation error it re-renders retaining
// the submitted rows and field errors (Req 2.4–2.7); on success it redirects
// back to the week page (Req 2.8). An unknown week/swim throws a 404.

import { error, fail, redirect } from '@sveltejs/kit';
import { requireAdmin } from '../../../../../../../lib/server/auth';
import {
	EventService,
	type FieldError,
	type LaneInput
} from '../../../../../../../lib/server/services/event-service';
import type { Actions, PageServerLoad } from './$types';

/** A lane row as edited in the UI (spotCount kept as a string for the input). */
interface LaneRow {
	name: string;
	spotCount: string;
}

interface LanesPageData {
	eventId: string;
	swimId: string;
	swimDate: string;
	swimTime: string;
	lanes: LaneRow[];
}

export const load: PageServerLoad = async ({
	params,
	locals,
	url
}): Promise<LanesPageData> => {
	requireAdmin(locals, url.pathname + url.search);
	const result = await new EventService().getWeekForAdmin(params.id);
	if (!result.ok) {
		throw error(404, 'This sign-up week could not be found.');
	}

	const swim = result.swims.find((s) => s.swimId === params.swimId);
	if (!swim) {
		throw error(404, 'This swim could not be found.');
	}

	return {
		eventId: result.week.id,
		swimId: swim.swimId,
		swimDate: swim.swimDate,
		swimTime: swim.swimTime,
		lanes: swim.lanes.map((l) => ({ name: l.name, spotCount: String(l.spotCount) }))
	};
};

/** Build a per-field error map keyed by the submitted row index + field. */
function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

/** Parse the hidden `rows` JSON into LaneRow[]; tolerant of malformed input. */
function parseRows(raw: unknown): LaneRow[] {
	if (typeof raw !== 'string') return [];
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.map((r) => ({
		name: typeof (r as LaneRow)?.name === 'string' ? (r as LaneRow).name : '',
		spotCount:
			typeof (r as LaneRow)?.spotCount === 'string'
				? (r as LaneRow).spotCount
				: String((r as { spotCount?: unknown })?.spotCount ?? '')
	}));
}

export const actions: Actions = {
	default: async ({ request, params, locals, url }) => {
		// Req 14.4: authorize before changing the lane configuration.
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const rows = parseRows(form.get('rows'));

		// Map the UI rows to the service's LaneInput. Non-numeric spot counts
		// become NaN so the service's integer/range check reports the field error.
		const lanes: LaneInput[] = rows.map((r) => ({
			name: r.name,
			spotCount: r.spotCount.trim() === '' ? NaN : Number(r.spotCount)
		}));

		const result = await new EventService().replaceLaneConfiguration(params.swimId, lanes);

		if (!result.ok) {
			if (result.error === 'not_found') {
				throw error(404, 'This swim could not be found.');
			}
			// Req 2.4–2.7: reject and re-render retaining the user's input + errors.
			return fail(400, {
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				rows
			});
		}

		// Req 2.8: saved — back to the week page.
		redirect(303, `/admin/events/${params.id}`);
	}
};
