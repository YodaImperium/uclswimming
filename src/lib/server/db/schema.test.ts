import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';

/**
 * Constraint-enforcement tests for the lane-signups schema (Task 2.3).
 *
 * These tests exercise the real PostgreSQL constraints emitted by the Drizzle
 * schema / generated migration: CHECKs, unique indexes, and the partial unique
 * index that enforces the capacity invariant (one active claim per spot).
 *
 * They are DB-backed and GUARDED: without a real PostgreSQL instance they skip
 * cleanly (the suite still passes). To run them, point DATABASE_URL at a real,
 * disposable Postgres database and set DB_TEST=1, e.g.:
 *
 *   DB_TEST=1 DATABASE_URL="postgres://user:pass@localhost:5432/lane_signups_test" \
 *     npm run test:unit -- --run src/lib/server/db/schema.test.ts
 *
 * Requirements: 1.4, 2.2, 2.3, 2.7, 3.1, 5.1, 5.4, 8.1
 */

const PG_UNIQUE_VIOLATION = '23505';
const PG_CHECK_VIOLATION = '23514';

const DATABASE_URL = process.env.DATABASE_URL;

/** A DATABASE_URL still set to the repo placeholder should NOT be treated as real. */
function isPlaceholderUrl(url: string | undefined): boolean {
	if (!url) return true;
	// Placeholder from .env.example / .env: postgres://user:password@host:port/db-name
	return (
		url.includes('user:password@host') ||
		url.includes('@host:port') ||
		url.includes('db-name')
	);
}

const hasRealDb = process.env.DB_TEST === '1' && !isPlaceholderUrl(DATABASE_URL);

const skipReason =
	'Skipping DB constraint tests: set DATABASE_URL to a real Postgres instance (and DB_TEST=1) to run';

