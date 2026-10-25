// src/lib/server/auth/require-admin.ts
//
// Administrator authorization (Task 26, Requirement 14) — the server-side gate
// that every admin operation runs through, independent of what the UI shows
// (Req 14.1/14.4). Two stacked, fail-closed mechanisms share this logic:
//   1. the global `handle` hook in `src/hooks.server.ts`, which gates every
//      request under `/admin` before any route code runs; and
//   2. `requireAdmin(locals, pathname?)`, called at the TOP of every admin
//      `load`/action as defense in depth (so a handler is still protected even
//      if the path matcher is ever changed or bypassed).
//
// The authorization decision is derived purely from the authenticated Session's
// role (resolved by the auth provider from the Entra `Administrator` App Role
// claim or the ADMIN_EMAILS allowlist and carried in the signed session cookie
// via `getSession`). The policy is fail-closed:
//   - no valid session        -> redirect(303) to /auth/login (Req 14.2)
//   - session role != admin    -> error(403) Forbidden (Req 14.3)
//   - session role == admin    -> allowed; the Session is returned

import { error, redirect } from '@sveltejs/kit';
import type { Session } from './session';

/** User-facing 403 message when a signed-in non-admin hits an admin operation. */
export const ADMIN_FORBIDDEN_MESSAGE =
	'You do not have permission to access this page.';

/** Where to send an unauthenticated user to authenticate. */
export const LOGIN_PATH = '/auth/login';

/**
 * Build the `/auth/login` location, carrying `returnTo` when an attempted
 * pathname is known so the user comes back to where they were headed.
 */
export function loginRedirectLocation(pathname?: string): string {
	if (!pathname) return LOGIN_PATH;
	return `${LOGIN_PATH}?returnTo=${encodeURIComponent(pathname)}`;
}

/**
 * The three possible outcomes of the admin gate. Extracted as a pure function
 * (over a plain pathname + Session) so the decision is unit-testable without a
 * full SvelteKit `RequestEvent`.
 */
export type AdminGateDecision = 'allow' | 'redirect' | 'forbidden';

/** True when the pathname is the admin index or any nested admin route. */
export function isAdminPath(pathname: string): boolean {
	return pathname === '/admin' || pathname.startsWith('/admin/');
}

/**
 * Pure authorization policy for a request path + session (Req 14). Non-admin
 * paths are always allowed (the gate only applies under `/admin`). For admin
 * paths it is fail-closed: no session -> 'redirect', non-admin -> 'forbidden',
 * administrator -> 'allow'.
 */
export function adminGateDecision(
	pathname: string,
	session: Session | null
): AdminGateDecision {
	if (!isAdminPath(pathname)) return 'allow';
	if (!session) return 'redirect';
	if (session.role !== 'administrator') return 'forbidden';
	return 'allow';
}

/**
 * Assert the current request is an authenticated administrator (Req 14).
 * Call this at the top of every admin `load`/action, reading `locals.session`
 * (set by the hook) rather than re-reading cookies. Pass the attempted pathname
 * (e.g. `url.pathname + url.search`) so an unauthenticated user is redirected
 * back after signing in.
 *
 * Fail-closed:
 *   - no session       -> throws `redirect(303, '/auth/login?returnTo=...')` (Req 14.2)
 *   - role != admin     -> throws `error(403, ...)` (Req 14.3)
 *   - administrator     -> returns the Session
 */
export function requireAdmin(
	locals: App.Locals,
	pathname?: string
): Session {
	const session = locals.session;
	if (!session) {
		redirect(303, loginRedirectLocation(pathname));
	}
	if (session.role !== 'administrator') {
		error(403, ADMIN_FORBIDDEN_MESSAGE);
	}
	return session;
}
