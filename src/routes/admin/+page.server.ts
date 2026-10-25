// src/routes/admin/+page.server.ts
//
// Admin index (Task 13). Thin adapter over EventService.listEvents — lists every
// signup event with links to its management page, plus entry points to create a
// new event and manage socials. Server-only (imports a server service).

import { EventService, type EventListItem } from '../../lib/server/services/event-service';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (): Promise<{ events: EventListItem[] }> => {
	const events = await new EventService().listEvents();
	return { events };
};
