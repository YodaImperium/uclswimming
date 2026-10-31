// src/routes/admin/events/[id]/signup-management-authz.test.ts
//
// Task 8.2 (admin-signup-management) — server-side authorization on the three
// new signup-management actions (removeClaim, addManualClaim, moveClaim) and the
// Admin_Event_View load (Requirement 1).
//
// This extends the existing admin authorization pattern (src/routes/admin/
// admin-authz.test.ts): invoke each handler directly with a minimal RequestEvent
// and assert on the THROWN object. Because `requireAdmin` runs at the TOP of each
// handler — before any formData read or service/DB call — the rejection paths
// need NO database:
//
//   - no session  -> the handler throws a 303 redirect to
//                    /auth/login?returnTo=<attempted> (Admin Req 1.2)
//   - non-admin    -> the handler throws a 403 forbidden (Admin Req 1.3)
//   - admin        -> the guard passes (the handler proceeds past authorization
//                    to the service rather than throwing 303/403) (Admin Req 1.1)
//   - load         -> the Admin_Event_View load stays gated identically
//                    (Admin Req 1.4)
//
// The admin-proceeds assertions (Req 1.1) need a real claim/event to exercise,
// so they run against real PostgreSQL (guarded by `hasRealDb`) and assert the
// action gets PAST the guard — never a 303/403. A no-DB environment still runs
// every rejection path, which is where the authorization boundary lives.

import { describe, it, expect } from 'vitest';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import { actions, load as adminEventLoad } from './+page.server';
import * as schema from '../../../../lib/server/db/schema';
import { EventService } from '../../../../lib/server/services/event-service';
import type { Session } from '../../../../lib/server/auth/session';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from '../../../../lib/server/services/test-db';

const EVENT_ID = '00000000-0000-0000-0000-0000000000aa';

const memberSession: Session = {
	id: 'member-1',
	email: 'member@example.com',
	displayName: 'Member User',
	role: 'member'
};

const adminSession: Session = {
	id: 'admin-1',
	email: 'admin@example.com',
	displayName: 'Admin User',
	role: 'administrator'
};

/**
 * Build a minimal RequestEvent an action reads (locals, url, request, params).
 * requireAdmin runs before `request.formData()` is touched on the rejection
 * paths, so the form body only matters when the admin guard passes.
 */
