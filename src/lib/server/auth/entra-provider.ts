// src/lib/server/auth/entra-provider.ts
//
// EntraAuthProvider — Microsoft Entra ID authentication behind the AuthProvider
// boundary (Requirement 11), implemented as the OpenID Connect Authorization
// Code flow with PKCE (Req 11.2). It is the ACTIVE provider when Entra is
// configured; LocalAuthProvider remains the dev/test fallback (see ./index.ts,
// Req 11.3).
//
// Flow:
//   - begin({ returnTo, cookies }) generates a high-entropy PKCE `code_verifier`
//     and its S256 `code_challenge`, plus a random `state` and `nonce`. It
//     stores { verifier, nonce, state, returnTo } in a short-lived, signed,
//     httpOnly, sameSite=lax cookie (`entra_pkce`) so complete() can validate
//     them on return (never exposed to client JS; returnTo is carried here, NOT
//     in the authorize URL). It returns the Entra authorize URL as `redirectUrl`.
//   - complete({ callbackParams, cookies }) reads+clears the PKCE cookie,
//     rejects an Entra `error` response or a state mismatch (`failed`), exchanges
//     the code at the token endpoint (a network/non-2xx failure -> `unavailable`,
//     Req 11.5), validates the ID token against the tenant JWKS (issuer,
//     audience, signature, nonce, exp; any failure -> `failed`, Req 11.4), and
//     maps the verified claims to an AuthenticatedPrincipal.
//
// Signature verification uses `jose` (createRemoteJWKSet + jwtVerify) rather
// than hand-rolled crypto. Only the PKCE verifier/challenge use node:crypto
// primitives (randomBytes + sha256 + base64url), per the design.

import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify, createRemoteJWKSet, type JWTPayload } from 'jose';
import { SESSION_SECRET } from '$app/env/private';
import type {
	AuthCookies,
	AuthProvider,
	AuthResult,
	AuthStartResult,
	Role
} from './provider';

/** Cookie holding the signed PKCE state between begin() and complete(). */
export const ENTRA_PKCE_COOKIE = 'entra_pkce';

/** PKCE cookie lifetime: 10 minutes is ample for an interactive login. */
export const ENTRA_PKCE_MAX_AGE_SECONDS = 10 * 60;

/** The scopes requested from Entra: OIDC identity + email. */
const ENTRA_SCOPE = 'openid profile email';

/** The claims shape we read off a verified Entra ID token. */
interface EntraIdTokenClaims extends JWTPayload {
	nonce?: string;
	name?: string;
	email?: string;
	preferred_username?: string;
	/** The user principal name (often the sign-in UPN). Entra tenants vary. */
	upn?: string;
	/** Some tenants emit the address set as an `emails` array rather than `email`. */
	emails?: string[];
	roles?: string[];
}

/** Resolved endpoint configuration derived from the tenant id. */
export interface EntraEndpoints {
	issuer: string;
	authorizeUrl: string;
	tokenUrl: string;
	jwksUri: string;
}

