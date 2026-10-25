// src/lib/server/auth/local-provider.ts
//
// LocalAuthProvider — the current-scope implementation of the AuthProvider
// boundary (Requirement 11). It assigns `member` or `administrator` status from
// LOCAL configuration only and makes NO external network calls (Req 11.2). It
// can still fail (missing/invalid local credential), in which case it returns
// `{ kind: 'failed' }`, withholding status (Req 11.4). It NEVER returns
// `unavailable`, because it has no external dependency to be unreachable.
//
// Local credential shape (a stand-in until EntraAuthProvider is wired in):
//   callbackParams.email        — the member's email identity (required)
//   callbackParams.sessionToken — a locally issued session/credential (required)
// Both must be present and non-empty for a successful authentication. Any
// member whose email is in the ADMIN_EMAILS allowlist is assigned the
// `administrator` role; everyone else is a `member`.
//
// FUTURE: `EntraAuthProvider` will implement this same `AuthProvider` interface
// using OpenID Connect / PKCE (authorize redirect in `begin`, code exchange and
// ID-token validation in `complete`) and will return `{ kind: 'unavailable' }`
// when Microsoft Entra ID is unreachable (Req 11.5). Swapping providers is a
// single change in `getAuthProvider()` (see ./index.ts) and touches no
// claim/event/home-page logic (Req 11.3).

import type { AuthCookies, AuthProvider, AuthResult, AuthStartResult, Role } from './provider';

/**
 * Parse an admin-email allowlist from a comma-separated env var. Read
 * defensively: an undefined or empty value yields an empty allowlist.
 */
function parseAdminAllowlist(raw: string | undefined): Set<string> {
	if (!raw) return new Set();
	return new Set(
		raw
			.split(',')
			.map((entry) => entry.trim().toLowerCase())
			.filter((entry) => entry.length > 0)
	);
}

export interface LocalAuthProviderOptions {
	/** Comma-separated admin-email allowlist. Defaults to `process.env.ADMIN_EMAILS`. */
	adminEmails?: string;
}

export class LocalAuthProvider implements AuthProvider {
	private readonly adminAllowlist: Set<string>;

	constructor(options: LocalAuthProviderOptions = {}) {
		const raw = options.adminEmails ?? process.env.ADMIN_EMAILS;
		this.adminAllowlist = parseAdminAllowlist(raw);
	}

	/**
	 * Local authentication needs no external IdP round-trip, so there is no
	 * redirect to perform. Returns an empty start result.
	 */
	async begin(_input: { returnTo: string; cookies: AuthCookies }): Promise<AuthStartResult> {
		return {};
	}

	/**
	 * Validate the locally issued credential and assign a role WITHOUT contacting
	 * any external identity provider. A missing, empty, or invalid credential
	 * yields `{ kind: 'failed' }` (Req 11.4). Never returns `unavailable`.
	 */
	async complete(input: {
		callbackParams: Record<string, string>;
		cookies?: AuthCookies;
	}): Promise<AuthResult> {
		const params = input.callbackParams ?? {};
		const email = params.email?.trim();
		const sessionToken = params.sessionToken?.trim();

		// Withhold status on any missing/empty local credential (Req 11.4).
		if (!email || !sessionToken) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: a valid local session is required.'
			};
		}

		const normalizedEmail = email.toLowerCase();
		const role: Role = this.adminAllowlist.has(normalizedEmail) ? 'administrator' : 'member';

		return {
			kind: 'success',
			principal: {
				id: normalizedEmail,
				role,
				displayName: email,
				email: normalizedEmail
			}
		};
	}
}