describe.skipIf(!hasRealDb)('schema constraints (real PostgreSQL)', () => {
	let sql: postgres.Sql;

	beforeAll(async () => {
		sql = postgres(DATABASE_URL as string, { max: 4, onnotice: () => {} });

		// Apply the generated migration(s) into a clean public schema.
		await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE;');
		await sql.unsafe('CREATE SCHEMA public;');

		const migrationsDir = join(process.cwd(), 'drizzle');
		const files = readdirSync(migrationsDir)
			.filter((f) => f.endsWith('.sql'))
			.sort();
		for (const file of files) {
			const raw = readFileSync(join(migrationsDir, file), 'utf8');
			const statements = raw
				.split('--> statement-breakpoint')
				.map((s) => s.trim())
				.filter((s) => s.length > 0);
			for (const statement of statements) {
				await sql.unsafe(statement);
			}
		}
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	/** Create a signup_event row and return its id. Uses safe defaults. */
	async function makeEvent(): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO signup_event (swim_date, swim_time, release_time)
			VALUES ('2999-01-01', '18:00:00', '2998-12-31T10:00:00Z')
			RETURNING id
		`;
		return rows[0].id;
	}

	/** Create a lane under an event and return its id. */
	async function makeLane(eventId: string, name = 'High', spotCount = 10): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, ${name}, ${spotCount})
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

	// --- signup_event: release_before_swim CHECK (Req 1.4) ------------------

	it('rejects release_time later than the combined swim datetime', async () => {
		// swim datetime is 2999-01-01 18:00; release 2999-01-02 is after it.
		const promise = sql`
			INSERT INTO signup_event (swim_date, swim_time, release_time)
			VALUES ('2999-01-01', '18:00:00', '2999-01-02T00:00:00Z')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('accepts release_time on or before the swim datetime', async () => {
		const id = await makeEvent();
		expect(id).toBeTruthy();
	});

	// --- lane: name length + uniqueness + spot_count range (Req 2.2/2.3/2.7) -

	it('rejects a lane name that is empty after trimming', async () => {
		const eventId = await makeEvent();
		const promise = sql`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, '    ', 10)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a lane name longer than 40 characters', async () => {
		const eventId = await makeEvent();
		const longName = 'x'.repeat(41);
		const promise = sql`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, ${longName}, 10)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a duplicate lane name within the same event', async () => {
		const eventId = await makeEvent();
		await makeLane(eventId, 'Intermediate', 10);
		const promise = sql`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, 'Intermediate', 8)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('rejects a spot_count of 0', async () => {
		const eventId = await makeEvent();
		const promise = sql`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, 'Low', 0)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a spot_count of 51', async () => {
		const eventId = await makeEvent();
		const promise = sql`
			INSERT INTO lane (event_id, name, spot_count)
			VALUES (${eventId}, 'Low', 51)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	// --- claim: status CHECK + capacity invariant (Req 5.1/5.4) --------------

	it('rejects an invalid claim status', async () => {
		const eventId = await makeEvent();
		const laneId = await makeLane(eventId);
		const spotId = await makeSpot(laneId);
		const promise = sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotId}, ${eventId}, 'bogus', 'm1', 'Member One')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a second active claim on the same spot (unique-violation 23505)', async () => {
		const eventId = await makeEvent();
		const laneId = await makeLane(eventId);
		const spotId = await makeSpot(laneId);

		await sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotId}, ${eventId}, 'reserved', 'm1', 'Member One')
		`;

		const promise = sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotId}, ${eventId}, 'confirmed', 'm2', 'Member Two')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('allows a released claim on a spot that already has an active claim', async () => {
		const eventId = await makeEvent();
		const laneId = await makeLane(eventId);
		const spotId = await makeSpot(laneId);

		await sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotId}, ${eventId}, 'reserved', 'm1', 'Member One')
		`;

		const rows = await sql<{ id: string }[]>`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotId}, ${eventId}, 'released', 'm2', 'Member Two')
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	// --- claim: one active claim per member per event (Req 13.1/13.3/13.5) ----

	it('rejects a second active claim for the same member in the same event (unique-violation 23505)', async () => {
		// Two distinct spots in the same event, both claimed by the same member:
		// the per-member index must reject the second active claim.
		const eventId = await makeEvent();
		const laneId = await makeLane(eventId);
		const spotA = await makeSpot(laneId, 1);
		const spotB = await makeSpot(laneId, 2);

		await sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotA}, ${eventId}, 'reserved', 'member-1', 'Member One')
		`;

		const promise = sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotB}, ${eventId}, 'confirmed', 'member-1', 'Member One')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('allows a released claim for a member who already holds an active claim in the event', async () => {
		// A 'released' claim is outside the per-member index predicate, so the
		// member remains free to hold exactly one active claim (Req 13.5).
		const eventId = await makeEvent();
		const laneId = await makeLane(eventId);
		const spotA = await makeSpot(laneId, 1);
		const spotB = await makeSpot(laneId, 2);

		await sql`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotA}, ${eventId}, 'reserved', 'member-1', 'Member One')
		`;

		const rows = await sql<{ id: string }[]>`
			INSERT INTO claim (spot_id, signup_event_id, status, member_id, member_display)
			VALUES (${spotB}, ${eventId}, 'released', 'member-1', 'Member One')
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	// --- share_link: token uniqueness (Req 3.1) ------------------------------

	it('rejects a duplicate share_link token', async () => {
		const eventA = await makeEvent();
		const eventB = await makeEvent();
		await sql`
			INSERT INTO share_link (event_id, token)
			VALUES (${eventA}, 'shared-token')
		`;
		const promise = sql`
			INSERT INTO share_link (event_id, token)
			VALUES (${eventB}, 'shared-token')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	// --- social_event: title + description length (Req 8.1) ------------------

	it('rejects a social_event title longer than 120 characters', async () => {
		const title = 'x'.repeat(121);
		const promise = sql`
			INSERT INTO social_event (title, event_date, description)
			VALUES (${title}, '2999-01-01', 'A perfectly fine description')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a social_event description longer than 1000 characters', async () => {
		const description = 'x'.repeat(1001);
		const promise = sql`
			INSERT INTO social_event (title, event_date, description)
			VALUES ('Pool Party', '2999-01-01', ${description})
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});
});

// When the DB-backed suite is skipped, keep at least one asserting test so the
// file is never empty under requireAssertions and the skip is visible.
describe.skipIf(hasRealDb)('schema constraints (no database configured)', () => {
	it('skips DB constraint tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
