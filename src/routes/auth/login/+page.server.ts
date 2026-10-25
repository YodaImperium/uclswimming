// src/routes/auth/login/+page.server.ts
//
// Authentication entry point (Task 12, Requirements 4.6, 6.1, 11.1, 11.4). The
// claim page links here with `?returnTo=/e/{token}` after a successful
// fast-claim so the member can authenticate and keep their reserved spot.
//
// All authentication goes through the single `getAuthProvider()` boundary
// (Req 11.1); this adapter never imports a concrete provider. The provider is
// consulted in `load` so the page is provider-aware (Req 12.3):
//
//   - EntraAuthProvider (redirect-based): `begin()` returns a `redirectUrl` to
//     the Microsoft sign-in and persists its PKCE state into `cookies`. `load`
//     redirects there immediately, so the email form is NEVER rendered. Entra
//     finishes at /auth/callback (the shared landing route that reuses the same
//     completeLogin helper).
//   - LocalAuthProvider (dev/test fallback, no external IdP): `begin()` returns
//     no `redirectUrl`, so `load` renders the LOCAL-only email form. The form's
//     `default` action authenticates INLINE by calling
//     `complete({ email, sessionToken })` with a locally minted session token.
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

export const load: PageServerLoad = async ({ url, cookies }) => {
	const returnTo = safeReturnTo(url.searchParams.get('returnTo'));

	// Begin the flow through the boundary so the page is provider-aware (Req 12.3).
	const start = await getAuthProvider().begin({ returnTo, cookies });
	if (start.redirectUrl) {
		// Redirect-based provider (Entra): send the browser straight to the
		// Microsoft sign-in — the page never renders. The PKCE state was already
		// persisted into `cookies` by begin().
		//
		// `start.redirectUrl` is the Microsoft Entra authorize endpoint, an
		// EXTERNAL origin. SvelteKit's `redirect()` refuses external locations by
		// default (redirect_external_not_allowed); a `load` cannot return a raw
		// `Response` to bypass that, so we use the sanctioned `{ external: true }`
		// form, which allows any external URL except `javascript:`/`data:` ones.
		// All other redirects below stay same-site and keep the default guard.
		throw redirect(303, start.redirectUrl, { external: true });
	}

	// Local provider: no external IdP, so render the local-only email form and
	// carry the returnTo through so the POST sends it back.
	return { returnTo, local: true };
};

export const actions: Actions = {
	/**
	 * Local sign-in. Only the LocalAuthProvider ever reaches this action: Entra
	 * users are redirected to the Microsoft sign-in in `load` and never render
	 * (or submit) this form. Validate the email, begin the auth (the redirectUrl
	 * branch below stays as a defensive guard), then complete inline with a
	 * minted session token and hand the result to completeLogin.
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

		// Begin the flow through the boundary. LocalAuthProvider returns no
		// redirect (Req 11.2). The redirectUrl branch is a defensive guard: a
		// redirect-based provider (Entra) would already have redirected in `load`,
		// so this form is never submitted under Entra — but if it somehow were, we
		// still drive the browser to the IdP using the PKCE state begin() persisted.
		const start = await provider.begin({ returnTo, cookies });
		if (start.redirectUrl) {
			// Same external-origin case as `load`: the authorize URL is off-site, so
			// use the `{ external: true }` form of `redirect()` to clear SvelteKit's
			// external-URL guard. The inline local path below has no redirectUrl and
			// its success redirect stays same-site (default guard, unchanged).
			throw redirect(303, start.redirectUrl, { external: true });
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
			// Entra unreachable (Req 11.5). The local path never reaches here.
			return fail(503, { error: 'unavailable', email, returnTo, message: outcome.message });
		}

		// Success: the reserved claim (if any) is now confirmed and bound
		// (Req 4.6/6.1). Redirect to the claim page, which reflects the new state.
		throw redirect(303, outcome.location);
	}
};
