// src/lib/server/services/social-event-service.test.ts
//
// Task 9.2 — property + example tests for SocialEventService.
//
// Feature: lane-signups
//   Property 19: Social event validation enforces field bounds (Req 8.1, 8.2, 8.3)
//   Property 20: Social event delete round-trip (Req 8.5)
//   Example: delete of a non-existent social event returns a not-found message (Req 8.6)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { SocialEventService } from './social-event-service';
import { db } from '../db';
import { socialEvent } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

/**
 * A valid YYYY-MM-DD date generator within a sane calendar range.
 *
 * Built from a bounded integer timestamp rather than `fc.date(...)`: every
 * integer in [Date.UTC(2000,0,1), Date.UTC(2100,11,31)] is a valid epoch
 * millisecond value, so `new Date(ms).toISOString()` can never throw
 * "Invalid time value". `fc.date()` can emit an Invalid Date at its range
 * boundaries, which made this generator intermittently throw on `toISOString`.
 */
const validDate = fc
	.integer({ min: Date.UTC(2000, 0, 1), max: Date.UTC(2100, 11, 31) })
	.map((ms) => new Date(ms).toISOString().slice(0, 10));

describe.skipIf(!hasRealDb)('SocialEventService (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new SocialEventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 19: a social-event submission is accepted
	// only if title is 1..120 chars, date is present, and description is
	// 1..1000 chars (after trimming). Accepted events get a distinct id and are
	// persisted; rejected submissions name the offending field and persist
	// nothing.
	it('Property 19: social event validation enforces field bounds', async () => {
		const seenIds = new Set<string>();

		await fc.assert(
			fc.asyncProperty(
				// title: mix of valid, empty/whitespace, and over-long values.
				fc.oneof(
					fc.string({ minLength: 1, maxLength: 120 }),
					fc.constant(''),
					fc.constant('   '),
					fc.string({ minLength: 121, maxLength: 140 })
				),
				// description: mix of valid, empty/whitespace, and over-long values.
				fc.oneof(
					fc.string({ minLength: 1, maxLength: 1000 }),
					fc.constant(''),
					fc.constant('   '),
					fc.string({ minLength: 1001, maxLength: 1050 })
				),
				// date: mix of valid dates and a missing/empty value.
				fc.oneof(validDate, fc.constant('')),
				async (title, description, date) => {
					await truncateAll(sql);

					const trimmedTitle = title.trim();
					const trimmedDescription = description.trim();
					const titleValid = trimmedTitle.length >= 1 && trimmedTitle.length <= 120;
					const descriptionValid =
						trimmedDescription.length >= 1 && trimmedDescription.length <= 1000;
					const dateValid = date.length > 0;
					const expectOk = titleValid && descriptionValid && dateValid;

					const res = await service.createSocialEvent({ title, date, description });

					const rows = await db.select({ id: socialEvent.id }).from(socialEvent);

					if (expectOk) {
						expect(res.ok).toBe(true);
						if (!res.ok) return;
						// Distinct id, and persisted exactly once.
						expect(seenIds.has(res.socialEventId)).toBe(false);
						seenIds.add(res.socialEventId);
						expect(rows).toHaveLength(1);
						expect(rows[0].id).toBe(res.socialEventId);
					} else {
						expect(res.ok).toBe(false);
						if (res.ok) return;
						expect(res.error).toBe('validation');
						expect(res.fieldErrors.length).toBeGreaterThan(0);
						// The offending field(s) are named.
						const fields = new Set(res.fieldErrors.map((e) => e.field));
						if (!titleValid) expect(fields.has('title')).toBe(true);
						if (!descriptionValid) expect(fields.has('description')).toBe(true);
						if (!dateValid) expect(fields.has('date')).toBe(true);
						// Nothing persisted (Req 8.2).
						expect(rows).toHaveLength(0);
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 20: deleting a persisted social event
	// removes it from storage (and thus from the home page).
	it('Property 20: social event delete round-trip', async () => {
		await fc.assert(
			fc.asyncProperty(
				fc.string({ minLength: 1, maxLength: 120 }).filter((s) => s.trim().length >= 1),
				fc.string({ minLength: 1, maxLength: 1000 }).filter((s) => s.trim().length >= 1),
				validDate,
				async (title, description, date) => {
					await truncateAll(sql);

					const created = await service.createSocialEvent({ title, date, description });
					expect(created.ok).toBe(true);
					if (!created.ok) return;

					// Present before delete.
					const before = await db
						.select({ id: socialEvent.id })
						.from(socialEvent)
						.where(eq(socialEvent.id, created.socialEventId));
					expect(before).toHaveLength(1);

					const deleted = await service.deleteSocialEvent(created.socialEventId);
					expect(deleted.ok).toBe(true);
					if (!deleted.ok) return;
					expect(deleted.socialEventId).toBe(created.socialEventId);

					// Gone after delete.
					const after = await db
						.select({ id: socialEvent.id })
						.from(socialEvent)
						.where(eq(socialEvent.id, created.socialEventId));
					expect(after).toHaveLength(0);
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Example (Req 8.6): deleting a non-existent social event returns not-found.
	it('Req 8.6: deleteSocialEvent returns not-found for a missing social event', async () => {
		await truncateAll(sql);
		const res = await service.deleteSocialEvent(randomUUID());
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');
	});
});

describe.skipIf(hasRealDb)('SocialEventService (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
