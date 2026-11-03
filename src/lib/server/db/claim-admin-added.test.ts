// src/lib/server/db/claim-admin-added.test.ts
//
// Admin Signup Management — Task 1.3: constraint/migration test against real
// PostgreSQL for the additive `claim.admin_added` column and the (unchanged)
// capacity / per-member partial unique indexes.
//
// This follows the same guard + schema-rebuild pattern as schema.test.ts and
// the service-layer tests: it rebuilds the public schema by applying every
// drizzle/*.sql migration (so the 0002 `ADD COLUMN admin_added` migration is
// exercised exactly as it would be in a real deployment), then asserts:
//
//  - the `claim.admin_added` column exists with a `false` default, and a claim
//    inserted WITHOUT specifying admin_added reads back as admin_added = false
//    (Req 3.1 — additive, backward-compatible marker column);
//  - `one_active_claim_per_spot` still rejects a second active ('reserved' or
//    'confirmed') claim on the same spot (Req 5.1);
//  - `one_active_claim_per_swim_per_member` still rejects a second active
//    claim for the same (swim_id, member_id) (Req 5.2).
//
// DB-backed and GUARDED: without a real PostgreSQL instance it skips cleanly.
// To run:
//
//   DB_TEST=1 DATABASE_URL="postgres://user:pass@localhost:5432/lane_signups_test" \
//     npm run test:unit -- --run src/lib/server/db/claim-admin-added.test.ts
//
// Requirements: 3.1, 5.1, 5.2

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from '../services/test-db';

const PG_UNIQUE_VIOLATION = '23505';

describe.skipIf(!hasRealDb)('claim.admin_added column + invariants (real PostgreSQL)', () => {
	let sql: postgres.Sql;

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	/** Create a signup_event (week) + a swim and return the swim id. */
	async function makeSwim(): Promise<string> {
		const [week] = await sql<{ id: string }[]>`
			INSERT INTO signup_event (release_time)
			VALUES ('2998-12-31T10:00:00Z')
			RETURNING id
		`;
		const [s] = await sql<{ id: string }[]>`
			INSERT INTO swim (event_id, swim_date, swim_time)
			VALUES (${week.id}, '2999-01-01', '18:00:00')
			RETURNING id
		`;
		return s.id;
	}

	/** Create a lane under a swim and return its id. */
	async function makeLane(swimId: string, name = 'High', spotCount = 10): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, ${name}, ${spotCount})
			RETURNING id
		`;
		return rows[0].id;
	}

	/** Create a spot under a lane and return its id. */
	async function makeSpot(laneId: string, position = 1): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO spot (lane_id, position)
			VALUES (${laneId}, ${position})
			RETURNING id
		`;
		return rows[0].id;
	}

	// --- Req 3.1: admin_added column exists with a `false` default -----------

	it('exposes admin_added as a boolean NOT NULL column defaulting to false', async () => {
		const cols = await sql<
			{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }[]
		>`
			SELECT column_name, data_type, is_nullable, column_default
			FROM information_schema.columns
			WHERE table_schema = 'public'
			  AND table_name = 'claim'
			  AND column_name = 'admin_added'
		`;
		expect(cols).toHaveLength(1);
		expect(cols[0].data_type).toBe('boolean');
		expect(cols[0].is_nullable).toBe('NO');
		// Postgres renders the boolean default literal as 'false'.
		expect(cols[0].column_default).toMatch(/false/);
	});

	it('reads back admin_added = false for a claim inserted without specifying it', async () => {
		await truncateAll(sql);
		const swimId = await makeSwim();
		const laneId = await makeLane(swimId);
		const spotId = await makeSpot(laneId);

		// Insert a claim WITHOUT mentioning admin_added at all (the member path
		// never sets it) — the column default must apply.
		const rows = await sql<{ id: string; admin_added: boolean }[]>`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'reserved', 'm1', 'Member One')
			RETURNING id, admin_added
		`;
		expect(rows).toHaveLength(1);
		expect(rows[0].admin_added).toBe(false);
	});

	// --- Req 5.1: one_active_claim_per_spot still enforced --------------------

	it('rejects a second active claim on the same spot (one_active_claim_per_spot)', async () => {
		await truncateAll(sql);
		const swimId = await makeSwim();
		const laneId = await makeLane(swimId);
		const spotId = await makeSpot(laneId);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'reserved', 'm1', 'Member One')
		`;

		// A second active ('confirmed') claim on the same spot — including an
		// admin-added one — must still be rejected by the partial unique index.
		const promise = sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display, admin_added)
			VALUES (${spotId}, ${swimId}, 'confirmed', 'admin:x', 'Guest', true)
		`;
		await expect(promise).rejects.toMatchObject({
			code: PG_UNIQUE_VIOLATION,
			constraint_name: 'one_active_claim_per_spot'
		});
	});

	// --- Req 5.2: one_active_claim_per_swim_per_member still enforced --------

	it('rejects a second active claim for the same member in the same swim (one_active_claim_per_swim_per_member)', async () => {
		await truncateAll(sql);
		const swimId = await makeSwim();
		const laneId = await makeLane(swimId);
		const spotA = await makeSpot(laneId, 1);
		const spotB = await makeSpot(laneId, 2);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotA}, ${swimId}, 'reserved', 'member-1', 'Member One')
		`;

		// Same (swim_id, member_id), different spot — the per-member partial
		// unique index must reject the second active claim.
		const promise = sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotB}, ${swimId}, 'confirmed', 'member-1', 'Member One')
		`;
		await expect(promise).rejects.toMatchObject({
			code: PG_UNIQUE_VIOLATION,
			constraint_name: 'one_active_claim_per_swim_per_member'
		});
	});
});

// When the DB-backed suite is skipped, keep at least one asserting test so the
// file is never empty under requireAssertions and the skip is visible.
describe.skipIf(hasRealDb)('claim.admin_added column + invariants (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
