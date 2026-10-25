// src/lib/server/auth/provider.ts
//
// The single authentication boundary for the application (Requirement 11).
// All member and administrator authentication flows through the `AuthProvider`
// interface (Req 11.1) so that claim, event, and home-page logic depend only on
// this interface and never on a concrete provider (Req 11.3). Failure (Req 11.4)
// and provider-unreachable (Req 11.5) are modeled as explicit result variants so
// callers never have to branch on thrown errors.

/** Roles the system recognizes. */
export type Role = 'member' | 'administrator';

export interface AuthenticatedPrincipal {
	/** Stable identity assigned locally now; the Entra `sub` claim later. */
	id: string;
	role: Role;
	displayName: string;
	email?: string;
}

/** Discriminated result variants (Req 11.4, 11.5). */
export type AuthResult =
	| {
			kind: 'success';
			principal: AuthenticatedPrincipal;
			/**
			 * The authoritative post-login destination resolved by the provider.
			 * EntraAuthProvider carries `returnTo` through its signed PKCE cookie (it
			 * is NOT in the callback URL), so the callback route prefers this over
			 * the query param. LocalAuthProvider leaves this undefined and the
			 * callers fall back to the query/form `returnTo` as before.
			 */
			returnTo?: string;
	  }
	| { kind: 'failed'; message: string } // Req 11.4
	| { kind: 'unavailable'; message: string }; // Req 11.5 (provider unreachable)

export interface AuthStartResult {
	/** URL to redirect the user to (Entra authorize endpoint). */
	redirectUrl?: string;
	/** Opaque state the callback must echo back (PKCE verifier, nonce, etc.). */
	state?: string;
}

/**
 * The minimal cookie surface a provider needs to persist cross-request PKCE
 * state (`code_verifier`, `nonce`, `state`, `returnTo`) between `begin()` (the
 * login request) and `complete()` (the callback request). This matches
 * SvelteKit's `Cookies` signatures closely enough that the real `cookies`
 * object satisfies it, while a `Map`-backed stub does too (so providers are
 * unit-testable without a browser). It intentionally mirrors `SessionCookies`
 * from `./session`.
 */
export interface AuthCookies {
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

export interface AuthProvider {
	/** Begin an authentication (fast-claim confirmation or admin login). A
	 *  redirect-based provider (Entra) persists its PKCE state into `cookies`
	 *  here and returns the authorize URL as `redirectUrl`. */
	begin(input: { returnTo: string; cookies: AuthCookies }): Promise<AuthStartResult>;

	/** Complete authentication. For LocalAuthProvider this validates a local
	 *  session; for EntraAuthProvider it reads the PKCE cookie, exchanges the
	 *  auth code, validates the ID token, and maps claims to a Role. */
	complete(input: {
		callbackParams: Record<string, string>;
		cookies: AuthCookies;
	}): Promise<AuthResult>;
}