function makeActionEvent(
	session: Session | null,
	eventId: string = EVENT_ID,
	formBody: Record<string, string> = {}
) {
	const body = new URLSearchParams(formBody);
	const path = `/admin/events/${eventId}`;
	return {
		locals: { session },
		params: { id: eventId },
		url: new URL(`http://localhost${path}`),
		request: new Request(`http://localhost${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body
		})
	} as unknown as Parameters<(typeof actions)['removeClaim']>[0];
}

function makeLoadEvent(session: Session | null, eventId: string = EVENT_ID) {
	const path = `/admin/events/${eventId}`;
	return {
		locals: { session },
		params: { id: eventId },
		url: new URL(`http://localhost${path}`)
	} as unknown as Parameters<typeof adminEventLoad>[0];
}

/** Run a handler and capture whatever it throws (redirect/error objects). */
async function capture(run: () => unknown): Promise<unknown> {
	try {
		await run();
		return undefined;
	} catch (e) {
		return e;
	}
}

const actionNames = ['removeClaim', 'addManualClaim', 'moveClaim'] as const;

describe('admin signup-management action authorization (Admin Req 1.2, 1.3)', () => {
	for (const name of actionNames) {
		describe(`?/${name}`, () => {
			// Admin Req 1.2 — no valid session: redirect to authenticate, preserving
			// the originally requested location via returnTo. Operation not performed.
			it('rejects an unauthenticated request with a 303 redirect to login (returnTo preserved)', async () => {
				const thrown = await capture(() => actions[name](makeActionEvent(null)));

				expect(thrown).toMatchObject({ status: 303 });
				const location = (thrown as { location: string }).location;
				expect(location.startsWith('/auth/login')).toBe(true);
				// Req 1.2: the attempted location is preserved so the user returns to it.
				expect(location).toContain(
					`returnTo=${encodeURIComponent(`/admin/events/${EVENT_ID}`)}`
				);
			});

			// Admin Req 1.3 — valid session whose role is not administrator: forbidden.
			// Operation not performed.
			it('rejects a signed-in non-admin with a 403', async () => {
				const thrown = await capture(() => actions[name](makeActionEvent(memberSession)));

				expect(thrown).toMatchObject({ status: 403 });
			});
		});
	}
});

describe('Admin_Event_View load authorization (Admin Req 1.4)', () => {
	// Admin Req 1.4 — opening the Admin_Event_View (which reveals the claims on
	// each occupied spot) requires an administrator session.
	it('rejects an unauthenticated load with a 303 redirect to login', async () => {
		const thrown = await capture(() => adminEventLoad(makeLoadEvent(null)));

		expect(thrown).toMatchObject({ status: 303 });
		expect((thrown as { location: string }).location.startsWith('/auth/login')).toBe(true);
	});

	it('rejects a signed-in non-admin load with a 403', async () => {
		const thrown = await capture(() => adminEventLoad(makeLoadEvent(memberSession)));

		expect(thrown).toMatchObject({ status: 403 });
	});
});

// Admin Req 1.1 — with an administrator session the server AUTHORIZES the
// operation: each action proceeds PAST the guard to the service (it never throws
// a 303/403). This is exercised against a real event so the action runs its full
// body; a no-DB environment skips these (the rejection paths above are where the
// authorization boundary is enforced and need no DB).
describe.skipIf(!hasRealDb)('admin signup-management authorization — admin proceeds (Admin Req 1.1)', () => {
	/** Assert the thrown value (if any) is neither a 303 login redirect nor a 403. */
	function expectPastGuard(thrown: unknown) {
		if (thrown && typeof thrown === 'object' && 'status' in thrown) {
			const status = (thrown as { status: number }).status;
			const location = (thrown as { location?: string }).location;
			const isLoginRedirect = status === 303 && !!location && location.startsWith('/auth/login');
			expect(isLoginRedirect).toBe(false);
			expect(status).not.toBe(403);
		} else {
			// A returned fail(...)/data object also means the guard passed.
			expect(true).toBe(true);
		}
	}

	it('authorizes an admin for removeClaim, addManualClaim, and moveClaim', async () => {
		const sql = await rebuildSchema();
		try {
			await truncateAll(sql);
			const db = drizzle(sql, { schema });
			const events = new EventService(db);

			// Seed a real week + swim so the handlers exercise their full body under
			// an authorized admin session.
			const swimDate = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
			const week = await events.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
			expect(week.ok).toBe(true);
			if (!week.ok) return;
			const eventId = week.weekId;
			const addedSwim = await events.addSwim(eventId, { swimDate, swimTime: '18:00' });
			expect(addedSwim.ok).toBe(true);
			if (!addedSwim.ok) return;
			const swimId = addedSwim.swimId;

			const admin = await events.getWeekForAdmin(eventId);
			expect(admin.ok).toBe(true);
			if (!admin.ok) return;
			const [laneA, laneB] = admin.swims[0].lanes;

			// removeClaim with an absent claim: the guard passes, so the action
			// proceeds to the service, which returns not_found -> the action throws a
			// 404 (NOT a 303/403). Either way it is past the authorization boundary.
			const removeThrown = await capture(() =>
				actions.removeClaim(
					makeActionEvent(adminSession, eventId, { swimId, claimId: randomUUID() })
				)
			);
			expectPastGuard(removeThrown);

			// addManualClaim into a real lane: the authorized admin add succeeds and
			// the action throws a 303 redirect BACK to the week page (not to login).
			const addThrown = await capture(() =>
				actions.addManualClaim(
					makeActionEvent(adminSession, eventId, {
						swimId,
						laneId: laneA.laneId,
						displayName: 'Authorized Add'
					})
				)
			);
			expect(addThrown).toMatchObject({ status: 303, location: `/admin/events/${eventId}` });

			// moveClaim: load the freshly added claim and move it to the other lane.
			const afterAdd = await events.getWeekForAdmin(eventId);
			expect(afterAdd.ok).toBe(true);
			if (!afterAdd.ok) return;
			const occupied = afterAdd.swims[0].lanes
				.flatMap((l) => l.spots)
				.find((s) => s.claimId !== null);
			expect(occupied?.claimId).toBeTruthy();

			const moveThrown = await capture(() =>
				actions.moveClaim(
					makeActionEvent(adminSession, eventId, {
						swimId,
						claimId: occupied!.claimId as string,
						targetLaneId: laneB.laneId
					})
				)
			);
			expect(moveThrown).toMatchObject({ status: 303, location: `/admin/events/${eventId}` });

			// The Admin_Event_View load is authorized for an admin too (no throw).
			const loadThrown = await capture(() => adminEventLoad(makeLoadEvent(adminSession, eventId)));
			expectPastGuard(loadThrown);
		} finally {
			await sql.end({ timeout: 5 });
		}
	});
});

describe.skipIf(hasRealDb)('admin signup-management authorization (no database configured)', () => {
	it('skips the admin-proceeds flow when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
