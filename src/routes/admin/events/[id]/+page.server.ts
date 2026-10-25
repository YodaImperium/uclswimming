// src/routes/admin/events/[id]/+page.server.ts
//
// Event management page (Task 13, Req 6.5). Thin adapter over
// EventService.getEventForAdmin: loads the event with every lane and spot, each
// occupied spot carrying the claimant's display identity. An unknown id throws
// a 404 (rendered by +error.svelte). Server-only (imports a server service).

import { error } from '@sveltejs/kit';
import {
	EventService,
	type AdminLaneView
} from '../../../../lib/server/services/event-service';
import type { PageServerLoad } from './$types';

interface AdminEventPageData {
	event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
	lanes: AdminLaneView[];
}

export const load: PageServerLoad = async ({ params }): Promise<AdminEventPageData> => {
	const result = await new EventService().getEventForAdmin(params.id);

	if (!result.ok) {
		throw error(404, 'This sign-up event could not be found.');
	}

	return { event: result.event, lanes: result.lanes };
};
