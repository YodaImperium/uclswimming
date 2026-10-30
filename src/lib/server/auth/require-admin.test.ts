// src/lib/server/auth/require-admin.test.ts
//
// Task 26 — unit tests for the administrator authorization gate (Requirement 14).
//
// Two testable pieces, no browser or DB needed:
//   - `adminGateDecision(pathname, session)`: the pure path-match + role policy
//     the `handle` hook delegates to. We assert redirect / forbidden / allow for
//     admin paths and that non-admin paths always allow.
//   - `requireAdmin(locals, pathname?)`: the defense-in-depth guard each admin
//     load/action calls. It throws a SvelteKit redirect (303) when unauthenticated
//     and a 403 error for a non-admin, and returns the Session for an admin. We
//     assert on the THROWN object (status/location), mirroring the logout test.

import { describe, it, expect } from 'vitest';
import { requireAdmin, adminGateDecision } from './require-admin';
import type { Session } from './session';

const adminSession: Session = {
	id: 'admin-1',
	email: 'admin@example.com',
	displayName: 'Admin User',
	role: 'administrator'
};

const memberSession: Session = {
	id: 'member-1',
	email: 'member@example.com',
	displayName: 'Member User',
	role: 'member'
};

/** Minimal `App.Locals` holder for the guard under test. */
function makeLocals(session: Session | null): App.Locals {
	return { session } as App.Locals;
}

describe('adminGateDecision (Req 14.1–14.3)', () => {
	it('redirects when an admin path has no session (Req 14.2)', () => {
		expect(adminGateDecision('/admin', null)).toBe('redirect');
		expect(adminGateDecision('/admin/events/new', null)).toBe('redirect');
	});

	it('forbids when an admin path has a non-admin session (Req 14.3)', () => {
		expect(adminGateDecision('/admin', memberSession)).toBe('forbidden');
		expect(adminGateDecision('/admin/socials', memberSession)).toBe('forbidden');
	});

	it('allows when an admin path has an administrator session (Req 14.1)', () => {
		expect(adminGateDecision('/admin', adminSession)).toBe('allow');
		expect(adminGateDecision('/admin/events/abc/share', adminSession)).toBe('allow');
	});

	it('always allows non-admin paths regardless of session', () => {
		expect(adminGateDecision('/', null)).toBe('allow');
		expect(adminGateDecision('/auth/login', null)).toBe('allow');
		expect(adminGateDecision('/auth/logout', memberSession)).toBe('allow');
		expect(adminGateDecision('/e/token-abc', null)).toBe('allow');
		// A path that merely starts with "admin" but is not under /admin.
		expect(adminGateDecision('/administrator-tips', null)).toBe('allow');
	});
});

describe('requireAdmin (Req 14.2/14.3)', () => {
	it('throws a 303 redirect to /auth/login (with returnTo) when no session', () => {
		let thrown: unknown;
		try {
			requireAdmin(makeLocals(null), '/admin/events/new');
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 303 });
		const location = (thrown as { location: string }).location;
		expect(location.startsWith('/auth/login')).toBe(true);
		expect(location).toContain('returnTo=');
	});

	it('redirects to bare /auth/login when no pathname is given', () => {
		let thrown: unknown;
		try {
			requireAdmin(makeLocals(null));
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 303, location: '/auth/login' });
	});

	it('throws a 403 error for a signed-in non-admin', () => {
		let thrown: unknown;
		try {
			requireAdmin(makeLocals(memberSession), '/admin');
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 403 });
	});

	it('returns the session (does not throw) for an administrator', () => {
		const result = requireAdmin(makeLocals(adminSession), '/admin');
		expect(result).toEqual(adminSession);
	});
});