/** Derive the standard Entra v2.0 endpoints from a tenant id. */
export function entraEndpoints(tenantId: string): EntraEndpoints {
	const base = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}`;
	return {
		issuer: `${base}/v2.0`,
		authorizeUrl: `${base}/oauth2/v2.0/authorize`,
		tokenUrl: `${base}/oauth2/v2.0/token`,
		jwksUri: `${base}/discovery/v2.0/keys`
	};
}

/** The configuration EntraAuthProvider needs; sourced from env by default. */
export interface EntraConfig {
	tenantId: string;
	clientId: string;
	clientSecret: string;
	redirectUri: string;
	/** Comma-separated admin-email allowlist (shared with LocalAuthProvider). */
	adminEmails?: string;
	/** App Role value(s) that grant administrator; defaults to 'Administrator'. */
	adminRoles?: string[];
	/** Secret used to sign the short-lived PKCE cookie; defaults to SESSION_SECRET. */
	pkceSecret?: string;
}

/**
 * The outcome of a token exchange, normalized so complete() can branch cleanly:
 *  - 'ok' carries the raw id_token string to be verified;
 *  - 'unavailable' means Entra was unreachable or returned a non-2xx/transport
 *    error (Req 11.5).
 */
export type TokenExchangeResult =
	| { kind: 'ok'; idToken: string }
	| { kind: 'unavailable' };

/** Injectable token-endpoint call (defaults to a real fetch POST). */
export type TokenEndpointFetch = (input: {
	tokenUrl: string;
	body: URLSearchParams;
}) => Promise<TokenExchangeResult>;

/** Injectable ID-token verifier (defaults to jose jwtVerify against the JWKS). */
export type IdTokenVerify = (idToken: string) => Promise<EntraIdTokenClaims>;

/** The signed payload persisted in the PKCE cookie. */
interface PkceCookiePayload extends JWTPayload {
	verifier: string;
	nonce: string;
	state: string;
	returnTo: string;
}

export interface EntraAuthProviderOptions {
	/**
	 * Seam for tests: a token-endpoint fetch. Defaults to a real `fetch` POST
	 * that returns `unavailable` on a network error or a non-2xx response.
	 */
	tokenEndpointFetch?: TokenEndpointFetch;
	/**
	 * Seam for tests: an ID-token verifier. Defaults to verifying the signature
	 * and standard claims (iss/aud/exp) against the tenant JWKS via jose.
	 */
	verifyIdToken?: IdTokenVerify;
}

/** base64url helper (RFC 4648 §5) without padding. */
function base64url(input: Buffer): string {
	return input.toString('base64url');
}

/** Generate a high-entropy PKCE code_verifier (43–128 chars of base64url). */
function generateCodeVerifier(): string {
	return base64url(randomBytes(32));
}

/** code_challenge = base64url(SHA-256(verifier)). */
function deriveCodeChallenge(verifier: string): string {
	return base64url(createHash('sha256').update(verifier).digest());
}

/** A random opaque token for `state` / `nonce`. */
function randomToken(): string {
	return base64url(randomBytes(32));
}

/** Parse a comma-separated allowlist into a lowercased Set. */
function parseAllowlist(raw: string | undefined): Set<string> {
	if (!raw) return new Set();
	return new Set(
		raw
			.split(',')
			.map((e) => e.trim().toLowerCase())
			.filter((e) => e.length > 0)
	);
}

export class EntraAuthProvider implements AuthProvider {
	private readonly config: EntraConfig;
	private readonly endpoints: EntraEndpoints;
	private readonly adminAllowlist: Set<string>;
	private readonly adminRoles: Set<string>;
	private readonly pkceSecret: string;
	private readonly tokenEndpointFetch: TokenEndpointFetch;
	private readonly verifyIdToken: IdTokenVerify;
	/** Lazily-created cached JWKS set (shared across verifications). */
	private jwks?: ReturnType<typeof createRemoteJWKSet>;

	constructor(config: EntraConfig, options: EntraAuthProviderOptions = {}) {
		this.config = config;
		this.endpoints = entraEndpoints(config.tenantId);
		this.adminAllowlist = parseAllowlist(config.adminEmails ?? process.env.ADMIN_EMAILS);
		this.adminRoles = new Set(
			(config.adminRoles ?? ['Administrator']).map((r) => r.trim()).filter((r) => r.length > 0)
		);
		const secret = config.pkceSecret ?? (typeof SESSION_SECRET === 'string' ? SESSION_SECRET : '');
		this.pkceSecret = secret;
		this.tokenEndpointFetch = options.tokenEndpointFetch ?? defaultTokenEndpointFetch;
		this.verifyIdToken = options.verifyIdToken ?? ((idToken) => this.defaultVerify(idToken));
	}

	/** The key bytes for signing/verifying the PKCE cookie. */
	private pkceKey(): Uint8Array {
		return new TextEncoder().encode(this.pkceSecret);
	}

	/**
	 * Default ID-token verification: signature against the tenant JWKS plus the
	 * standard issuer/audience/exp checks via jose. Throws on any failure, which
	 * complete() maps to `{ kind: 'failed' }` (Req 11.4). The nonce is checked by
	 * complete() against the issued value.
	 */
	private async defaultVerify(idToken: string): Promise<EntraIdTokenClaims> {
		if (!this.jwks) {
			this.jwks = createRemoteJWKSet(new URL(this.endpoints.jwksUri));
		}
		const { payload } = await jwtVerify(idToken, this.jwks, {
			issuer: this.endpoints.issuer,
			audience: this.config.clientId
		});
		return payload as EntraIdTokenClaims;
	}

	/**
	 * Begin the OIDC flow: mint PKCE material, persist it in a signed httpOnly
	 * cookie, and return the Entra authorize URL. `returnTo` rides inside the
	 * signed cookie (not the URL) so complete() can resume the claim page.
	 */
	async begin(input: { returnTo: string; cookies: AuthCookies }): Promise<AuthStartResult> {
		if (this.pkceSecret.length === 0) {
			// No secret means the PKCE cookie cannot be signed securely; without it
			// complete() could not validate the round-trip. Surfacing a redirect we
			// cannot complete would be worse, so fail fast.
			throw new Error(
				'SESSION_SECRET is not configured; cannot sign the Entra PKCE cookie.'
			);
		}

		const verifier = generateCodeVerifier();
		const challenge = deriveCodeChallenge(verifier);
		const state = randomToken();
		const nonce = randomToken();

		const nowSeconds = Math.floor(Date.now() / 1000);
		const token = await new SignJWT({
			verifier,
			nonce,
			state,
			returnTo: input.returnTo
		})
			.setProtectedHeader({ alg: 'HS256' })
			.setIssuedAt(nowSeconds)
			.setExpirationTime(nowSeconds + ENTRA_PKCE_MAX_AGE_SECONDS)
			.sign(this.pkceKey());

		input.cookies.set(ENTRA_PKCE_COOKIE, token, {
			httpOnly: true,
			sameSite: 'lax',
			secure: process.env.NODE_ENV === 'production',
			path: '/',
			maxAge: ENTRA_PKCE_MAX_AGE_SECONDS
		});

		const url = new URL(this.endpoints.authorizeUrl);
		url.searchParams.set('client_id', this.config.clientId);
		url.searchParams.set('redirect_uri', this.config.redirectUri);
		url.searchParams.set('response_type', 'code');
		url.searchParams.set('scope', ENTRA_SCOPE);
		url.searchParams.set('state', state);
		url.searchParams.set('nonce', nonce);
		url.searchParams.set('code_challenge', challenge);
		url.searchParams.set('code_challenge_method', 'S256');

		return { redirectUrl: url.toString(), state };
	}

	/**
	 * Complete the OIDC flow. See the file header for the full decision tree.
	 */
	async complete(input: {
		callbackParams: Record<string, string>;
		cookies: AuthCookies;
	}): Promise<AuthResult> {
		const params = input.callbackParams ?? {};

		// Read + clear the PKCE cookie regardless of outcome (single-use).
		const rawCookie = input.cookies.get(ENTRA_PKCE_COOKIE);
		input.cookies.delete(ENTRA_PKCE_COOKIE, { path: '/' });

		const pkce = await this.verifyPkceCookie(rawCookie);
		if (!pkce) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: the sign-in session was missing or invalid.'
			};
		}

		// Entra signalled an error on the authorize redirect (e.g. access_denied).
		if (typeof params.error === 'string' && params.error.length > 0) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful.'
			};
		}

		// The returned state must match the one we issued (CSRF / mix-up defense).
		if (params.state !== pkce.state) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: the sign-in state did not match.'
			};
		}

		const code = params.code;
		if (typeof code !== 'string' || code.length === 0) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: no authorization code was returned.'
			};
		}

		// Exchange the code for tokens. A transport/non-2xx failure is treated as
		// Entra being unreachable (Req 11.5).
		const body = new URLSearchParams({
			grant_type: 'authorization_code',
			code,
			code_verifier: pkce.verifier,
			client_id: this.config.clientId,
			client_secret: this.config.clientSecret,
			redirect_uri: this.config.redirectUri
		});
		const exchange = await this.tokenEndpointFetch({ tokenUrl: this.endpoints.tokenUrl, body });
		if (exchange.kind === 'unavailable') {
			return {
				kind: 'unavailable',
				message: 'Verification is temporarily unavailable. Please try again shortly.'
			};
		}

		// Validate the ID token (signature + iss/aud/exp) then the nonce. Any
		// failure withholds status (Req 11.4).
		let claims: EntraIdTokenClaims;
		try {
			claims = await this.verifyIdToken(exchange.idToken);
		} catch {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: the identity token could not be verified.'
			};
		}

		if (typeof claims.nonce !== 'string' || claims.nonce !== pkce.nonce) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: the identity token nonce did not match.'
			};
		}

		const principal = this.mapClaims(claims);
		if (!principal) {
			return {
				kind: 'failed',
				message: 'Authentication was unsuccessful: the identity token was missing a subject.'
			};
		}

		return { kind: 'success', principal, returnTo: pkce.returnTo };
	}

	/** Verify + decode the PKCE cookie; returns null when absent/invalid/expired. */
	private async verifyPkceCookie(raw: string | undefined): Promise<PkceCookiePayload | null> {
		if (!raw || this.pkceSecret.length === 0) return null;
		try {
			const { payload } = await jwtVerify(raw, this.pkceKey(), { algorithms: ['HS256'] });
			const p = payload as Partial<PkceCookiePayload>;
			if (
				typeof p.verifier === 'string' &&
				p.verifier.length > 0 &&
				typeof p.nonce === 'string' &&
				p.nonce.length > 0 &&
				typeof p.state === 'string' &&
				p.state.length > 0 &&
				typeof p.returnTo === 'string'
			) {
				return {
					verifier: p.verifier,
					nonce: p.nonce,
					state: p.state,
					returnTo: p.returnTo
				};
			}
			return null;
		} catch {
			return null;
		}
	}

	/** Map verified ID-token claims to an AuthenticatedPrincipal (or null). */
	private mapClaims(claims: EntraIdTokenClaims): import('./provider').AuthenticatedPrincipal | null {
		const sub = typeof claims.sub === 'string' ? claims.sub : '';
		if (sub.length === 0) return null;

		const email =
			(typeof claims.preferred_username === 'string' && claims.preferred_username) ||
			(typeof claims.email === 'string' && claims.email) ||
			undefined;
		const displayName =
			(typeof claims.name === 'string' && claims.name.length > 0 && claims.name) ||
			email ||
			sub;

		const role: Role = this.resolveRole(claims) ? 'administrator' : 'member';

		return {
			id: sub,
			role,
			displayName,
			...(email !== undefined ? { email: email.toLowerCase() } : {})
		};
	}

	/**
	 * Administrator when the `roles` App Role claim matches, OR when ANY identity
	 * address on the verified ID token is in the admin-email allowlist.
	 *
	 * Entra tokens vary in which claim carries the user's address: `preferred_username`
	 * is frequently the UPN, the `email` claim is often absent unless configured as
	 * an optional claim, and some tenants emit an `emails` array. Matching the
	 * allowlist against only one derived value misses when the admin listed a
	 * different-but-valid form of their address. So we test the allowlist against
	 * every present candidate (preferred_username, email, upn, emails[]). All
	 * candidates come from the already signature-verified ID token.
	 */
	private resolveRole(claims: EntraIdTokenClaims): boolean {
		if (Array.isArray(claims.roles) && claims.roles.some((r) => this.adminRoles.has(r))) {
			return true;
		}

		const candidates: string[] = [];
		if (typeof claims.preferred_username === 'string') candidates.push(claims.preferred_username);
		if (typeof claims.email === 'string') candidates.push(claims.email);
		if (typeof claims.upn === 'string') candidates.push(claims.upn);
		if (Array.isArray(claims.emails)) {
			for (const e of claims.emails) if (typeof e === 'string') candidates.push(e);
		}

		return candidates.some((c) => this.adminAllowlist.has(c.trim().toLowerCase()));
	}
}

/**
 * Default token-endpoint call: POST the form body and return the `id_token` on a
 * 2xx response. Any network error or non-2xx status maps to `unavailable` so
 * complete() can surface Req 11.5 without throwing.
 */
async function defaultTokenEndpointFetch(input: {
	tokenUrl: string;
	body: URLSearchParams;
}): Promise<TokenExchangeResult> {
	try {
		const res = await fetch(input.tokenUrl, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: input.body.toString()
		});
		if (!res.ok) {
			return { kind: 'unavailable' };
		}
		const json = (await res.json()) as { id_token?: unknown };
		if (typeof json.id_token !== 'string' || json.id_token.length === 0) {
			// A 2xx without an id_token is a malformed exchange; treat as unavailable
			// so the member can retry rather than being told their identity failed.
			return { kind: 'unavailable' };
		}
		return { kind: 'ok', idToken: json.id_token };
	} catch {
		return { kind: 'unavailable' };
	}
}
