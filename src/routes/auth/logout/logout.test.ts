// src/routes/auth/logout/logout.test.ts
//
// Task 22 — unit test for the sign-out action (Requirement 12.5).
//
// The action must (a) end the session by deleting the session cookie via the
// auth boundary (`clearSession` -> `cookies.delete(SESSION_COOKIE, ...)`) and
// (b) redirect home. SvelteKit's `redirect(status, location)` throws a Redirect
// object, so we assert the action throws with the expected status/location.
//
// We invoke the action handler directly with a minimal `cookies` stub that
// captures deletes — no browser or server needed.

import { describe, it, expect } from 'vitest';
import { actions } from './+page.server';
import { SESSION_COOKIE } from '../../../lib/server/auth';

/** A cookies stub that records which cookies were deleted. */
function makeCookies() {
	const deleted: { name: string; path: string | undefined }[] = [];
	const cookies = {
		get: () => undefined,
		set: () => {},
		delete: (name: string, opts: { path: string }) => {
			deleted.push({ name, path: opts.path });
		}
	};
	return { cookies, deleted };
}

/** Minimal RequestEvent shape the default action reads (`cookies`). */
function makeEvent(cookies: ReturnType<typeof makeCookies>['cookies']) {
	return { cookies } as unknown as Parameters<(typeof actions)['default']>[0];
}

describe('sign-out action (Req 12.5)', () => {
	it('clears the session cookie and redirects home', async () => {
		const { cookies, deleted } = makeCookies();

		let thrown: unknown;
		try {
			await actions.default(makeEvent(cookies));
		} catch (e) {
			thrown = e;
		}

		// The session cookie was deleted at the root path (clearSession).
		expect(deleted).toContainEqual({ name: SESSION_COOKIE, path: '/' });

		// A 303 redirect to home was issued (SvelteKit redirect throws).
		expect(thrown).toMatchObject({ status: 303, location: '/' });
	});
});
