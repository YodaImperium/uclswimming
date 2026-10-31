// src/lib/server/services/event-service.lanes.test.ts
//
// Task 5.4 — property tests for EventService.replaceLaneConfiguration.
//
// Feature: lane-signups
//   Property 12: Valid lane configuration is accepted, persisted, and replaces the prior one
//   Property 13: Invalid lane configuration is rejected and the previous one is retained
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { EventService, type LaneInput } from './event-service';
import { db } from '../db';
import { lane, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

/** Create a bare valid week with one swim and return the swim id. */
async function seedSwim(service: EventService): Promise<string> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	return added.swimId;
}

/** Read the persisted lane configuration (name + spot count + actual spot rows). */
async function readConfig(swimId: string) {
	const lanes = await db
		.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
		.from(lane)
		.where(eq(lane.swimId, swimId));
	const result = [] as { name: string; spotCount: number; spotRows: number }[];
	for (const l of lanes) {
		const spots = await db.select({ id: spot.id }).from(spot).where(eq(spot.laneId, l.id));
		result.push({ name: l.name, spotCount: l.spotCount, spotRows: spots.length });
	}
	return result.sort((a, b) => a.name.localeCompare(b.name));
}

// Generator for a VALID lane configuration: 1..20 lanes, unique names 1..40
// chars after trimming, spot counts integer 1..50.
const validConfigArb = fc
	.uniqueArray(
		fc
			.string({ minLength: 1, maxLength: 38 })
			.map((s) => s.replace(/\s/g, 'x')) // avoid empty-after-trim ambiguity
			.filter((s) => s.trim().length >= 1 && s.trim().length <= 40),
		{ minLength: 1, maxLength: 20, selector: (s) => s.trim().toLowerCase() }
	)
	.chain((names) =>
		fc
			.array(fc.integer({ min: 1, max: 50 }), { minLength: names.length, maxLength: names.length })
			.map((counts) => names.map((name, i) => ({ name, spotCount: counts[i] }) as LaneInput))
	);

describe.skipIf(!hasRealDb)('EventService.replaceLaneConfiguration (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 12: Valid lane configuration is accepted,
	// persisted, and fully replaces the prior configuration.
	it('Property 12: valid config is persisted and replaces the prior one', async () => {
		await fc.assert(
			fc.asyncProperty(validConfigArb, validConfigArb, async (first, second) => {
				await truncateAll(sql);
				const swimId = await seedSwim(service);

				const r1 = await service.replaceLaneConfiguration(swimId, first);
				expect(r1.ok).toBe(true);

				const after1 = await readConfig(swimId);
				expect(after1).toHaveLength(first.length);

				// Replace with the second config; nothing of the first should remain.
				const r2 = await service.replaceLaneConfiguration(swimId, second);
				expect(r2.ok).toBe(true);

				const after2 = await readConfig(swimId);
				const expected = second
					.map((l) => ({
						name: l.name.trim(),
						spotCount: l.spotCount,
						spotRows: l.spotCount
					}))
					.sort((a, b) => a.name.localeCompare(b.name));
				expect(after2).toEqual(expected);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 13: Invalid lane configuration is rejected
	// with a field-specific error and the previously persisted config is retained.
	it('Property 13: invalid config is rejected and previous config is retained', async () => {
		// Each case produces an invalid configuration together with the field we
		// expect to see flagged.
		const mk = (lanes: LaneInput[], field: string): { lanes: LaneInput[]; field: string } => ({
			lanes,
			field
		});
		const invalidCaseArb: fc.Arbitrary<{ lanes: LaneInput[]; field: string }> = fc.oneof(
			// Zero lanes (Req 2.4).
			fc.constant(mk([], 'lanes')),
			// More than 20 lanes (Req 2.5).
			fc.constant(
				mk(
					Array.from({ length: 21 }, (_, i) => ({ name: `Lane ${i}`, spotCount: 5 })),
					'lanes'
				)
			),
			// Spot count out of range (Req 2.6).
			fc
				.integer({ min: 51, max: 200 })
				.map((n) => mk([{ name: 'Fast', spotCount: n }], 'lanes[0].spotCount')),
			// Non-integer spot count (Req 2.6).
			fc.constant(mk([{ name: 'Fast', spotCount: 3.5 }], 'lanes[0].spotCount')),
			// Empty-after-trim name (Req 2.7).
			fc.constant(mk([{ name: '   ', spotCount: 5 }], 'lanes[0].name')),
			// Name too long (Req 2.7).
			fc.constant(mk([{ name: 'x'.repeat(41), spotCount: 5 }], 'lanes[0].name')),
			// Duplicate names (Req 2.7).
			fc.constant(
				mk(
					[
						{ name: 'Dup', spotCount: 5 },
						{ name: 'Dup', spotCount: 6 }
					],
					'lanes[1].name'
				)
			)
		);

		await fc.assert(
			fc.asyncProperty(validConfigArb, invalidCaseArb, async (baseline, invalid) => {
				await truncateAll(sql);
				const swimId = await seedSwim(service);

				// Persist a known-good baseline first.
				const r1 = await service.replaceLaneConfiguration(swimId, baseline);
				expect(r1.ok).toBe(true);
				const before = await readConfig(swimId);

				// Attempt the invalid replace.
				const r2 = await service.replaceLaneConfiguration(swimId, invalid.lanes);
				expect(r2.ok).toBe(false);
				if (r2.ok) return;
				expect(r2.error).toBe('validation');
				if (r2.error !== 'validation') return;
				expect(r2.fieldErrors.some((e) => e.field === invalid.field)).toBe(true);

				// The baseline configuration must be unchanged.
				const after = await readConfig(swimId);
				expect(after).toEqual(before);
			}),
			{ numRuns: NUM_RUNS }
		);
	});
});

describe.skipIf(hasRealDb)('EventService.replaceLaneConfiguration (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
