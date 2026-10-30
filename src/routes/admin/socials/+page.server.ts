// src/routes/admin/socials/+page.server.ts
//
// Manage social events (Task 13, Req 8.1/8.2/8.5/8.6). Thin adapter over
// SocialEventService: `load` lists all socials (so past ones can be deleted);
// the `create` action validates + persists (field errors on invalid input,
// Req 8.1/8.2); the `delete` action removes one (not-found handled, Req 8.6).
// Server-only (imports a server service).

import { fail } from '@sveltejs/kit';
import { requireAdmin } from '../../../lib/server/auth';
import type { FieldError } from '../../../lib/server/services/event-service';
import {
	SocialEventService,
	type UpcomingSocialEvent
} from '../../../lib/server/services/social-event-service';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	locals,
	url
}): Promise<{ socials: UpcomingSocialEvent[] }> => {
	requireAdmin(locals, url.pathname + url.search);
	const socials = await new SocialEventService().listAll();
	return { socials };
};

function toFieldErrorMap(fieldErrors: FieldError[]): Record<string, string> {
	const map: Record<string, string> = {};
	for (const fe of fieldErrors) {
		if (!(fe.field in map)) map[fe.field] = fe.message;
	}
	return map;
}

export const actions: Actions = {
	/** Req 8.1/8.2/8.3 — create a social event; re-render with field errors on invalid input. */
	create: async ({ request, locals, url }) => {
		// Req 14.4: authorize before creating a social event.
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const title = String(form.get('title') ?? '');
		const date = String(form.get('date') ?? '');
		const description = String(form.get('description') ?? '');

		const result = await new SocialEventService().createSocialEvent({ title, date, description });

		if (!result.ok) {
			return fail(400, {
				action: 'create',
				error: 'validation',
				fieldErrors: toFieldErrorMap(result.fieldErrors),
				values: { title, date, description }
			});
		}

		// Success — `load` re-runs after the action, so the new social appears.
		return { action: 'create', created: true };
	},

	/** Req 8.5/8.6 — delete a social event; report not-found cleanly. */
	delete: async ({ request, locals, url }) => {
		// Req 14.4: authorize before deleting a social event.
		requireAdmin(locals, url.pathname + url.search);
		const form = await request.formData();
		const id = String(form.get('id') ?? '');

		const result = await new SocialEventService().deleteSocialEvent(id);

		if (!result.ok) {
			return fail(404, { action: 'delete', error: 'not_found', message: result.message });
		}

		return { action: 'delete', deleted: true };
	}
};
