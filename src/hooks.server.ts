// src/hooks.server.ts
//
// The server `handle` hook (Task 26, Requirement 14) — the first of two stacked,
// fail-closed mechanisms that enforce administrator authorization on the SERVER
// for every admin operation (the second is `requireAdmin`, called inside each
// admin load/action as defense in depth).
//
// This hook runs for EVERY request and does two things:
//   1. Resolves the session once via `getSession(cookies)` and stashes it on
//      `event.locals.session`, so every downstream `load`/action reads the
//      session from `locals` instead of re-reading the cookie.
//   2. Gates any request under `/admin` (the index and all nested routes) by
//      the authenticated Session's role. Because the gate is keyed on the path
//      prefix, every current AND future `/admin` route is protected by default —
//      not merely by hiding UI (Req 14.1/14.4). Non-admin paths (home, `/e/...`,
//      `/auth/...` including sign-in and sign-out, `/api/sweep`) are untouched.
//
// Policy (fail-closed, Req 14.2/14.3):
//   - no valid session         -> redirect(303) to /auth/login?returnTo=<attempted>
//   - session role != admin     -> error(403) Forbidden
//   - administrator             -> resolve the request normally

import { error, redirect } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import {
	getSession,
	adminGateDecision,
	loginRedirectLocation
} from './lib/server/auth';
import { activeTheme } from './lib/theme/season.js';

export const handle: Handle = async ({ event, resolve }) => {
	// Resolve the session once per request for every downstream load/action.
	event.locals.session = await getSession(event.cookies);

	// Fail-closed admin gate. The pure decision keeps the matcher + policy
	// testable in isolation (see require-admin.test.ts).
	const decision = adminGateDecision(event.url.pathname, event.locals.session);
	if (decision === 'redirect') {
		// No valid session — send the user to authenticate, remembering where
		// they were headed (pathname + query) so they return after sign-in.
		redirect(303, loginRedirectLocation(event.url.pathname + event.url.search));
	}
	if (decision === 'forbidden') {
		// Valid session but not an administrator — 403 Forbidden.
		error(403, 'You do not have permission to access this page.');
	}

	// Apply the active seasonal theme to the server-rendered <html> tag, so the
	// FIRST paint already uses the theme's tokens — otherwise the default theme
	// flashes until the client-side effect in +layout.svelte runs after hydration.
	// Reads the same flag (src/lib/theme/season.ts) — no duplicated value here.
	return resolve(event, {
		transformPageChunk: ({ html }) =>
			activeTheme
				? html.replace('<html lang="en">', `<html lang="en" data-theme="${activeTheme}">`)
				: html
	});
};
