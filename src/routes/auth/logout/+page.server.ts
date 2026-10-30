// src/routes/auth/logout/+page.server.ts
//
// Sign-out route (Task 22, Requirement 12.5). A POST-only form action ends the
// application session by calling `clearSession(cookies)` to delete the signed
// session cookie; subsequent requests have no session (`getSession` returns
// `null`) and are treated as unauthenticated.
//
// Why a POST action (not a GET link): a GET endpoint could be triggered by
// prefetching or a cross-site <img>/link, logging members out without intent
// (a CSRF / prefetch footgun). SvelteKit form actions are POST and carry its
// built-in origin/CSRF protection, so the sign-out affordance is a small POST
// form (see the root layout), never a bare link.
//
// Sign-out goes through the auth boundary (`clearSession`) rather than touching
// the cookie directly (Req 12.1). Clearing the local session cookie is
// sufficient to end THIS application's session (the stateless signed cookie is
// gone, so no request can present it anymore).
//
// OPTIONAL Entra end-session: when the active provider is Entra, a "full"
// sign-out could additionally redirect the browser to the Entra end-session
// endpoint to sign the user out of Entra itself, e.g.
//   https://login.microsoftonline.com/<tenant>/oauth2/v2.0/logout
//     ?post_logout_redirect_uri=<app home>
// (the `end_session_endpoint` from the tenant discovery document). Provider
// selection and tenant config live in the auth module (`getAuthProvider()`), and
// the design marks this as optional, so we keep the clean, provider-agnostic
// behaviour here: clear the local session and redirect home. Add the Entra
// redirect behind the provider boundary if a full IdP sign-out is ever required.

import { redirect } from '@sveltejs/kit';
import { clearSession } from '../../../lib/server/auth';
import type { Actions } from './$types';

export const actions: Actions = {
	/**
	 * End the session (Req 12.5): delete the session cookie, then redirect home.
	 * After this, `getSession` returns `null` on the next request.
	 */
	default: async ({ cookies }) => {
		clearSession(cookies);
		throw redirect(303, '/');
	}
};
