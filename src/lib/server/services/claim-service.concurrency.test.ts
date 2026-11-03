// src/lib/server/services/claim-service.concurrency.test.ts
//
// Task 7.2 (HIGHEST PRIORITY) — the capacity-invariant property under REAL
// concurrency, against real PostgreSQL (not a mock).
//
// Feature: lane-signups
//   Property 1: Capacity invariant under concurrency
//
// For any lane with a configured spot count n, firing k genuinely concurrent
// fastClaim calls never lets the number of active claims exceed n; and when k
// attempts contend for a SINGLE free spot, exactly one succeeds and the other
// k-1 are rejected as spot_taken with no spot reserved on their behalf.
//
// The guarantee depends on `FOR UPDATE SKIP LOCKED` + the `one_active_claim_per_spot`
// partial unique index, so this MUST run against real PostgreSQL with genuinely
// overlapping transactions. We use a DEDICATED postgres.js pool whose `max` is
// large enough that all k transactions can run at once — otherwise connection
// pooling would serialize them and the race would not be real.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';
import { randomUUID } from 'node:crypto';
import { ClaimService, type ClaimIdentity } from './claim-service';
import { EventService } from './event-service';
import * as schema from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;
const MAX_K = 20;

function identity(): ClaimIdentity {
	const id = randomUUID();
	return { memberId: `m-${id}`, memberDisplay: `Member ${id.slice(0, 8)}` };
}

const DATABASE_URL = process.env.DATABASE_URL as string;

describe.skipIf(!hasRealDb)('ClaimService capacity invariant under concurrency (real PostgreSQL)', () => {
	let sql: postgres.Sql; // schema-rebuild + truncation client
	let poolClient: postgres.Sql; // dedicated pool for the ClaimService under test
	let events: EventService;
	let claims: ClaimService;

	beforeAll(async () => {
		sql = await rebuildSchema();
		// A pool large enough that every one of the k concurrent transactions gets
		// its own connection — this is what makes the race genuinely concurrent
		// rather than silently serialized by the pool.
		poolClient = postgres(DATABASE_URL, { max: MAX_K + 4, onnotice: () => {} });
		const poolDb = drizzle(poolClient, { schema });
		events = new EventService(poolDb);
		claims = new ClaimService(poolDb);
	}, 60_000);

	afterAll(async () => {
		if (poolClient) await poolClient.end({ timeout: 5 });
		if (sql) await sql.end({ timeout: 5 });
	});

	async function seedOpenLane(spotCount: number): Promise<{ swimId: string; laneId: string }> {
		const now = new Date();
		const swim = new Date(now.getTime() + 365 * 86_400_000);
		const swimDate = swim.toISOString().slice(0, 10);
		const week = await events.createWeek({
			releaseTime: new Date(now.getTime() - 60_000) // already open
		});
		if (!week.ok) throw new Error('seed week failed');
		const added = await events.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
		if (!added.ok) throw new Error('seed swim failed');
		const swimId = added.swimId;
		const replaced = await events.replaceLaneConfiguration(swimId, [
			{ name: 'Lane A', spotCount }
		]);
		if (!replaced.ok) throw new Error('seed lane failed');
		const [l] = await poolClient`select id from lane where swim_id = ${swimId}`;
		return { swimId, laneId: (l as { id: string }).id };
	}

	/** Count ACTIVE claims (reserved-unexpired or confirmed) for a lane right now. */
	async function activeClaimCount(laneId: string, now: Date): Promise<number> {
		const spotIds = (
			await poolClient<{ id: string }[]>`select id from spot where lane_id = ${laneId}`
		).map((r) => r.id);
		if (spotIds.length === 0) return 0;
		const rows = await poolClient<{ n: number }[]>`
			select count(*)::int as n
			from claim
			where spot_id in ${poolClient(spotIds)}
			  and status in ('reserved','confirmed')
			  and not (status = 'reserved' and expires_at <= ${now.toISOString()}::timestamptz)
		`;
		return Number(rows[0].n);
	}

	// Feature: lane-signups, Property 1 (single-spot contention): k genuinely
	// concurrent claims for the LAST (only) spot yield exactly one success and
	// k-1 spot_taken / lane_full rejections, with exactly one active claim after.
	it('Property 1: exactly one winner when k claims contend for the last spot', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 2, max: MAX_K }), async (k) => {
				await truncateAll(sql);
				const now = new Date();
				const { swimId, laneId } = await seedOpenLane(1);

				// Fire k claims GENUINELY concurrently: build all promises first, then
				// await them together so their transactions overlap in the database.
				const attempts = Array.from({ length: k }, () =>
					claims.fastClaim(swimId, laneId, identity(), now)
				);
				const results = await Promise.all(attempts);

				const successes = results.filter((r) => r.ok);
				const rejections = results.filter((r) => !r.ok);

				// Exactly one winner.
				expect(successes).toHaveLength(1);
				expect(rejections).toHaveLength(k - 1);

				// Every rejection is spot_taken or lane_full (no spot reserved).
				for (const r of rejections) {
					if (r.ok) continue;
					expect(['spot_taken', 'lane_full']).toContain(r.error);
				}

				// Exactly one active claim exists — the capacity invariant holds.
				expect(await activeClaimCount(laneId, now)).toBe(1);

				// Exactly one reserved claim row total for the lane.
				const spotIds = (
					await poolClient<{ id: string }[]>`select id from spot where lane_id = ${laneId}`
				).map((x) => x.id);
				const reservedRows = await poolClient<{ n: number }[]>`
					select count(*)::int as n from claim
					where spot_id in ${poolClient(spotIds)} and status = 'reserved'
				`;
				expect(Number(reservedRows[0].n)).toBe(1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 1 (general capacity invariant): across
	// randomized lane sizes n and attempt counts k, firing k concurrent claims
	// never produces more than min(n, k) active claims and never exceeds n.
	it('Property 1: active claims never exceed spot_count under concurrency', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.integer({ min: 1, max: 8 }), // lane spot_count n
				fc.integer({ min: 1, max: MAX_K }), // concurrent attempts k
				async (n, k) => {
					await truncateAll(sql);
					const now = new Date();
					const { swimId, laneId } = await seedOpenLane(n);

					const attempts = Array.from({ length: k }, () =>
						claims.fastClaim(swimId, laneId, identity(), now)
					);
					const results = await Promise.all(attempts);

					const successes = results.filter((r) => r.ok).length;

					// Successes equal exactly min(n, k): all free spots get taken, no more.
					expect(successes).toBe(Math.min(n, k));

					// The invariant: active claims never exceed the configured spot count.
					const active = await activeClaimCount(laneId, now);
					expect(active).toBe(Math.min(n, k));
					expect(active).toBeLessThanOrEqual(n);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('ClaimService concurrency (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
