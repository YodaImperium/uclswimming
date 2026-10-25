// src/lib/server/sweep-auth.ts
//
// Authorization decision for the cron-secured sweep endpoint (Task 14,
// Requirements 4.4 / 4.5). Extracted as a PURE, dependency-free helper so the
// security logic is unit-testable without the SvelteKit build: the endpoint
// (`/api/sweep`) reads the secret from `$app/env/private` — which only resolves
// inside SvelteKit — and delegates the decision to this function.
//
// The endpoint must REFUSE to run the sweep unless a caller presents the exact
// shared secret as an `Authorization: Bearer <secret>` header. Vercel Cron sends
// this header automatically for every scheduled invocation when `CRON_SECRET` is
// configured in the project environment. On the Node adapter the same endpoint
// can be driven by an external scheduler presenting the identical bearer.
//
// Security notes:
//   - When the server has NO secret configured (undefined/empty), authorization
//     ALWAYS fails. We never allow an open, unauthenticated sweep.
//   - The token comparison is constant-time (node:crypto.timingSafeEqual) to
//     avoid leaking the secret through response-timing differences. We compare
//     the raw UTF-8 bytes of the presented token against the configured secret;
//     a length mismatch short-circuits to false (timingSafeEqual requires equal
//     length), which does not leak the secret's value.

import { timingSafeEqual } from 'node:crypto';

const BEARER_PREFIX = 'Bearer ';

/** Why a sweep request was refused, for a precise (non-leaky) endpoint response. */
export type SweepAuthDenyReason =
	| 'no_secret_configured' // server has no CRON_SECRET -> 503, never run
	| 'missing_or_malformed_header' // absent / non-Bearer Authorization -> 401
	| 'token_mismatch'; // wrong secret -> 401

export type SweepAuthDecision =
	| { authorized: true }
	| { authorized: false; reason: SweepAuthDenyReason };

/**
 * Constant-time equality for two strings compared as UTF-8 bytes. Returns false
 * on any length difference (timingSafeEqual throws on unequal-length buffers),
 * which is safe: the length of the configured secret is not sensitive in the way
 * its bytes are, and callers already know whether their own token is non-empty.
 */
function constantTimeEquals(a: string, b: string): boolean {
	const bufA = Buffer.from(a, 'utf8');
	const bufB = Buffer.from(b, 'utf8');
	if (bufA.length !== bufB.length) return false;
	return timingSafeEqual(bufA, bufB);
}

/**
 * Decide whether a sweep request is authorized, with a precise deny reason.
 *
 * @param authHeader the raw `Authorization` header value (or null if absent).
 * @param secret the configured `CRON_SECRET` (undefined/empty => refuse).
 */
export function authorizeSweep(
	authHeader: string | null | undefined,
	secret: string | undefined | null
): SweepAuthDecision {
	// No server secret -> the endpoint must refuse rather than run unauthenticated.
	if (secret === undefined || secret === null || secret === '') {
		return { authorized: false, reason: 'no_secret_configured' };
	}

	// Require a well-formed `Authorization: Bearer <token>` header.
	if (
		authHeader === undefined ||
		authHeader === null ||
		!authHeader.startsWith(BEARER_PREFIX)
	) {
		return { authorized: false, reason: 'missing_or_malformed_header' };
	}

	const token = authHeader.slice(BEARER_PREFIX.length);
	if (token.length === 0) {
		return { authorized: false, reason: 'missing_or_malformed_header' };
	}

	if (!constantTimeEquals(token, secret)) {
		return { authorized: false, reason: 'token_mismatch' };
	}

	return { authorized: true };
}

/**
 * Convenience boolean form of {@link authorizeSweep}. Returns true only when the
 * header carries the exact configured secret as a Bearer token; false when the
 * secret is unset/empty, the header is missing/malformed, or the token mismatches.
 */
export function isAuthorizedSweep(
	authHeader: string | null | undefined,
	secret: string | undefined | null
): boolean {
	return authorizeSweep(authHeader, secret).authorized;
}
