// src/routes/+page.server.ts
//
// Public Home_Page load (Task 10, Requirement 7). This is a thin adapter over
// HomePageService per the design's "Services are the only DB-touching layer"
// rule — it holds NO business logic. It runs server-side only (it imports a
// server service), hence `+page.server.ts` rather than `+page.ts`.
//
// `releaseTime` is a Date; SvelteKit serializes it across the load boundary via
// devalue, so it arrives in the component as a real Date. The return type is
// derived from HomePageView so PageData stays in sync with the service.

import {
	HomePageService,
	type HomePageView
} from '../lib/server/services/home-page-service';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async (): Promise<HomePageView> => {
	return new HomePageService().getHomePage();
};
