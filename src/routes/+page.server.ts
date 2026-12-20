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
	homePageViewForSession,
	type HomePageView
} from '../lib/server/services/home-page-service';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }): Promise<HomePageView> => {
	const view = await new HomePageService().getHomePage();
	// Privacy: the home-page LIST is a one-week blurred teaser for signed-out
	// visitors (share tokens stripped); the full list requires a session.
	// Direct week / sign-up links (/e/{token}) are NOT gated — anyone holding
	// the link can still view them. See homePageViewForSession.
	return homePageViewForSession(view, locals.session !== null);
};
