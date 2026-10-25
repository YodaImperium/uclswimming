// src/lib/server/auth/entra-provider.test.ts
//
// Task 21.3 — unit tests for EntraAuthProvider and the provider-selection
// policy, WITHOUT a live Entra tenant (Requirements 11.1–11.5).
//
// The provider exposes two constructor seams so the whole OIDC flow is testable
// hermetically (no network, no real JWKS):
//   - `tokenEndpointFetch` — stubs the code-for-token exchange;
//   - `verifyIdToken`      — stubs ID-token signature/claims verification,
//                            returning chosen claims (or throwing to simulate an
//                            invalid signature / wrong aud / wrong iss / expired).
//
// begin() persists a signed PKCE cookie that complete() reads back, so tests
// drive a realistic begin -> complete round-trip through a Map-backed cookie
// stub. The PKCE cookie is signed with an injected `pkceSecret` so the tests do
// not depend on `$app/env/private`.

import { describe, it, expect, vi } from 'vitest';
import {
	EntraAuthProvider,
	ENTRA_PKCE_COOKIE,
	entraEndpoints,
	type EntraConfig,
	type IdTokenVerify,
	type TokenEndpointFetch
} from './entra-provider';
import { chooseAuthProvider } from './index';
import { LocalAuthProvider } from './local-provider';
import type { AuthCookies } from './provider';

const PKCE_SECRET = 'entra-unit-test-pkce-secret-xyz-987';

const baseConfig: EntraConfig = {
	tenantId: 'tenant-123',
	clientId: 'client-abc',
	clientSecret: 'super-secret',
	redirectUri: 'https://app.example.com/auth/callback',
	pkceSecret: PKCE_SECRET
};

/** A Map-backed AuthCookies stub that records set/delete calls. */
function makeCookies(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const setCalls: { name: string; value: string; opts: Record<string, unknown> }[] = [];
	const deleted: string[] = [];
	const cookies: AuthCookies = {
		get: (name) => store.get(name),
		set: (name, value, opts) => {
			store.set(name, value);
			setCalls.push({ name, value, opts: opts as Record<string, unknown> });
		},
		delete: (name) => {
			store.delete(name);
			deleted.push(name);
		}
	};
	return { cookies, store, setCalls, deleted };
}

/** A token-endpoint stub that always returns a fixed id_token. */
const okTokenFetch = (idToken = 'fake.id.token'): TokenEndpointFetch =>
	vi.fn<TokenEndpointFetch>(async () => ({ kind: 'ok', idToken }));

/** A token-endpoint stub simulating Entra being unreachable / non-2xx. */
const unavailableTokenFetch = (): TokenEndpointFetch =>
	vi.fn<TokenEndpointFetch>(async () => ({ kind: 'unavailable' }));

/** A verify stub returning the given claims (merging in the issued nonce). */
const verifyReturning = (claims: Record<string, unknown>): IdTokenVerify =>
	vi.fn(async () => claims as Awaited<ReturnType<IdTokenVerify>>);

/** A verify stub that throws, simulating a signature/aud/iss/exp failure. */
const verifyThrowing = (): IdTokenVerify =>
	vi.fn(async () => {
		throw new Error('invalid token');
	});

/**
 * Drive a begin() to obtain the issued state+nonce, then run complete() with the
 * provided callback params and an injected verify. Returns everything a test
 * needs to assert on. The nonce issued in begin() is read from the stored PKCE
 * cookie so the verify stub can echo it back.
 */
async function roundTrip(options: {
	tokenEndpointFetch: TokenEndpointFetch;
	buildClaims?: (ctx: { nonce: string }) => Record<string, unknown>;
	verify?: IdTokenVerify;
	tamperCookie?: (store: Map<string, string>) => void;
	overrideState?: string;
	extraParams?: Record<string, string>;
	config?: EntraConfig;
}) {
	const { cookies, store, deleted } = makeCookies();
	// Build with a placeholder verify; we rebuild below once the nonce is known.
	const beginProvider = new EntraAuthProvider(options.config ?? baseConfig, {
		tokenEndpointFetch: options.tokenEndpointFetch,
		verifyIdToken: verifyReturning({})
	});

	const start = await beginProvider.begin({ returnTo: '/e/token-xyz', cookies });
	const authorizeUrl = new URL(start.redirectUrl ?? '');
	const issuedState = authorizeUrl.searchParams.get('state') ?? '';

	// Recover the issued nonce from the authorize URL (begin sets it there).
	const issuedNonce = authorizeUrl.searchParams.get('nonce') ?? '';

	if (options.tamperCookie) options.tamperCookie(store);

	const claims = options.buildClaims
		? options.buildClaims({ nonce: issuedNonce })
		: { sub: 'entra-sub-1', nonce: issuedNonce, name: 'Swimmer', email: 'swimmer@example.com' };

	const provider = new EntraAuthProvider(options.config ?? baseConfig, {
		tokenEndpointFetch: options.tokenEndpointFetch,
		verifyIdToken: options.verify ?? verifyReturning(claims)
	});

	const callbackParams: Record<string, string> = {
		code: 'auth-code-1',
		state: options.overrideState ?? issuedState,
		...options.extraParams
	};

	const result = await provider.complete({ callbackParams, cookies });
	return { result, start, authorizeUrl, issuedState, issuedNonce, store, deleted };
}

