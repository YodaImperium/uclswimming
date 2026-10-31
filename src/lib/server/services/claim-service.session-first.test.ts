// src/lib/server/services/claim-service.session-first.test.ts
//
// Task 20.2 — session detection + identity binding for the session-first claim
// flow (Requirements 12.1, 12.2), against REAL PostgreSQL (not a mock). This is
// the service-level proof of the behavior the `/e/[token]` claim action wires
// together for a signed-in member:
//
//   1. getSession round-trips a valid signed session (Req 12.1 — a valid session
//      is DETECTED and maps back to the same member identity);
//   2. fastClaim with that member's REAL identity, immediately confirmed, binds
//      the session id/display to the claim (Req 12.2 — the claim records the
//      member's verified identity, NOT a provisional id);
//   3. a second claim by the SAME member returns `already_claimed` (Req 13.2),
//      proving the session identity — not a fresh provisional id — drives the
//      one-per-event rule on the session path.
//
// Feature: lane-signups
//   Property 25: A valid session is detected and binds the session identity to
//                the claim
//
// The session cookie is signed with an injected test secret and read back
// through a Map-backed SessionCookies stub, so detection is exercised exactly as
// the auth module performs it — without a browser or `$app/env/private`.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import { ClaimService } from './claim-service';
import { EventService } from './event-service';
import {
	setSession,
	getSession,
	type SessionCookies,
	type Session
} from '../auth/session';
import type { AuthenticatedPrincipal } from '../auth/provider';
import * as schema from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;
const SECRET = 'session-first-test-secret-0123456789';

const DATABASE_URL = process.env.DATABASE_URL as string;

/** A Map-backed SessionCookies stub (same shape used by the session unit test). */
function makeCookies(): SessionCookies {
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

/**
 * Establish a session for a principal and read it back through the auth module,
 * exactly as the `/e/[token]` load/action does — proving the valid session is
 * DETECTED (Req 12.1). Returns the detected Session.
 */
async function roundTripSession(principal: AuthenticatedPrincipal): Promise<Session | null> {
	const cookies = makeCookies();
	await setSession(cookies, principal, { secret: SECRET });
	return getSession(cookies, { secret: SECRET });
}

describe.skipIf(!hasRealDb)(
	'ClaimService session-first identity binding (real PostgreSQL)',
	() => {
		let sql: postgres.Sql;
		let poolClient: postgres.Sql;
		let events: EventService;
		let claims: ClaimService;

		beforeAll(async () => {
			sql = await rebuildSchema();
			poolClient = postgres(DATABASE_URL, { max: 6, onnotice: () => {} });
			const poolDb = drizzle(poolClient, { schema });
			events = new EventService(poolDb);
			claims = new ClaimService(poolDb);
		}, 60_000);

		afterAll(async () => {
			if (poolClient) await poolClient.end({ timeout: 5 });
			if (sql) await sql.end({ timeout: 5 });
		});

		/** Seed one OPEN event with a lane wide enough that spot scarcity is never the blocker. */
		async function seedOpenSwim(spotCount: number): Promise<{ swimId: string; laneId: string }> {
			const now = new Date();
			const swim = new Date(now.getTime() + 365 * 86_400_000);
			const swimDate = swim.toISOString().slice(0, 10);
			const week = await events.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error("seed week failed: " + JSON.stringify(week));
	const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error("seed swim failed: " + JSON.stringify(added));
	const swimId = added.swimId;
			const replaced = await events.replaceLaneConfiguration(swimId, [
				{ name: 'Lane A', spotCount }
			]);
			if (!replaced.ok) throw new Error('seed lane failed');
			const [l] = await poolClient`select id from lane where swim_id = ${swimId}`;
			return { swimId, laneId: (l as { id: string }).id };
		}

		// Feature: lane-signups, Property 25: a valid session is detected and binds
		// the session identity to the claim. For a signed-in member M, getSession
		// maps the cookie back to M; claiming + confirming on the session path records
		// M's verified identity (member_id/member_display == M), never a provisional
		// id; and a second claim by M returns already_claimed (Req 13.2).
		// Validates: Requirements 12.1, 12.2
		it('Property 25: a valid session is detected and binds the session identity to the claim', async () => {
			await fc.assert(
				fc.asyncProperty(
					fc.integer({ min: 2, max: 6 }),
					fc.string({ minLength: 1, maxLength: 40 }).filter((s) => s.trim().length > 0),
					async (spots, name) => {
						await truncateAll(sql);
						const now = new Date();
						const { swimId, laneId } = await seedOpenSwim(spots);

						// A verified member identity carried in a valid session.
						const principal: AuthenticatedPrincipal = {
							id: `member-${randomUUID()}`,
							role: 'member',
							displayName: name.trim(),
							email: `${randomUUID()}@example.test`
						};

						// (1) Req 12.1 — the valid session is DETECTED and maps back to M.
						const session = await roundTripSession(principal);
						expect(session).not.toBeNull();
						if (!session) return;
						expect(session.id).toBe(principal.id);
						expect(session.displayName).toBe(principal.displayName);
						expect(session.role).toBe(principal.role);

						// (2) Req 12.2 — session-first claim: claim with the REAL session
						// identity, then confirm immediately (what the action does for a
						// signed-in member).
						const claimed = await claims.fastClaim(swimId, laneId, {
							memberId: session.id,
							memberDisplay: session.displayName
						});
						expect(claimed.ok).toBe(true);
						if (!claimed.ok) return;

						const confirmed = await claims.confirmClaim(claimed.claimId, {
							id: session.id,
							role: session.role,
							displayName: session.displayName,
							email: session.email
						});
						expect(confirmed.ok).toBe(true);

						// The persisted claim carries M's VERIFIED identity, not a provisional
						// id, and is confirmed and active.
						const [row] = await poolClient<
							{ member_id: string; member_display: string; status: string }[]
						>`
							select member_id, member_display, status
							from claim where id = ${claimed.claimId}
						`;
						expect(row.member_id).toBe(session.id);
						expect(row.member_display).toBe(session.displayName);
						expect(row.status).toBe('confirmed');

						// (3) Req 13.2 — a second claim by the SAME member is rejected as
						// already_claimed (the session identity drives the one-per-event rule).
						const second = await claims.fastClaim(swimId, laneId, {
							memberId: session.id,
							memberDisplay: session.displayName
						});
						expect(second.ok).toBe(false);
						if (second.ok) return;
						expect(second.error).toBe('already_claimed');
					}
				),
				{ numRuns: NUM_RUNS }
			);
		});
	}
);

describe.skipIf(hasRealDb)(
	'ClaimService session-first identity binding (no database configured)',
	() => {
		it('skips DB-backed tests when no real database is configured', () => {
			expect(hasRealDb).toBe(false);
			console.info(skipReason);
		});
	}
);
