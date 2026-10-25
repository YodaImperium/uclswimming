// src/routes/auth/callback/+server.ts
//
// OIDC return endpoint (Task 12, Requirements 4.6, 6.1, 11.1, 11.4). This is the
// FORWARD-LOOKING landing route: a future EntraAuthProvider's `begin()` will
// redirect the browser to Microsoft Entra ID, which redirects back HERE with an
// authorization `code` and the echoed `state` in the query string. The current
// LocalAuthProvider has no external IdP, so the live local flow authenticates in
// the /auth/login form action instead — but BOTH paths go through the single
// `getAuthProvider()` boundary (Req 11.1) and the SAME shared `completeLogin`
// helper, so swapping in Entra needs no new confirm/redirect logic (Req 11.3).
//
// Flow here (future Entra):
//   1. Read code/state (and any error) from the callback query params.
//   2. Call getAuthProvider().complete({ callbackParams, state }) — the provider
//      exchanges the code, validates the ID token, and maps claims to a Role.
//   3. Hand the AuthResult to completeLogin, which confirms the pending reserved
//      claim (Req 4.6/6.1), withholds status on failure (Req 11.4) or surfaces
//      "temporarily unavailable" if Entra was unreachable (Req 11.5), and
//      decides the redirect.
//
// Runs server-side (imports server modules) as a GET endpoint.

import { redirect } from '@sveltejs/kit';
import { getAuthProvider } from '../../../lib/server/auth';
import { completeLogin } from '../../../lib/server/auth/complete-login';
import type { RequestHandler } from './$types';

/** Only honour root-relative, non protocol-relative returnTo values. */
function safeReturnTo(value: string | null): string {
	if (typeof value !== 'string') return '/';
	if (!value.startsWith('/') || value.startsWith('//')) return '/';
	return value;
}

export const GET: RequestHandler = async ({ url, cookies }) => {
	// The future provider echoes `state` back; `returnTo` is carried through so
	// the member lands back on their claim page. Everything else (code, etc.) is
	// forwarded verbatim to the provider's complete().
	const callbackParams = Object.fromEntries(url.searchParams);
	const queryReturnTo = safeReturnTo(url.searchParams.get('returnTo'));

	const result = await getAuthProvider().complete({ callbackParams, cookies });

	// For Entra the authoritative returnTo is carried in the signed PKCE cookie
	// and surfaced on the success result; prefer it over the query param (which
	// Entra does not round-trip). Local leaves it undefined, so we fall back to
	// the query value as before.
	const returnTo =
		result.kind === 'success' && result.returnTo
			? safeReturnTo(result.returnTo)
			: queryReturnTo;

	const outcome = await completeLogin(result, cookies, { returnTo });

	if (outcome.status === 'redirect') {
		// Success: pending reserved claim (if any) now confirmed (Req 4.6/6.1).
		throw redirect(303, outcome.location);
	}

	// Failure (Req 11.4) / unavailable (Req 11.5): send the user back to the
	// sign-in form with the message so status is withheld and nothing is confirmed.
	const params = new URLSearchParams({ returnTo, error: outcome.status, message: outcome.message });
	throw redirect(303, `/auth/login?${params.toString()}`);
};
