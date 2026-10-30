import { describe, it, expect, vi, afterEach } from 'vitest';
import { LocalAuthProvider } from './local-provider';
import { getAuthProvider } from './index';
import type { AuthProvider } from './provider';

/**
 * Auth boundary unit + structural tests (Task 4.1).
 *
 * Validates Requirement 11:
 *  - LocalAuthProvider.complete assigns member/administrator status locally
 *    (Req 11.2) with NO external network calls, returning `success` with a
 *    populated principal.
 *  - A missing/empty/invalid local credential yields `failed`, withholding
 *    status (Req 11.4).
 *  - It NEVER returns `unavailable` (it has no external dependency).
 *  - Callers depend only on the `AuthProvider` interface (Req 11.1/11.3),
 *    verified structurally via the `getAuthProvider()` factory.
 */

afterEach(() => {
	vi.restoreAllMocks();
});

/** A minimal AuthCookies stub backed by a Map (LocalAuthProvider ignores it). */
function makeCookies(): import('./provider').AuthCookies {
	const store = new Map<string, string>();
	return {
		get: (name) => store.get(name),
		set: (name, value) => {
			store.set(name, value);
		},
		delete: (name) => {
			store.delete(name);
		}
	};
}

const validCredential = { email: 'swimmer@example.com', sessionToken: 'local-session-123' };

describe('LocalAuthProvider.complete — role assignment (Req 11.2)', () => {
	it('assigns administrator for an allowlisted email', async () => {
		const provider = new LocalAuthProvider({
			adminEmails: 'admin@example.com, captain@example.com'
		});

		const result = await provider.complete({
			callbackParams: { email: 'admin@example.com', sessionToken: 'tok' }
		});

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('administrator');
		expect(result.principal.email).toBe('admin@example.com');
		expect(result.principal.id.length).toBeGreaterThan(0);
		expect(result.principal.displayName.length).toBeGreaterThan(0);
	});

	it('assigns member for an email not on the allowlist', async () => {
		const provider = new LocalAuthProvider({ adminEmails: 'admin@example.com' });

		const result = await provider.complete({ callbackParams: validCredential });

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('member');
		expect(result.principal.email).toBe('swimmer@example.com');
	});

	it('treats an empty/undefined allowlist defensively (everyone is a member)', async () => {
		const provider = new LocalAuthProvider({ adminEmails: '' });

		const result = await provider.complete({ callbackParams: validCredential });

		expect(result.kind).toBe('success');
		if (result.kind !== 'success') throw new Error('expected success');
		expect(result.principal.role).toBe('member');
	});
});

describe('LocalAuthProvider.complete — failure withholds status (Req 11.4)', () => {
	it('fails when the credential is entirely absent', async () => {
		const provider = new LocalAuthProvider({ adminEmails: 'admin@example.com' });

		const result = await provider.complete({ callbackParams: {} });

		expect(result.kind).toBe('failed');
		if (result.kind !== 'failed') throw new Error('expected failed');
		expect(result.message.length).toBeGreaterThan(0);
		// No principal / status is exposed on failure.
		expect(result).not.toHaveProperty('principal');
	});

	it('fails when the email is present but the session token is missing', async () => {
		const provider = new LocalAuthProvider();

		const result = await provider.complete({
			callbackParams: { email: 'swimmer@example.com' }
		});

		expect(result.kind).toBe('failed');
	});

	it('fails when credential fields are empty/whitespace', async () => {
		const provider = new LocalAuthProvider();

		const result = await provider.complete({
			callbackParams: { email: '   ', sessionToken: '   ' }
		});

		expect(result.kind).toBe('failed');
	});
});

describe('LocalAuthProvider — no external dependency (Req 11.2, 11.5)', () => {
	it('makes no network call and never returns unavailable on success', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const provider = new LocalAuthProvider({ adminEmails: 'admin@example.com' });

		const result = await provider.complete({ callbackParams: validCredential });

		expect(fetchSpy).not.toHaveBeenCalled();
		expect(result.kind).not.toBe('unavailable');
	});

	it('makes no network call and never returns unavailable on failure', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const provider = new LocalAuthProvider();

		const result = await provider.complete({ callbackParams: {} });

		expect(fetchSpy).not.toHaveBeenCalled();
		expect(result.kind).not.toBe('unavailable');
	});

	it('begin performs no external IdP redirect', async () => {
		const fetchSpy = vi.spyOn(globalThis, 'fetch');
		const provider = new LocalAuthProvider();

		const start = await provider.begin({ returnTo: '/e/some-token', cookies: makeCookies() });

		expect(fetchSpy).not.toHaveBeenCalled();
		expect(start.redirectUrl).toBeUndefined();
	});
});

describe('getAuthProvider() — callers depend only on the interface (Req 11.1/11.3)', () => {
	it('returns a value satisfying the AuthProvider interface', () => {
		const provider: AuthProvider = getAuthProvider();

		expect(typeof provider.begin).toBe('function');
		expect(typeof provider.complete).toBe('function');
	});
});
