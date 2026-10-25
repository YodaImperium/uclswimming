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
	| { kind: 'success'; principal: AuthenticatedPrincipal }
	| { kind: 'failed'; message: string } // Req 11.4
	| { kind: 'unavailable'; message: string }; // Req 11.5 (provider unreachable)

export interface AuthStartResult {
	/** URL to redirect the user to (Entra authorize endpoint later; no-op now). */
	redirectUrl?: string;
	/** Opaque state the callback must echo back (PKCE verifier, nonce, etc.). */
	state?: string;
}

export interface AuthProvider {
	/** Begin an authentication (fast-claim confirmation or admin login). */
	begin(input: { returnTo: string }): Promise<AuthStartResult>;

	/** Complete authentication. For LocalAuthProvider this validates a local
	 *  session; for EntraAuthProvider it exchanges the auth code, validates the
	 *  ID token, and maps claims to a Role. */
	complete(input: {
		callbackParams: Record<string, string>;
		state?: string;
	}): Promise<AuthResult>;
}
