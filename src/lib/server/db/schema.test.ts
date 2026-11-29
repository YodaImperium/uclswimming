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
const PG_FK_VIOLATION = '23503';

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

	/** Create a signup_event (week) row and return its id. */
	async function makeWeek(release = '2998-12-31T10:00:00Z'): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO signup_event (release_time)
			VALUES (${release})
			RETURNING id
		`;
		return rows[0].id;
	}

	/** Create a swim under a week and return its id. */
	async function makeSwim(
		eventId: string,
		swimDate = '2999-01-01',
		swimTime = '18:00:00'
	): Promise<string> {
		const rows = await sql<{ id: string }[]>`
			INSERT INTO swim (event_id, swim_date, swim_time)
			VALUES (${eventId}, ${swimDate}, ${swimTime})
			RETURNING id
		`;
		return rows[0].id;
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

	// --- signup_event (week): release-before-swim is NO LONGER a table CHECK --

	it('accepts a week with only a release_time (no swim_date/swim_time columns)', async () => {
		// The week no longer carries a swim date/time, and the old
		// release_before_swim CHECK is gone (that rule is enforced in the service
		// when a swim is added). A release_time far in the future is fine on its own.
		const id = await makeWeek('2999-01-02T00:00:00Z');
		expect(id).toBeTruthy();
	});

	// --- swim: hangs off a week -------------------------------------------

	it('creates a swim under a week and allows multiple swims on the same date', async () => {
		const eventId = await makeWeek();
		const morning = await makeSwim(eventId, '2999-01-01', '07:00:00');
		const evening = await makeSwim(eventId, '2999-01-01', '19:00:00');
		expect(morning).toBeTruthy();
		expect(evening).toBeTruthy();
		expect(morning).not.toBe(evening);
	});

	it('rejects a swim whose event_id does not exist (FK violation 23503)', async () => {
		const promise = sql`
			INSERT INTO swim (event_id, swim_date, swim_time)
			VALUES ('00000000-0000-0000-0000-000000000000', '2999-01-01', '18:00:00')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_FK_VIOLATION });
	});

	// --- location: a swim's venue, referenced by swim.location_id -----------

	it('creates a swim without a location (location_id is nullable)', async () => {
		const swimId = await makeSwim(await makeWeek());
		const rows = await sql<{ location_id: string | null }[]>`
			SELECT location_id FROM swim WHERE id = ${swimId}
		`;
		expect(rows[0].location_id).toBeNull();
	});

	it('rejects a swim whose location_id does not exist (FK violation 23503)', async () => {
		const eventId = await makeWeek();
		const promise = sql`
			INSERT INTO swim (event_id, swim_date, swim_time, location_id)
			VALUES (${eventId}, '2999-01-01', '18:00:00', '00000000-0000-0000-0000-000000000000')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_FK_VIOLATION });
	});

	it('rejects a location with an empty name after trimming (CHECK 23514)', async () => {
		const promise = sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES ('   ', 'Some address', 51.5, -0.1)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a location name longer than 120 characters (CHECK 23514)', async () => {
		const promise = sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES (${'x'.repeat(121)}, 'Some address', 51.5, -0.1)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects out-of-range coordinates (CHECK 23514)', async () => {
		await expect(sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES ('Bad Lat', 'Some address', 91, -0.1)
		`).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
		await expect(sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES ('Bad Lng', 'Some address', 51.5, -181)
		`).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a duplicate location name ignoring case and whitespace (unique 23505)', async () => {
		await sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES ('Dup Pool', 'Some address', 51.5, -0.1)
		`;
		const promise = sql`
			INSERT INTO location (name, address, lat, lng)
			VALUES (' dup POOL ', 'Other address', 51.5, -0.1)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('sets swim.location_id to NULL when its location is deleted (ON DELETE set null)', async () => {
		const eventId = await makeWeek();
		const [loc] = await sql<{ id: string }[]>`
			INSERT INTO location (name, address, lat, lng)
			VALUES ('Set Null Pool', 'Some address', 51.5, -0.1)
			RETURNING id
		`;
		const [swimRow] = await sql<{ id: string }[]>`
			INSERT INTO swim (event_id, swim_date, swim_time, location_id)
			VALUES (${eventId}, '2999-01-01', '18:00:00', ${loc.id})
			RETURNING id
		`;
		await sql`DELETE FROM location WHERE id = ${loc.id}`;
		const rows = await sql<{ location_id: string | null }[]>`
			SELECT location_id FROM swim WHERE id = ${swimRow.id}
		`;
		expect(rows[0].location_id).toBeNull();
	});

	// --- lane: now requires a swim_id, and uniqueness is per SWIM ------------

	it('rejects a lane whose swim_id does not exist (FK violation 23503)', async () => {
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES ('00000000-0000-0000-0000-000000000000', 'High', 10)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_FK_VIOLATION });
	});

	it('rejects a lane name that is empty after trimming', async () => {
		const swimId = await makeSwim(await makeWeek());
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, '    ', 10)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a lane name longer than 40 characters', async () => {
		const swimId = await makeSwim(await makeWeek());
		const longName = 'x'.repeat(41);
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, ${longName}, 10)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a duplicate lane name within the same swim', async () => {
		const swimId = await makeSwim(await makeWeek());
		await makeLane(swimId, 'Intermediate', 10);
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, 'Intermediate', 8)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('allows the same lane name in two different swims of the same week', async () => {
		const eventId = await makeWeek();
		const swimA = await makeSwim(eventId, '2999-01-01', '07:00:00');
		const swimB = await makeSwim(eventId, '2999-01-02', '07:00:00');
		await makeLane(swimA, 'High', 10);
		const rows = await sql<{ id: string }[]>`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimB}, 'High', 10)
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	it('rejects a spot_count of 0', async () => {
		const swimId = await makeSwim(await makeWeek());
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, 'Low', 0)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a spot_count of 51', async () => {
		const swimId = await makeSwim(await makeWeek());
		const promise = sql`
			INSERT INTO lane (swim_id, name, spot_count)
			VALUES (${swimId}, 'Low', 51)
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	// --- claim: status CHECK + capacity invariant (Req 5.1/5.4) --------------

	it('rejects an invalid claim status', async () => {
		const swimId = await makeSwim(await makeWeek());
		const laneId = await makeLane(swimId);
		const spotId = await makeSpot(laneId);
		const promise = sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'bogus', 'm1', 'Member One')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_CHECK_VIOLATION });
	});

	it('rejects a second active claim on the same spot (unique-violation 23505)', async () => {
		const swimId = await makeSwim(await makeWeek());
		const laneId = await makeLane(swimId);
		const spotId = await makeSpot(laneId);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'reserved', 'm1', 'Member One')
		`;

		const promise = sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'confirmed', 'm2', 'Member Two')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('allows a released claim on a spot that already has an active claim', async () => {
		const swimId = await makeSwim(await makeWeek());
		const laneId = await makeLane(swimId);
		const spotId = await makeSpot(laneId);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'reserved', 'm1', 'Member One')
		`;

		const rows = await sql<{ id: string }[]>`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotId}, ${swimId}, 'released', 'm2', 'Member Two')
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	// --- claim: one active claim per member per SWIM (Req 13.1/13.3/13.5) -----

	it('rejects a second active claim for the same member in the same swim (unique-violation 23505)', async () => {
		// Two distinct spots in the same swim, both claimed by the same member:
		// the per-member index must reject the second active claim.
		const swimId = await makeSwim(await makeWeek());
		const laneId = await makeLane(swimId);
		const spotA = await makeSpot(laneId, 1);
		const spotB = await makeSpot(laneId, 2);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotA}, ${swimId}, 'reserved', 'member-1', 'Member One')
		`;

		const promise = sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotB}, ${swimId}, 'confirmed', 'member-1', 'Member One')
		`;
		await expect(promise).rejects.toMatchObject({ code: PG_UNIQUE_VIOLATION });
	});

	it('allows the same member to hold an active claim in two different swims of the same week', async () => {
		// The per-member invariant is now SWIM-scoped: a member may claim one spot
		// in each swim of the week (e.g. Monday and Wednesday).
		const eventId = await makeWeek();
		const swimA = await makeSwim(eventId, '2999-01-01', '07:00:00');
		const swimB = await makeSwim(eventId, '2999-01-02', '07:00:00');
		const spotA = await makeSpot(await makeLane(swimA));
		const spotB = await makeSpot(await makeLane(swimB));

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotA}, ${swimA}, 'confirmed', 'member-1', 'Member One')
		`;
		const rows = await sql<{ id: string }[]>`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotB}, ${swimB}, 'confirmed', 'member-1', 'Member One')
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	it('allows a released claim for a member who already holds an active claim in the swim', async () => {
		// A 'released' claim is outside the per-member index predicate, so the
		// member remains free to hold exactly one active claim (Req 13.5).
		const swimId = await makeSwim(await makeWeek());
		const laneId = await makeLane(swimId);
		const spotA = await makeSpot(laneId, 1);
		const spotB = await makeSpot(laneId, 2);

		await sql`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotA}, ${swimId}, 'reserved', 'member-1', 'Member One')
		`;

		const rows = await sql<{ id: string }[]>`
			INSERT INTO claim (spot_id, swim_id, status, member_id, member_display)
			VALUES (${spotB}, ${swimId}, 'released', 'member-1', 'Member One')
			RETURNING id
		`;
		expect(rows[0].id).toBeTruthy();
	});

	// --- share_link: token uniqueness (Req 3.1) ------------------------------

	it('rejects a duplicate share_link token', async () => {
		const eventA = await makeWeek();
		const eventB = await makeWeek();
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