describe('EntraAuthProvider.begin — authorize URL + PKCE cookie (Req 11.2)', () => {
	it('returns an authorize URL with the expected OIDC/PKCE params and writes the PKCE cookie', async () => {
		const { cookies, setCalls, store } = makeCookies();
		const provider = new EntraAuthProvider(baseConfig, {
			tokenEndpointFetch: okTokenFetch(),
			verifyIdToken: verifyReturning({})
		});

		const start = await provider.begin({ returnTo: '/e/abc', cookies });

		expect(start.redirectUrl).toBeTruthy();
		const url = new URL(start.redirectUrl as string);
		const endpoints = entraEndpoints(baseConfig.tenantId);
		expect(`${url.origin}${url.pathname}`).toBe(endpoints.authorizeUrl);
		expect(url.searchParams.get('client_id')).toBe(baseConfig.clientId);
		expect(url.searchParams.get('redirect_uri')).toBe(baseConfig.redirectUri);
		expect(url.searchParams.get('response_type')).toBe('code');
		expect(url.searchParams.get('scope')).toBe('openid profile email');
		expect(url.searchParams.get('code_challenge_method')).toBe('S256');
		expect((url.searchParams.get('code_challenge') ?? '').length).toBeGreaterThan(0);
		expect((url.searchParams.get('state') ?? '').length).toBeGreaterThan(0);
		expect((url.searchParams.get('nonce') ?? '').length).toBeGreaterThan(0);
		// returnTo is NOT in the URL (carried in the signed cookie).
		expect(url.searchParams.get('returnTo')).toBeNull();

		// The PKCE cookie is written httpOnly / sameSite=lax and stored.
		const pkceSet = setCalls.find((c) => c.name === ENTRA_PKCE_COOKIE);
		expect(pkceSet).toBeTruthy();
		expect(pkceSet?.opts).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
		expect((store.get(ENTRA_PKCE_COOKIE) ?? '').length).toBeGreaterThan(0);
	});
});

describe('EntraAuthProvider.complete — role assignment (Req 11.2)', () => {
	it('assigns administrator from the roles App Role claim', async () => {
		const tokenFetch = okTokenFetch();
		const { result } = await roundTrip({
			tokenEndpointFetch: tokenFetch,
			buildClaims: ({ nonce }) => ({
				sub: 'admin-sub',
				nonce,
				name: 'Admin Person',
				email: 'someone@example.com',
				roles: ['Administrator']
			})
		});

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('administrator');
		expect(result.principal.id).toBe('admin-sub');
		expect(result.principal.displayName).toBe('Admin Person');
		expect(result.returnTo).toBe('/e/token-xyz');
		expect(tokenFetch).toHaveBeenCalledTimes(1);
	});

	it('assigns administrator from the admin-email allowlist when no role claim', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			config: { ...baseConfig, adminEmails: 'boss@example.com' },
			buildClaims: ({ nonce }) => ({
				sub: 'member-sub',
				nonce,
				name: 'Boss',
				email: 'BOSS@example.com'
			})
		});

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('administrator');
		expect(result.principal.email).toBe('boss@example.com');
	});

	it('assigns member when neither the roles claim nor the allowlist match', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			config: { ...baseConfig, adminEmails: 'boss@example.com' },
			buildClaims: ({ nonce }) => ({
				sub: 'member-sub',
				nonce,
				name: 'Member',
				preferred_username: 'member@example.com'
			})
		});

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('member');
		expect(result.principal.email).toBe('member@example.com');
	});
});

