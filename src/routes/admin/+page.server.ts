// src/routes/admin/+page.server.ts
//
// Admin index (Task 13). Thin adapter over EventService.listEvents — lists every
// signup event with links to its management page, plus entry points to create a
// new event and manage socials. Server-only (imports a server service).

import { requireAdmin } from '../../lib/server/auth';
import { EventService, type EventListItem } from '../../lib/server/services/event-service';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	locals,
	url
}): Promise<{ events: EventListItem[] }> => {
	// Req 14: authorize the administrator before revealing any admin data.
	requireAdmin(locals, url.pathname + url.search);
	const events = await new EventService().listEvents();
	return { events };
};
