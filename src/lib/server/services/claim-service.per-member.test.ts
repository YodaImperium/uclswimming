// src/lib/server/services/claim-service.per-member.test.ts
//
// Task 18.3 — the one-active-claim-per-member-per-event invariant (Requirement
// 13), against REAL PostgreSQL (not a mock). The guarantee depends on the
// `one_active_claim_per_swim_per_member` partial unique index plus the
// confirm-time transaction, so these MUST run with genuinely overlapping
// transactions on a real database.
//
// Feature: lane-signups
//   Property 21: One active claim per member per event under concurrency
//   Property 22: Authenticated duplicate claim is rejected
//   Property 23: Confirming a duplicating fast-claim is rejected and the
//                existing claim is retained
//   Property 24: A released or expired claim frees the member to claim again
//
// A DEDICATED postgres.js pool (max >= k) is used for the concurrency property so
// all k transactions can run at once — otherwise connection pooling would
// serialize them and the race would not be real (mirrors the capacity-invariant
// concurrency test).

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import { ClaimService, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import type { AuthenticatedPrincipal } from '../auth/provider';
import * as schema from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;
const MAX_K = 12;

const DATABASE_URL = process.env.DATABASE_URL as string;

/** A stable real-identity for one member (same id across concurrent attempts). */
function memberIdentity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `member-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

function principalFrom(identity: ClaimIdentity): AuthenticatedPrincipal {
	return {
		id: identity.memberId,
		role: 'member',
		displayName: identity.memberDisplay,
		email: `${identity.memberId}@example.test`
	};
}

describe.skipIf(!hasRealDb)('ClaimService one-per-event invariant (real PostgreSQL)', () => {
	let sql: postgres.Sql; // schema-rebuild + truncation + assertion client
	let poolClient: postgres.Sql; // dedicated pool for the ClaimService under test
	let events: EventService;
	let claims: ClaimService;

	beforeAll(async () => {
		sql = await rebuildSchema();
		poolClient = postgres(DATABASE_URL, { max: MAX_K + 4, onnotice: () => {} });
		const poolDb = drizzle(poolClient, { schema });
		events = new EventService(poolDb);
		claims = new ClaimService(poolDb);
	}, 60_000);

	afterAll(async () => {
		if (poolClient) await poolClient.end({ timeout: 5 });
		if (sql) await sql.end({ timeout: 5 });
	});

	/**
	 * Seed one OPEN event with a single lane wide enough that distinct lanes/spots
	 * are available for every attempt — so the ONLY thing that can reject a second
	 * claim is the per-member rule, not a lack of spots.
	 */
	async function seedOpenSwim(
		spotCount: number
	): Promise<{ swimId: string; laneId: string }> {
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

	/** Count ACTIVE claims (reserved-unexpired or confirmed) for a member in an event. */
	async function activeMemberClaims(swimId: string, memberId: string, now: Date): Promise<number> {
		const rows = await poolClient<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where swim_id = ${swimId}
			  and member_id = ${memberId}
			  and status in ('reserved','confirmed')
			  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
		`;
		return Number(rows[0].n);
	}

	// Feature: lane-signups, Property 21: k genuinely concurrent real-identity
	// claims for the SAME member across spots of ONE open event yield exactly one
	// active claim and k-1 already_claimed; the member's active-claim count never
	// exceeds 1.
	// Validates: Requirements 13.1, 13.3
	it('Property 21: one active claim per member per event under concurrency', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 2, max: MAX_K }), async (k) => {
				await truncateAll(sql);
				const now = new Date();
				// Plenty of spots so spot scarcity can never be the reason for rejection.
				const { swimId, laneId } = await seedOpenSwim(k + 2);
				const identity = memberIdentity();

				// Fire k claims GENUINELY concurrently for the SAME member identity.
				const attempts = Array.from({ length: k }, () =>
					claims.fastClaim(swimId, laneId, identity, now)
				);
				const results = await Promise.all(attempts);

				const successes = results.filter((r) => r.ok);
				const rejections = results.filter((r) => !r.ok);

				// Exactly one winner; every loser is already_claimed (not spot_taken:
				// there were spare spots, so only the per-member rule can reject).
				expect(successes).toHaveLength(1);
				expect(rejections).toHaveLength(k - 1);
				for (const r of rejections) {
					if (r.ok) continue;
					expect(r.error).toBe('already_claimed');
				}

				// The member holds exactly one active claim in the event.
				expect(await activeMemberClaims(swimId, identity.memberId, now)).toBe(1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 22: a member with an existing active claim
	// who claims again (real identity) gets already_claimed and their original
	// claim is unchanged.
	// Validates: Requirements 13.2
	it('Property 22: authenticated duplicate claim is rejected', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 2, max: 6 }), async (spots) => {
				await truncateAll(sql);
				const now = new Date();
				const { swimId, laneId } = await seedOpenSwim(spots);
				const identity = memberIdentity();

				const first = await claims.fastClaim(swimId, laneId, identity, now);
				expect(first.ok).toBe(true);
				if (!first.ok) return;

				const second = await claims.fastClaim(swimId, laneId, identity, now);
				expect(second.ok).toBe(false);
				if (second.ok) return;
				expect(second.error).toBe('already_claimed');

				// The original claim is unchanged: still the same reserved row.
				const [row] = await poolClient<{ id: string; status: string }[]>`
					select id, status from claim where id = ${first.claimId}
				`;
				expect(row.status).toBe('reserved');
				// Exactly one active claim for the member.
				expect(await activeMemberClaims(swimId, identity.memberId, now)).toBe(1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 23: a member M already holds an active
	// (confirmed) claim; a SECOND provisional fast-claim (random member_id) is then
	// confirmed with M's principal. confirmClaim returns already_claimed, the
	// second claim becomes 'released', and M's original claim remains active.
	// Validates: Requirements 13.4
	it('Property 23: confirming a duplicating fast-claim is rejected and the existing claim is retained', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 2, max: 6 }), async (spots) => {
				await truncateAll(sql);
				const now = new Date();
				const { swimId, laneId } = await seedOpenSwim(spots);

				const member = memberIdentity();
				const principal = principalFrom(member);

				// M's existing active claim: reserve with M's real identity, then confirm
				// so it is a 'confirmed' active claim bound to M.
				const existing = await claims.fastClaim(swimId, laneId, member, now);
				expect(existing.ok).toBe(true);
				if (!existing.ok) return;
				const confirmedExisting = await claims.confirmClaim(existing.claimId, principal, now);
				expect(confirmedExisting.ok).toBe(true);

				// A SECOND provisional fast-claim (random member id, pre-auth).
				const provisional = await claims.fastClaim(swimId, laneId, memberIdentity(), now);
				expect(provisional.ok).toBe(true);
				if (!provisional.ok) return;

				// Confirming the provisional claim with M's principal would duplicate M's
				// active claim -> rejected, the provisional claim is released.
				const confirm = await claims.confirmClaim(provisional.claimId, principal, now);
				expect(confirm.ok).toBe(false);
				if (confirm.ok) return;
				expect(confirm.error).toBe('already_claimed');

				const [second] = await poolClient<{ status: string }[]>`
					select status from claim where id = ${provisional.claimId}
				`;
				expect(second.status).toBe('released');

				// M's original claim remains active (confirmed), and M still holds
				// exactly one active claim.
				const [first] = await poolClient<{ status: string }[]>`
					select status from claim where id = ${existing.claimId}
				`;
				expect(first.status).toBe('confirmed');
				expect(await activeMemberClaims(swimId, member.memberId, now)).toBe(1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 24: after M's active claim is released (or
	// expires + lazy), M can fastClaim again successfully.
	// Validates: Requirements 13.5
	it('Property 24: a released or expired claim frees the member to claim again', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 2, max: 6 }),
				fc.boolean(), // false => release path; true => expiry (lazy) path
				async (spots, viaExpiry) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenSwim(spots);
					const identity = memberIdentity();

					const first = await claims.fastClaim(swimId, laneId, identity, now);
					expect(first.ok).toBe(true);
					if (!first.ok) return;

					let claimClock = now;
					if (viaExpiry) {
						// Let the reservation expire; the lazy-expiry rule frees it the
						// instant the 3-minute window passes — no sweep required.
						claimClock = new Date(first.expiresAt.getTime() + 1_000);
					} else {
						// Explicitly release the member's active claim.
						await poolClient`update claim set status = 'released' where id = ${first.claimId}`;
					}

					// The member is now free to claim again in the same event.
					const second = await claims.fastClaim(swimId, laneId, identity, claimClock);
					expect(second.ok).toBe(true);
					if (!second.ok) return;

					// Exactly one active claim for the member at the claim clock.
					expect(await activeMemberClaims(swimId, identity.memberId, claimClock)).toBe(1);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService one-per-event invariant (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
