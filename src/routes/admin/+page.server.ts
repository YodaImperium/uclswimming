// src/routes/admin/+page.server.ts
//
// Admin index (Task 5). Thin adapter over EventService.listWeeks — lists every
// sign-up WEEK with its release time, swim count, and date range, linking to its
// management page, plus entry points to create a new week and manage socials.
// Server-only (imports a server service).

import { requireAdmin } from '../../lib/server/auth';
import { EventService, type WeekListItem } from '../../lib/server/services/event-service';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({
	locals,
	url
}): Promise<{ weeks: WeekListItem[] }> => {
	// Req 14: authorize the administrator before revealing any admin data.
	requireAdmin(locals, url.pathname + url.search);
	const weeks = await new EventService().listWeeks();
	return { weeks };
};
