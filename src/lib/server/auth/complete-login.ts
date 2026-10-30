// src/lib/server/auth/complete-login.ts
//
// Shared post-authentication logic for Task 12 (Requirements 4.6, 6.1, 11.1,
// 11.4). Both authentication entry points funnel through here so the behaviour
// is identical regardless of how authentication was driven:
//
//   - the LOCAL sign-in form action (/auth/login) — the current path, since
//     LocalAuthProvider has no external IdP redirect, so the form authenticates
//     inline via getAuthProvider().complete(...);
//   - the OIDC return endpoint (/auth/callback) — the forward-looking landing
//     route a future EntraAuthProvider will redirect back to with code/state.
//
// Keeping the "what happens after we have an AuthResult" decision in one place
// means dropping in EntraAuthProvider needs no new confirm/redirect code
// (Req 11.3). The helper never touches the IdP itself; it takes an already
// resolved `AuthResult` plus a minimal cookie accessor and:
//
//   - on `success`: reads/validates the short-lived pending-claim cookie set by
//     the fast-claim action, confirms the reserved claim so the authenticated
//     principal is bound to it (Req 4.6, 6.1), clears the cookie, ESTABLISHES a
//     session cookie via setSession so the member is recognized on later
//     requests without re-authenticating (Req 12.4), and returns a redirect
//     target (the returnTo claim page, which now reflects the confirmed state);
//   - on `failed`: withholds status, confirms nothing, and returns a
//     user-facing "authentication was unsuccessful" outcome (Req 11.4);
//   - on `unavailable`: returns a "verification temporarily unavailable" outcome
//     (Req 11.5). LocalAuthProvider never produces this, but the branch exists
//     so EntraAuthProvider needs no new handling.
//
// ClaimService (the only DB-touching layer for claims) is used server-side here.

import type { AuthResult } from './provider';
import { ClaimService } from '../services/claim-service';
import { setSession, type SessionCookies } from './session';
import { PENDING_CLAIM_COOKIE, type PendingClaimCookie } from '../../../routes/e/[token]/pending-claim';

/**
 * The minimal cookie surface the helper needs. Both SvelteKit's `cookies`
 * object (actions and endpoints) and a test stub satisfy this, so the helper is
 * trivially unit-testable without a browser.
 *
 * `set` is included because on a successful login the helper establishes the
 * session cookie via `setSession` (Req 12.4); SvelteKit's `cookies` already has
 * `set`, so widening the interface typechecks at every caller without changes.
 */
export interface CookieAccessor extends SessionCookies {
	get(name: string): string | undefined;
	delete(name: string, opts: { path: string }): void;
}

/** Outcome of completing a login, consumed by the action/endpoint adapter. */
export type CompleteLoginOutcome =
	| {
			/** Authentication succeeded; redirect the user to this path. */
			status: 'redirect';
			location: string;
			/**
			 * Whether a pending reserved claim was confirmed and bound (Req 4.6/6.1).
			 * Informational — the claim page reflects the state regardless.
			 */
			confirmed: boolean;
	  }
	| {
			/** Authentication failed (Req 11.4); re-render the sign-in form. */
			status: 'failed';
			message: string;
	  }
	| {
			/** Verification temporarily unavailable (Req 11.5, future Entra). */
			status: 'unavailable';
			message: string;
	  };

export interface CompleteLoginOptions {
	/** Where to send the user after a successful login (defaults to `/`). */
	returnTo?: string;
	/** Injectable for tests; defaults to a real ClaimService. */
	claimService?: Pick<ClaimService, 'confirmClaim'>;
	/** Injectable clock for deterministic tests. */
	now?: Date;
	/**
	 * Injectable session secret, threaded to `setSession`. Defaults to the
	 * `SESSION_SECRET` env var. Primarily for tests that exercise session
	 * establishment without wrangling `$app/env/private`.
	 */
	sessionSecret?: string;
}

/** Only allow same-site relative redirects; never honour an absolute/off-site URL. */
function safeReturnTo(returnTo: string | undefined): string {
	if (typeof returnTo !== 'string') return '/';
	// Must be a root-relative path and not a protocol-relative `//host` URL.
	if (!returnTo.startsWith('/') || returnTo.startsWith('//')) return '/';
	return returnTo;
}

/** Parse the pending-claim cookie; returns null when absent or malformed. */
function parsePendingClaim(raw: string | undefined): PendingClaimCookie | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as Partial<PendingClaimCookie>;
		if (
			typeof parsed?.claimId === 'string' &&
			parsed.claimId.length > 0 &&
			typeof parsed?.expiresAt === 'string' &&
			parsed.expiresAt.length > 0
		) {
			return { claimId: parsed.claimId, expiresAt: parsed.expiresAt };
		}
	} catch {
		// Malformed cookie — treat as no pending claim.
	}
	return null;
}

/**
 * Given a resolved `AuthResult` and a cookie accessor, confirm any pending
 * reserved claim and decide where to send the user (Req 4.6, 6.1, 11.4, 11.5).
 *
 * On success, this always clears the pending-claim cookie (so a stale cookie
 * cannot be reused) and returns a redirect to the resolved returnTo. Whether a
 * claim was actually confirmed depends on the cookie being present and the
 * reservation still being within its grace window; an expired or missing
 * pending claim is not an error here — the claim page surfaces the expiry
 * (Req 4.5) when the user returns.
 */
export async function completeLogin(
	result: AuthResult,
	cookies: CookieAccessor,
	options: CompleteLoginOptions = {}
): Promise<CompleteLoginOutcome> {
	if (result.kind === 'failed') {
		// Withhold status; confirm nothing (Req 11.4).
		return { status: 'failed', message: result.message };
	}

	if (result.kind === 'unavailable') {
		// Future Entra path (Req 11.5). Local never reaches here.
		return { status: 'unavailable', message: result.message };
	}

	// kind === 'success'
	const location = safeReturnTo(options.returnTo);
	const pending = parsePendingClaim(cookies.get(PENDING_CLAIM_COOKIE));

	let confirmed = false;
	if (pending) {
		const claims = options.claimService ?? new ClaimService();
		const confirm = await claims.confirmClaim(pending.claimId, result.principal, options.now);
		confirmed = confirm.ok;
		// Whether confirmed, expired, or not_found, the pending cookie has served
		// its purpose; clear it so it cannot be replayed on a later login.
		cookies.delete(PENDING_CLAIM_COOKIE, { path: '/' });
	}

	// Establish the session so the member is recognized on subsequent requests
	// without re-authenticating (Req 12.4). Done on every successful login
	// regardless of whether a pending claim was confirmed.
	await setSession(cookies, result.principal, { secret: options.sessionSecret });

	return { status: 'redirect', location, confirmed };
}
