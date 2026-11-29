// src/lib/server/services/test-db.ts
//
// Shared DB-backed test harness for the service-layer tests. Follows the same
// guard + schema-rebuild pattern as src/lib/server/db/schema.test.ts:
//
//  - Tests RUN only when DB_TEST=1 and DATABASE_URL points at a real (non
//    placeholder) PostgreSQL instance; otherwise they SKIP cleanly.
//  - beforeAll rebuilds the public schema by applying every drizzle/*.sql
//    migration, split on '--> statement-breakpoint'.
//
// The services under test import the shared Drizzle `db` singleton, which binds
// to process.env.DATABASE_URL at import time — the same URL this harness points
// at — so the service and the harness operate on one database.

import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

const DATABASE_URL = process.env.DATABASE_URL;

/** A DATABASE_URL still set to the repo placeholder should NOT be treated as real. */
export function isPlaceholderUrl(url: string | undefined): boolean {
	if (!url) return true;
	return url.includes('user:password@host') || url.includes('@host:port') || url.includes('db-name');
}

/** True when a real, disposable Postgres database is configured for tests. */
export const hasRealDb = process.env.DB_TEST === '1' && !isPlaceholderUrl(DATABASE_URL);

export const skipReason =
	'Skipping DB-backed service tests: set DATABASE_URL to a real Postgres instance (and DB_TEST=1) to run';

/**
 * Drop and recreate the public schema, then apply all generated migrations.
 * Returns the raw postgres client so callers can clean up / seed if needed.
 */
export async function rebuildSchema(): Promise<postgres.Sql> {
	const sql = postgres(DATABASE_URL as string, { max: 4, onnotice: () => {} });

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

	return sql;
}

/** Remove all rows from every table (fast reset between property runs). */
export async function truncateAll(sql: postgres.Sql): Promise<void> {
	await sql.unsafe(
		'TRUNCATE claim, spot, lane, swim, share_link, social_event, signup_event, location RESTART IDENTITY CASCADE;'
	);
}

/**
 * Seed a week with one swim and its default lanes, returning the ids a test
 * needs. The week's release time defaults to one minute in the past relative to
 * `now` so the swim is OPEN for claiming; pass `releaseTime` to override (e.g.
 * a future time to test the release gate). The swim date defaults to ~1 year
 * ahead so it is always in the future.
 *
 * Returns `{ weekId, swimId, laneId }` where `laneId` is the first default lane
 * ('High'). Callers that need all three lanes can select them by `lane.swimId`.
 */
export async function seedWeekSwim(options?: {
	now?: Date;
	releaseTime?: Date;
	swimDate?: string;
	swimTime?: string;
}): Promise<{ weekId: string; swimId: string; laneId: string }> {
	// Imported lazily so this module stays usable in the no-DB skip path.
	const { EventService } = await import('./event-service');
	const { db } = await import('../db');
	const { lane } = await import('../db/schema');
	const { eq, asc } = await import('drizzle-orm');

	const now = options?.now ?? new Date();
	const swimDate =
		options?.swimDate ?? new Date(now.getTime() + 365 * 86_400_000).toISOString().slice(0, 10);
	const swimTime = options?.swimTime ?? '18:00';
	const releaseTime = options?.releaseTime ?? new Date(now.getTime() - 60_000);

	const events = new EventService();
	const week = await events.createWeek({ releaseTime });
	if (!week.ok) throw new Error('seed week failed: ' + JSON.stringify(week));

	const added = await events.addSwim(week.weekId, { swimDate, swimTime }, now);
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));

	const lanes = await db
		.select({ id: lane.id, name: lane.name })
		.from(lane)
		.where(eq(lane.swimId, added.swimId))
		.orderBy(asc(lane.name));

	const high = lanes.find((l) => l.name === 'High') ?? lanes[0];

	return { weekId: week.weekId, swimId: added.swimId, laneId: high.id };
}
