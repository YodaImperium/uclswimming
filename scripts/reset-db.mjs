// scripts/reset-db.mjs
//
// One-off dev helper: drop and recreate the public schema, then apply every
// generated drizzle/*.sql migration (split on the statement-breakpoint marker).
// Mirrors the test harness's rebuildSchema so the dev DB matches the new model.
// Dev data is disposable by design (no preservation). Run with:
//   node --env-file=.env scripts/reset-db.mjs
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import postgres from 'postgres';

const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is not set');

const sql = postgres(url, { max: 1, onnotice: () => {} });

await sql.unsafe('DROP SCHEMA IF EXISTS public CASCADE;');
await sql.unsafe('CREATE SCHEMA public;');

const dir = join(process.cwd(), 'drizzle');
const files = readdirSync(dir)
	.filter((f) => f.endsWith('.sql'))
	.sort();
for (const file of files) {
	const raw = readFileSync(join(dir, file), 'utf8');
	const statements = raw
		.split('--> statement-breakpoint')
		.map((s) => s.trim())
		.filter((s) => s.length > 0);
	for (const statement of statements) {
		await sql.unsafe(statement);
	}
	console.log(`applied ${file}`);
}

await sql.end();
console.log('done');
