// src/routes/admin/admin-authz.test.ts
//
// Task 26 — server-side authorization on an admin operation (Requirement 14.4).
//
// This exercises the defense-in-depth `requireAdmin` guard wired into a real
// admin handler (the socials `create` action and the admin index `load`) by
// invoking the handler directly with a minimal RequestEvent. Because the guard
// runs at the TOP of the handler — before any service/DB call — an
// unauthenticated or non-admin request is rejected WITHOUT touching the
// database, so these assertions need no DB.
//
//   - no session  -> the action throws a 303 redirect to /auth/login (Req 14.2)
//   - non-admin    -> the action throws a 403 error, no create performed (Req 14.3/14.4)
//
// We assert on the THROWN object (status/location), matching the logout test.

import { describe, it, expect } from 'vitest';
import { actions } from './socials/+page.server';
import { load as adminIndexLoad } from './+page.server';
import type { Session } from '../../lib/server/auth';

const memberSession: Session = {
	id: 'member-1',
	email: 'member@example.com',
	displayName: 'Member User',
	role: 'member'
};

/** Build a minimal RequestEvent the create action reads (locals, url, request). */
function makeActionEvent(session: Session | null) {
	return {
		locals: { session },
		url: new URL('http://localhost/admin/socials'),
		// requireAdmin runs before formData is touched, so this is never read for
		// the rejection paths — but provide it so the shape is complete.
		request: new Request('http://localhost/admin/socials', { method: 'POST' })
	} as unknown as Parameters<(typeof actions)['create']>[0];
}

function makeLoadEvent(session: Session | null) {
	return {
		locals: { session },
		url: new URL('http://localhost/admin')
	} as unknown as Parameters<typeof adminIndexLoad>[0];
}

describe('admin socials create action authorization (Req 14.4)', () => {
	it('rejects an unauthenticated request with a 303 redirect to login', async () => {
		let thrown: unknown;
		try {
			await actions.create(makeActionEvent(null));
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 303 });
		expect((thrown as { location: string }).location.startsWith('/auth/login')).toBe(true);
	});

	it('rejects a signed-in non-admin with a 403 (no social created)', async () => {
		let thrown: unknown;
		try {
			await actions.create(makeActionEvent(memberSession));
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 403 });
	});
});

describe('admin index load authorization (Req 14.1)', () => {
	it('rejects a signed-in non-admin with a 403', async () => {
		let thrown: unknown;
		try {
			await adminIndexLoad(makeLoadEvent(memberSession));
		} catch (e) {
			thrown = e;
		}

		expect(thrown).toMatchObject({ status: 403 });
	});
});
