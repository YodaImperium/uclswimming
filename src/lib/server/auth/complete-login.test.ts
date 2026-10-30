import { describe, it, expect, vi } from 'vitest';
import { completeLogin, type CookieAccessor } from './complete-login';
import { PENDING_CLAIM_COOKIE } from '../../../routes/e/[token]/pending-claim';
import type { AuthResult, AuthenticatedPrincipal } from './provider';
import type { ConfirmClaimResult } from '../services/claim-service';

/**
 * Unit tests for the shared post-authentication helper (Task 12,
 * Requirements 4.6, 6.1, 11.4, 11.5).
 *
 * The helper is the one place both the local sign-in form and the future Entra
 * callback decide what happens after an `AuthResult`:
 *  - success + a valid pending-claim cookie -> confirmClaim is called with the
 *    authenticated principal (binding it, Req 4.6/6.1) and a redirect is returned;
 *  - success with NO pending cookie -> no confirm, still a redirect;
 *  - failed -> withhold status, confirm NOTHING (Req 11.4);
 *  - unavailable -> surface the message, confirm nothing (Req 11.5).
 */

const principal: AuthenticatedPrincipal = {
	id: 'swimmer@example.com',
	role: 'member',
	displayName: 'swimmer@example.com',
	email: 'swimmer@example.com'
};

/** Injected session secret so setSession can mint a session without the env var. */
const TEST_SESSION_SECRET = 'test-session-secret-complete-login';

/** A stub cookies object backed by a plain map (get/set/delete). */
function makeCookies(initial: Record<string, string> = {}): CookieAccessor & {
	deleted: string[];
	set: (name: string, value: string) => void;
	store: Map<string, string>;
} {
	const store = new Map(Object.entries(initial));
	const deleted: string[] = [];
	return {
		get: (name: string) => store.get(name),
		set: (name: string, value: string) => {
			store.set(name, value);
		},
		delete: (name: string) => {
			store.delete(name);
			deleted.push(name);
		},
		deleted,
		store
	};
}

function pendingCookieValue(claimId: string, expiresAt = new Date(Date.now() + 60_000)): string {
	return JSON.stringify({ claimId, expiresAt: expiresAt.toISOString() });
}

describe('completeLogin — success with a valid pending claim (Req 4.6/6.1)', () => {
	it('confirms the reserved claim with the authenticated principal and redirects', async () => {
		const confirmClaim = vi
			.fn<(id: string, p: AuthenticatedPrincipal, now?: Date) => Promise<ConfirmClaimResult>>()
			.mockResolvedValue({ ok: true, claimId: 'claim-1' });
		const cookies = makeCookies({ [PENDING_CLAIM_COOKIE]: pendingCookieValue('claim-1') });

		const result: AuthResult = { kind: 'success', principal };
		const outcome = await completeLogin(result, cookies, {
			returnTo: '/e/token-abc',
			claimService: { confirmClaim },
			sessionSecret: TEST_SESSION_SECRET
		});

		expect(confirmClaim).toHaveBeenCalledTimes(1);
		expect(confirmClaim).toHaveBeenCalledWith('claim-1', principal, undefined);
		expect(outcome).toEqual({ status: 'redirect', location: '/e/token-abc', confirmed: true });
		// A session cookie is established on success (Req 12.4).
		expect(cookies.store.has('session')).toBe(true);
		// The pending cookie is cleared so it cannot be replayed.
		expect(cookies.deleted).toContain(PENDING_CLAIM_COOKIE);
	});

	it('still redirects (confirmed:false) when the reservation already expired', async () => {
		const confirmClaim = vi
			.fn<(id: string, p: AuthenticatedPrincipal, now?: Date) => Promise<ConfirmClaimResult>>()
			.mockResolvedValue({ ok: false, error: 'expired', message: 'expired' });
		const cookies = makeCookies({ [PENDING_CLAIM_COOKIE]: pendingCookieValue('claim-2') });

		const outcome = await completeLogin({ kind: 'success', principal }, cookies, {
			returnTo: '/e/token-xyz',
			claimService: { confirmClaim },
			sessionSecret: TEST_SESSION_SECRET
		});

		expect(confirmClaim).toHaveBeenCalledTimes(1);
		expect(outcome).toEqual({ status: 'redirect', location: '/e/token-xyz', confirmed: false });
		expect(cookies.deleted).toContain(PENDING_CLAIM_COOKIE);
	});
});

describe('completeLogin — success without a pending claim', () => {
	it('does not call confirmClaim and redirects to a safe returnTo', async () => {
		const confirmClaim = vi.fn();
		const cookies = makeCookies();

		const outcome = await completeLogin({ kind: 'success', principal }, cookies, {
			returnTo: '/e/token-abc',
			claimService: { confirmClaim },
			sessionSecret: TEST_SESSION_SECRET
		});

		expect(confirmClaim).not.toHaveBeenCalled();
		expect(outcome).toEqual({ status: 'redirect', location: '/e/token-abc', confirmed: false });
	});

	it('falls back to "/" for an unsafe (off-site) returnTo', async () => {
		const confirmClaim = vi.fn();
		const cookies = makeCookies();

		const outcome = await completeLogin({ kind: 'success', principal }, cookies, {
			returnTo: 'https://evil.example.com',
			claimService: { confirmClaim },
			sessionSecret: TEST_SESSION_SECRET
		});

		expect(outcome).toEqual({ status: 'redirect', location: '/', confirmed: false });
	});

	it('ignores a malformed pending-claim cookie (no confirm, redirect)', async () => {
		const confirmClaim = vi.fn();
		const cookies = makeCookies({ [PENDING_CLAIM_COOKIE]: 'not-json' });

		const outcome = await completeLogin({ kind: 'success', principal }, cookies, {
			returnTo: '/e/token-abc',
			claimService: { confirmClaim },
			sessionSecret: TEST_SESSION_SECRET
		});

		expect(confirmClaim).not.toHaveBeenCalled();
		expect(outcome.status).toBe('redirect');
	});
});

describe('completeLogin — failure withholds status (Req 11.4)', () => {
	it('returns a failed outcome and confirms nothing', async () => {
		const confirmClaim = vi.fn();
		const cookies = makeCookies({ [PENDING_CLAIM_COOKIE]: pendingCookieValue('claim-1') });

		const result: AuthResult = { kind: 'failed', message: 'Authentication was unsuccessful.' };
		const outcome = await completeLogin(result, cookies, {
			returnTo: '/e/token-abc',
			claimService: { confirmClaim }
		});

		expect(confirmClaim).not.toHaveBeenCalled();
		expect(outcome).toEqual({ status: 'failed', message: 'Authentication was unsuccessful.' });
		// The pending cookie is NOT cleared on failure (the member can retry).
		expect(cookies.deleted).not.toContain(PENDING_CLAIM_COOKIE);
	});
});

describe('completeLogin — provider unavailable (Req 11.5)', () => {
	it('returns an unavailable outcome and confirms nothing', async () => {
		const confirmClaim = vi.fn();
		const cookies = makeCookies({ [PENDING_CLAIM_COOKIE]: pendingCookieValue('claim-1') });

		const result: AuthResult = { kind: 'unavailable', message: 'Verification is temporarily unavailable.' };
		const outcome = await completeLogin(result, cookies, {
			returnTo: '/e/token-abc',
			claimService: { confirmClaim }
		});

		expect(confirmClaim).not.toHaveBeenCalled();
		expect(outcome).toEqual({
			status: 'unavailable',
			message: 'Verification is temporarily unavailable.'
		});
	});
});
