// src/lib/server/auth/session.test.ts
//
// Task 19.2 — unit tests for the session round-trip (Requirements 12.1, 12.4).
//
// The session is a stateless, signed cookie. These tests inject a test secret
// (so they do not depend on `SESSION_SECRET` from `$app/env/private`) and use a
// `Map`-backed `SessionCookies` stub that captures the written value, so the
// whole round-trip is exercised without a browser or a server.
//
// Contract under test:
//   - setSession writes a cookie; getSession reads it back and returns the same
//     principal identity (id / email / displayName / role);
//   - a tampered token yields null (signature check);
//   - an expired token yields null (expiry check);
//   - verifying with a different secret yields null (signature check);
//   - clearSession deletes the cookie.

import { describe, it, expect } from 'vitest';
import {
	setSession,
	getSession,
	clearSession,
	SESSION_COOKIE,
	type SessionCookies
} from './session';
import type { AuthenticatedPrincipal } from './provider';

const SECRET = 'unit-test-session-secret-abc-123';

const principal: AuthenticatedPrincipal = {
	id: 'swimmer-sub-id',
	role: 'member',
	displayName: 'Swimmer Example',
	email: 'swimmer@example.com'
};

/** A SessionCookies stub backed by a Map that captures set/delete calls. */
function makeCookies(initial: Record<string, string> = {}) {
	const store = new Map(Object.entries(initial));
	const setCalls: { name: string; value: string; opts: Record<string, unknown> }[] = [];
	const deleted: string[] = [];
	const cookies: SessionCookies = {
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

describe('session round-trip (Req 12.1/12.4)', () => {
	it('setSession writes a signed cookie with the expected attributes', async () => {
		const { cookies, setCalls, store } = makeCookies();

		await setSession(cookies, principal, { secret: SECRET });

		expect(setCalls).toHaveLength(1);
		expect(setCalls[0].name).toBe(SESSION_COOKIE);
		expect(setCalls[0].opts).toMatchObject({
			httpOnly: true,
			sameSite: 'lax',
			path: '/',
			maxAge: 7 * 24 * 60 * 60
		});
		// A non-empty token was stored.
		expect(typeof store.get(SESSION_COOKIE)).toBe('string');
		expect((store.get(SESSION_COOKIE) ?? '').length).toBeGreaterThan(0);
	});

	it('getSession reads back the same principal identity', async () => {
		const { cookies } = makeCookies();

		await setSession(cookies, principal, { secret: SECRET });
		const session = await getSession(cookies, { secret: SECRET });

		expect(session).toEqual({
			id: principal.id,
			email: principal.email,
			displayName: principal.displayName,
			role: principal.role
		});
	});

	it('round-trips a principal without an email (email omitted)', async () => {
		const noEmail: AuthenticatedPrincipal = {
			id: 'admin-sub',
			role: 'administrator',
			displayName: 'Admin'
		};
		const { cookies } = makeCookies();

		await setSession(cookies, noEmail, { secret: SECRET });
		const session = await getSession(cookies, { secret: SECRET });

		expect(session).toEqual({
			id: 'admin-sub',
			displayName: 'Admin',
			role: 'administrator'
		});
	});
});

describe('session verification failures yield null (Req 12.4)', () => {
	it('returns null when the cookie is absent', async () => {
		const { cookies } = makeCookies();
		const session = await getSession(cookies, { secret: SECRET });
		expect(session).toBeNull();
	});

	it('returns null for a tampered token', async () => {
		const { cookies, store } = makeCookies();
		await setSession(cookies, principal, { secret: SECRET });

		// Mutate one character of the stored token.
		const token = store.get(SESSION_COOKIE) ?? '';
		const idx = Math.floor(token.length / 2);
		const swapped = token[idx] === 'a' ? 'b' : 'a';
		const tampered = token.slice(0, idx) + swapped + token.slice(idx + 1);
		store.set(SESSION_COOKIE, tampered);

		const session = await getSession(cookies, { secret: SECRET });
		expect(session).toBeNull();
	});

	it('returns null for an expired token', async () => {
		const { cookies } = makeCookies();
		// Expire immediately (maxAge in the past).
		await setSession(cookies, principal, { secret: SECRET, maxAgeSeconds: -10 });

		const session = await getSession(cookies, { secret: SECRET });
		expect(session).toBeNull();
	});

	it('returns null when verified with a different secret', async () => {
		const { cookies } = makeCookies();
		await setSession(cookies, principal, { secret: SECRET });

		const session = await getSession(cookies, { secret: 'a-completely-different-secret' });
		expect(session).toBeNull();
	});

	it('returns null when no secret is configured', async () => {
		const { cookies } = makeCookies();
		await setSession(cookies, principal, { secret: SECRET });

		const session = await getSession(cookies, { secret: '' });
		expect(session).toBeNull();
	});
});

describe('setSession without a secret throws (Req 12.4)', () => {
	it('throws a clear error rather than minting an unsigned session', async () => {
		const { cookies } = makeCookies();
		await expect(setSession(cookies, principal, { secret: '' })).rejects.toThrow(
			/SESSION_SECRET/
		);
	});
});

describe('clearSession (Req 12.5)', () => {
	it('deletes the session cookie', async () => {
		const { cookies, store, deleted } = makeCookies();
		await setSession(cookies, principal, { secret: SECRET });
		expect(store.has(SESSION_COOKIE)).toBe(true);

		clearSession(cookies);

		expect(deleted).toContain(SESSION_COOKIE);
		expect(store.has(SESSION_COOKIE)).toBe(false);
	});
});
