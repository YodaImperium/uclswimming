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
		'TRUNCATE claim, spot, lane, share_link, social_event, signup_event RESTART IDENTITY CASCADE;'
	);
}