describe('EntraAuthProvider.complete — invalid token yields failed (Req 11.4)', () => {
	it('fails when ID-token verification throws (bad signature / wrong aud / wrong iss / expired)', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			verify: verifyThrowing()
		});
		expect(result.kind).toBe('failed');
	});

	it('fails when the nonce does not match the one issued in begin', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			buildClaims: () => ({ sub: 'sub-1', nonce: 'a-different-nonce', name: 'X' })
		});
		expect(result.kind).toBe('failed');
	});

	it('fails when the returned state does not match', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			overrideState: 'tampered-state'
		});
		expect(result.kind).toBe('failed');
	});

	it('fails when Entra returned an error on the authorize redirect', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			extraParams: { error: 'access_denied' }
		});
		expect(result.kind).toBe('failed');
	});

	it('fails when the ID token has no subject', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			buildClaims: ({ nonce }) => ({ nonce, name: 'No Sub' })
		});
		expect(result.kind).toBe('failed');
	});
});

describe('EntraAuthProvider.complete — token exchange failure yields unavailable (Req 11.5)', () => {
	it('returns unavailable when the token endpoint is unreachable / non-2xx', async () => {
		const verify = verifyThrowing();
		const { result } = await roundTrip({
			tokenEndpointFetch: unavailableTokenFetch(),
			verify
		});
		expect(result.kind).toBe('unavailable');
		// The ID token is never verified when the exchange itself failed.
		expect(verify).not.toHaveBeenCalled();
	});
});

describe('EntraAuthProvider.complete — PKCE cookie missing/tampered yields failed', () => {
	it('fails when the PKCE cookie is absent at complete()', async () => {
		const provider = new EntraAuthProvider(baseConfig, {
			tokenEndpointFetch: okTokenFetch(),
			verifyIdToken: verifyReturning({ sub: 's', nonce: 'n' })
		});
		const { cookies, deleted } = makeCookies();
		const result = await provider.complete({
			callbackParams: { code: 'c', state: 's' },
			cookies
		});
		expect(result.kind).toBe('failed');
		// It still attempts to clear the (absent) cookie.
		expect(deleted).toContain(ENTRA_PKCE_COOKIE);
	});

	it('fails when the PKCE cookie is tampered', async () => {
		const { result } = await roundTrip({
			tokenEndpointFetch: okTokenFetch(),
			tamperCookie: (store) => {
				const token = store.get(ENTRA_PKCE_COOKIE) ?? '';
				const idx = Math.floor(token.length / 2);
				const swapped = token[idx] === 'a' ? 'b' : 'a';
				store.set(ENTRA_PKCE_COOKIE, token.slice(0, idx) + swapped + token.slice(idx + 1));
			}
		});
		expect(result.kind).toBe('failed');
	});

	it('clears the PKCE cookie after a successful complete (single-use)', async () => {
		const { deleted } = await roundTrip({ tokenEndpointFetch: okTokenFetch() });
		expect(deleted).toContain(ENTRA_PKCE_COOKIE);
	});
});

describe('chooseAuthProvider — provider selection (Req 11.1, 11.3)', () => {
	const entraEnv = {
		ENTRA_TENANT_ID: 't',
		ENTRA_CLIENT_ID: 'c',
		ENTRA_CLIENT_SECRET: 's',
		ENTRA_REDIRECT_URI: 'https://app.example.com/auth/callback'
	};

	it('selects Entra when AUTH_PROVIDER=entra', () => {
		const provider = chooseAuthProvider({ AUTH_PROVIDER: 'entra', ...entraEnv });
		expect(provider).toBeInstanceOf(EntraAuthProvider);
	});

	it('selects Entra when all ENTRA_* vars are present and AUTH_PROVIDER is unset', () => {
		const provider = chooseAuthProvider({ ...entraEnv });
		expect(provider).toBeInstanceOf(EntraAuthProvider);
	});

	it('selects Local when AUTH_PROVIDER=local even if ENTRA_* vars are present', () => {
		const provider = chooseAuthProvider({ AUTH_PROVIDER: 'local', ...entraEnv });
		expect(provider).toBeInstanceOf(LocalAuthProvider);
	});

	it('selects Local when Entra is not configured and nothing is forced', () => {
		const provider = chooseAuthProvider({});
		expect(provider).toBeInstanceOf(LocalAuthProvider);
	});

	it('selects Local when ENTRA_* vars are only partially present', () => {
		const provider = chooseAuthProvider({ ENTRA_TENANT_ID: 't', ENTRA_CLIENT_ID: 'c' });
		expect(provider).toBeInstanceOf(LocalAuthProvider);
	});
});
