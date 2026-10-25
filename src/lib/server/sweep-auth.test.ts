// src/lib/server/sweep-auth.test.ts
//
// Task 14 — unit + property tests for the cron-sweep authorization decision
// (Requirements 4.4 / 4.5 — the endpoint that triggers the expiry sweep must be
// cron-secured). The decision is a pure function, so it is testable here without
// the SvelteKit build that resolves `$app/env/private` in the endpoint itself.
//
// The contract under test:
//   - No configured secret (undefined / null / '')         -> NOT authorized.
//   - Missing / non-Bearer / empty-token Authorization      -> NOT authorized.
//   - Bearer token that does not match the secret           -> NOT authorized.
//   - Bearer token exactly equal to the configured secret   -> authorized.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { authorizeSweep, isAuthorizedSweep } from './sweep-auth';

const SECRET = 'super-secret-cron-token-123';

describe('authorizeSweep — no secret configured (Req: refuse open sweep)', () => {
	it('refuses with no_secret_configured when secret is undefined', () => {
		const decision = authorizeSweep(`Bearer ${SECRET}`, undefined);
		expect(decision).toEqual({ authorized: false, reason: 'no_secret_configured' });
	});

	it('refuses when secret is null', () => {
		const decision = authorizeSweep(`Bearer ${SECRET}`, null);
		expect(decision).toEqual({ authorized: false, reason: 'no_secret_configured' });
	});

	it('refuses when secret is an empty string', () => {
		const decision = authorizeSweep(`Bearer ${SECRET}`, '');
		expect(decision).toEqual({ authorized: false, reason: 'no_secret_configured' });
	});

	it('refuses even with a matching empty bearer token (never run unauthenticated)', () => {
		// Both empty: must still refuse because the server has no secret.
		expect(isAuthorizedSweep('Bearer ', '')).toBe(false);
	});
});

describe('authorizeSweep — missing or malformed header (Req: 401)', () => {
	it('refuses a null header', () => {
		const decision = authorizeSweep(null, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});

	it('refuses an undefined header', () => {
		const decision = authorizeSweep(undefined, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});

	it('refuses an empty header', () => {
		const decision = authorizeSweep('', SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});

	it('refuses a non-Bearer scheme even if it carries the secret', () => {
		const decision = authorizeSweep(`Basic ${SECRET}`, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});

	it('refuses a Bearer header with an empty token', () => {
		const decision = authorizeSweep('Bearer ', SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});

	it('is case-sensitive on the Bearer prefix', () => {
		const decision = authorizeSweep(`bearer ${SECRET}`, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'missing_or_malformed_header' });
	});
});

describe('authorizeSweep — token mismatch (Req: 401)', () => {
	it('refuses a wrong token', () => {
		const decision = authorizeSweep('Bearer not-the-secret', SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'token_mismatch' });
	});

	it('refuses a token that is a prefix of the secret', () => {
		const decision = authorizeSweep(`Bearer ${SECRET.slice(0, -1)}`, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'token_mismatch' });
	});

	it('refuses a token with trailing whitespace (exact match required)', () => {
		const decision = authorizeSweep(`Bearer ${SECRET} `, SECRET);
		expect(decision).toEqual({ authorized: false, reason: 'token_mismatch' });
	});
});

describe('authorizeSweep — authorized', () => {
	it('authorizes an exact Bearer match', () => {
		const decision = authorizeSweep(`Bearer ${SECRET}`, SECRET);
		expect(decision).toEqual({ authorized: true });
	});

	it('isAuthorizedSweep returns true for an exact match', () => {
		expect(isAuthorizedSweep(`Bearer ${SECRET}`, SECRET)).toBe(true);
	});
});

describe('authorizeSweep — properties', () => {
	// The correct Bearer header authorizes for any non-empty secret.
	it('authorizes exactly when the Bearer token equals the configured secret', () => {
		fc.assert(
			fc.property(fc.string({ minLength: 1 }), (secret) => {
				expect(isAuthorizedSweep(`Bearer ${secret}`, secret)).toBe(true);
			})
		);
	});

	// Any token different from the secret is rejected (for a non-empty secret).
	it('rejects every Bearer token that differs from the secret', () => {
		fc.assert(
			fc.property(
				fc.string({ minLength: 1 }),
				fc.string(),
				(secret, token) => {
					fc.pre(token !== secret);
					expect(isAuthorizedSweep(`Bearer ${token}`, secret)).toBe(false);
				}
			)
		);
	});

	// No header value can ever authorize when the server has no secret.
	it('never authorizes when no secret is configured', () => {
		fc.assert(
			fc.property(
				fc.option(fc.string(), { nil: null }),
				fc.constantFrom<undefined | null | ''>(undefined, null, ''),
				(header, emptySecret) => {
					expect(isAuthorizedSweep(header, emptySecret)).toBe(false);
				}
			)
		);
	});
});
