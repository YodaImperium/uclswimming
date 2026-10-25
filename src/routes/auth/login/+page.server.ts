// src/routes/auth/login/+page.server.ts
//
// Authentication entry point (Task 12, Requirements 4.6, 6.1, 11.1, 11.4). The
// claim page links here with `?returnTo=/e/{token}` after a successful
// fast-claim so the member can authenticate and keep their reserved spot.
//
// All authentication goes through the single `getAuthProvider()` boundary
// (Req 11.1); this adapter never imports a concrete provider. Because the
// CURRENT provider is LocalAuthProvider (no external IdP; `begin()` returns no
// redirect), the sign-in form authenticates INLINE: the action calls
// `complete({ email, sessionToken })` with a locally minted session token. The
// `begin().redirectUrl` branch is present so a future redirect-based
// EntraAuthProvider slots in here without restructuring (Req 11.3) — it would
// send the user to the IdP, which redirects back to /auth/callback (the shared
// landing route that reuses the same completeLogin helper).
//
// On a resolved AuthResult we defer to the shared `completeLogin` helper, which
// confirms any pending reserved claim (Req 4.6/6.1), withholds status on failure
// (Req 11.4), and decides the redirect. This runs server-side only (it imports
// server modules), hence `+page.server.ts`.

import { fail, redirect } from '@sveltejs/kit';
import { randomUUID } from 'node:crypto';
import { getAuthProvider } from '../../../lib/server/auth';
import { completeLogin } from '../../../lib/server/auth/complete-login';
import type { Actions, PageServerLoad } from './$types';

/** Default landing when no (or an unsafe) returnTo is supplied. */
const DEFAULT_RETURN_TO = '/';

/** Only honour root-relative, non protocol-relative returnTo values. */
function safeReturnTo(value: FormDataEntryValue | string | null): string {
	if (typeof value !== 'string') return DEFAULT_RETURN_TO;
	if (!value.startsWith('/') || value.startsWith('//')) return DEFAULT_RETURN_TO;
	return value;
}

export const load: PageServerLoad = async ({ url }) => {
	// Pass the returnTo through to the form so the POST carries it back.
	return { returnTo: safeReturnTo(url.searchParams.get('returnTo')) };
};

export const actions: Actions = {
	/**
	 * Local sign-in. Validate the email, begin the auth (future providers may
	 * return a redirect here), then — for the current local provider — complete
	 * inline with a minted session token and hand the result to completeLogin.
	 */
	default: async ({ request, cookies }) => {
		const form = await request.formData();
		const emailRaw = form.get('email');
		const returnTo = safeReturnTo(form.get('returnTo'));

		const email = typeof emailRaw === 'string' ? emailRaw.trim() : '';
		if (email.length === 0) {
			return fail(400, {
				error: 'missing_email',
				email: typeof emailRaw === 'string' ? emailRaw : '',
				returnTo,
				message: 'Please enter your email to continue.'
			});
		}

		const provider = getAuthProvider();

		// Begin the flow through the boundary. For a future redirect-based provider
		// this returns an authorize URL; we would redirect there and let
		// /auth/callback finish. LocalAuthProvider returns no redirect (Req 11.2).
		const start = await provider.begin({ returnTo, cookies });
		if (start.redirectUrl) {
			// Redirect-based provider (Entra): drive the browser to the IdP from
			// here; the PKCE state is already persisted in `cookies` by begin().
			throw redirect(303, start.redirectUrl);
		}

		// Local path: no external IdP, so authenticate inline. LocalAuthProvider
		// requires a sessionToken in addition to the email; mint one locally as the
		// stand-in credential.
		const sessionToken = randomUUID();
		const result = await provider.complete({
			callbackParams: { email, sessionToken },
			cookies
		});

		const outcome = await completeLogin(result, cookies, { returnTo });

		if (outcome.status === 'failed') {
			// Withhold status; re-render the form with the message (Req 11.4).
			return fail(401, { error: 'failed', email, returnTo, message: outcome.message });
		}
		if (outcome.status === 'unavailable') {
			// Future Entra unreachable (Req 11.5). Local never reaches here.
			return fail(503, { error: 'unavailable', email, returnTo, message: outcome.message });
		}

		// Success: the reserved claim (if any) is now confirmed and bound
		// (Req 4.6/6.1). Redirect to the claim page, which reflects the new state.
		throw redirect(303, outcome.location);
	}
};
