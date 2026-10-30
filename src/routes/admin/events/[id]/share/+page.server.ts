// src/routes/admin/events/[id]/share/+page.server.ts
//
// Share link (Task 13, Req 3.1/3.2/3.5). Thin adapter over
// EventService.getOrCreateShareLink. `load` returns the existing token or
// generates one, then builds the full share URL from the request origin
// (`url.origin`) so it is correct per environment. A missing event surfaces the
// not-found message (Req 3.5) in the page rather than a hard error, so the admin
// sees a clear explanation.

import { requireAdmin } from '../../../../../lib/server/auth';
import { EventService } from '../../../../../lib/server/services/event-service';
import type { PageServerLoad } from './$types';

type SharePageData =
	| { ok: true; eventId: string; token: string; shareUrl: string }
	| { ok: false; message: string };

export const load: PageServerLoad = async ({ params, url, locals }): Promise<SharePageData> => {
	// Req 14.4: getOrCreateShareLink WRITES a token — authorize before this load
	// performs that write.
	requireAdmin(locals, url.pathname + url.search);
	const result = await new EventService().getOrCreateShareLink(params.id);

	if (!result.ok) {
		// Req 3.5: event not found -> show the not-found message on the page.
		return { ok: false, message: result.message };
	}

	// Build the shareable URL from the request origin so it is environment-correct.
	const shareUrl = `${url.origin}/e/${result.token}`;
	return { ok: true, eventId: params.id, token: result.token, shareUrl };
};
