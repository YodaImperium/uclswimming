// src/lib/server/auth/session.ts
//
// Session management (Task 19, Requirements 12.1, 12.4, 12.5) behind the auth
// boundary. Routes never read the session cookie directly; they call
// `getSession(cookies)` so they depend on this module, not on a concrete cookie
// name or layout (Req 12.1).
//
// The session is a STATELESS, SIGNED cookie — a JWT signed with `SESSION_SECRET`
// (HS256 via `jose`) carrying the member identity (`sub`/`email`/`name`/`role`).
// The primary host is serverless, so a stateless signed cookie needs no shared
// server-side session store. The tradeoff is limited revocation (a signed cookie
// stays valid until it expires); sign-out clears the cookie client-side
// (Req 12.5). An opaque-id + server-store variant could sit behind the same
// helpers later if hard revocation ever becomes a requirement.
//
// Secret handling: `SESSION_SECRET` is declared OPTIONAL at the env layer (like
// `CRON_SECRET`) so dev/test/build do not hard-fail when it is unset. The
// helpers handle an empty/undefined secret safely:
//   - `getSession` returns `null` (no valid session is possible without a key);
//   - `setSession` THROWS a clear error (minting an unsigned "secure" session
//     would be a security hole).
// For test ergonomics (and to avoid wrangling `$app/env/private` in unit tests)
// the secret can be injected via the `opts.secret` parameter, which defaults to
// the env var.

import { SignJWT, jwtVerify } from 'jose';
import { SESSION_SECRET } from '$app/env/private';
import type { AuthenticatedPrincipal, Role } from './provider';

/** The authenticated identity carried in the session cookie (Req 12.1/12.2). */
export interface Session {
	/** Stable identity (local id now; Entra `sub` later). */
	id: string;
	email?: string;
	displayName: string;
	role: Role;
}

/** Cookie name for the signed session token. */
export const SESSION_COOKIE = 'session';

/**
 * Session lifetime: 7 days. A reasonable "stay logged in" window — long enough
 * that members are not re-prompted constantly, short enough to bound the
 * non-revocable validity of a stateless signed cookie.
 */
export const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

/**
 * The minimal cookie surface the helpers need, matching SvelteKit's `Cookies`
 * signatures closely enough that the real `cookies` object satisfies it while a
 * `Map`-backed stub does too (so the helpers are unit-testable without a
 * browser or the SvelteKit build).
 */
export interface SessionCookies {
	get(name: string): string | undefined;
	set(
		name: string,
		value: string,
		opts: {
			httpOnly?: boolean;
			sameSite?: 'lax' | 'strict' | 'none' | boolean;
			secure?: boolean;
			path: string;
			maxAge?: number;
		}
	): void;
	delete(name: string, opts: { path: string }): void;
}

export interface SetSessionOptions {
	/** Signing secret; defaults to the `SESSION_SECRET` env var. */
	secret?: string;
	/** Token + cookie lifetime in seconds; defaults to `SESSION_MAX_AGE_SECONDS`. */
	maxAgeSeconds?: number;
	/**
	 * Whether to set the `secure` cookie flag. Defaults to production
	 * (`NODE_ENV === 'production'`) so local HTTP dev still works.
	 */
	secure?: boolean;
}

export interface GetSessionOptions {
	/** Verifying secret; defaults to the `SESSION_SECRET` env var. */
	secret?: string;
}

/** Resolve the effective secret, falling back to the env var. */
function resolveSecret(injected: string | undefined): string {
	const secret = injected ?? SESSION_SECRET;
	return typeof secret === 'string' ? secret : '';
}

/** Encode a string secret as the key bytes HS256 expects. */
function secretKey(secret: string): Uint8Array {
	return new TextEncoder().encode(secret);
}

/**
 * Establish a session: sign the member identity into a stateless HS256 token and
 * set it as a signed, httpOnly, `sameSite=lax` cookie (Req 12.4). The cookie's
 * `maxAge` matches the token expiry so the browser and token agree on lifetime.
 *
 * Throws when no secret is configured — an unsigned session cannot be minted
 * securely. Inject `opts.secret` in tests to avoid depending on the env var.
 */
export async function setSession(
	cookies: SessionCookies,
	principal: AuthenticatedPrincipal,
	opts: SetSessionOptions = {}
): Promise<void> {
	const secret = resolveSecret(opts.secret);
	if (secret.length === 0) {
		throw new Error(
			'SESSION_SECRET is not configured; cannot mint a secure session cookie.'
		);
	}

	const maxAgeSeconds = opts.maxAgeSeconds ?? SESSION_MAX_AGE_SECONDS;
	const nowSeconds = Math.floor(Date.now() / 1000);

	const builder = new SignJWT({
		name: principal.displayName,
		role: principal.role,
		...(principal.email !== undefined ? { email: principal.email } : {})
	})
		.setProtectedHeader({ alg: 'HS256' })
		.setSubject(principal.id)
		.setIssuedAt(nowSeconds)
		.setExpirationTime(nowSeconds + maxAgeSeconds);

	const token = await builder.sign(secretKey(secret));

	const secure = opts.secure ?? process.env.NODE_ENV === 'production';
	cookies.set(SESSION_COOKIE, token, {
		httpOnly: true,
		sameSite: 'lax',
		secure,
		path: '/',
		maxAge: maxAgeSeconds
	});
}

/**
 * Detect a logged-in member. Reads the session cookie and verifies its signature
 * and expiry. Returns the `Session` on success, mapping claims back
 * (`id` = `sub`, etc.). Returns `null` on ANY failure — absent, malformed, bad
 * signature, expired, or no configured secret — and NEVER throws (Req 12.1/12.4).
 */
export async function getSession(
	cookies: SessionCookies,
	opts: GetSessionOptions = {}
): Promise<Session | null> {
	const secret = resolveSecret(opts.secret);
	if (secret.length === 0) {
		// No key means no verifiable session is possible.
		return null;
	}

	const token = cookies.get(SESSION_COOKIE);
	if (!token) return null;

	try {
		const { payload } = await jwtVerify(token, secretKey(secret), {
			algorithms: ['HS256']
		});

		const id = payload.sub;
		const displayName = payload.name;
		const role = payload.role;
		if (
			typeof id !== 'string' ||
			id.length === 0 ||
			typeof displayName !== 'string' ||
			(role !== 'member' && role !== 'administrator')
		) {
			return null;
		}

		const email = typeof payload.email === 'string' ? payload.email : undefined;
		return { id, displayName, role, ...(email !== undefined ? { email } : {}) };
	} catch {
		// Malformed, tampered, or expired token — no valid session.
		return null;
	}
}

/** End the session by deleting the cookie (Req 12.5). */
export function clearSession(cookies: SessionCookies): void {
	cookies.delete(SESSION_COOKIE, { path: '/' });
}
