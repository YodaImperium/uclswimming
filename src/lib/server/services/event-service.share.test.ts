// src/lib/server/services/event-service.share.test.ts
//
// Task 5.6 — property + example tests for EventService share links.
//
// Feature: lane-signups
//   Property 14: Share link is unique and round-trips to its event
//   Property 15: Share link generation is idempotent per event
//   Property 16: Share-link view reports correct availability
//   Example: not-found for an unknown token (Req 3.4)
//   Example: error for a share-link request on a missing event (Req 3.5)
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { db } from '../db';
import { claim, lane, shareLink, spot } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

const NUM_RUNS = 100;

async function seedWeek(service: EventService): Promise<{ weekId: string; swimId: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(`${swimDate}T10:00:00Z`) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	return { weekId: week.weekId, swimId: added.swimId };
}

describe.skipIf(!hasRealDb)('EventService share links (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	// Feature: lane-signups, Property 14: a generated token is distinct from every
	// other event's token and resolveShareLink(token) returns exactly that event.
	it('Property 14: share link is unique and round-trips to its event', async () => {
		const seenTokens = new Set<string>();

		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 1, max: 3 }), async () => {
				const { weekId } = await seedWeek(service);

				const created = await service.getOrCreateShareLink(weekId);
				expect(created.ok).toBe(true);
				if (!created.ok) return;

				// Token must be high-entropy base62, >= 22 chars, globally unique.
				expect(created.token.length).toBeGreaterThanOrEqual(22);
				expect(/^[0-9A-Za-z]+$/.test(created.token)).toBe(true);
				expect(seenTokens.has(created.token)).toBe(false);
				seenTokens.add(created.token);

				const resolved = await service.resolveShareLink(created.token);
				expect(resolved.ok).toBe(true);
				if (!resolved.ok) return;
				expect(resolved.week.id).toBe(weekId);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 15: requesting a share link more than once
	// returns the same token and leaves a single share-link record per event.
	it('Property 15: share link generation is idempotent per event', async () => {
		await fc.assert(
			fc.asyncProperty(fc.integer({ min: 2, max: 6 }), async (requests) => {
				await truncateAll(sql);
				const { weekId } = await seedWeek(service);

				const tokens: string[] = [];
				for (let i = 0; i < requests; i++) {
					const r = await service.getOrCreateShareLink(weekId);
					expect(r.ok).toBe(true);
					if (r.ok) tokens.push(r.token);
				}

				// Same token every time.
				expect(new Set(tokens).size).toBe(1);

				// Exactly one share-link record for the week.
				const rows = await db
					.select({ id: shareLink.id })
					.from(shareLink)
					.where(eq(shareLink.eventId, weekId));
				expect(rows).toHaveLength(1);
			}),
			{ numRuns: NUM_RUNS }
		);
	});

	// Feature: lane-signups, Property 16: the resolved share-link view lists every
	// lane with available = spot_count − number of active claims.
	it('Property 16: share-link view reports correct availability', async () => {
		await fc.assert(
			fc.asyncProperty(
				// For each default lane (High, Intermediate, Low) how many active
				// claims to place (0..10), and of those, how many are expired reserved.
				fc.array(fc.integer({ min: 0, max: 10 }), { minLength: 3, maxLength: 3 }),
				fc.array(fc.integer({ min: 0, max: 10 }), { minLength: 3, maxLength: 3 }),
				async (activePerLane, expiredPerLane) => {
					await truncateAll(sql);
					const { weekId, swimId } = await seedWeek(service);

					const link = await service.getOrCreateShareLink(weekId);
					expect(link.ok).toBe(true);
					if (!link.ok) return;

					const lanes = await db
						.select({ id: lane.id, name: lane.name })
						.from(lane)
						.where(eq(lane.swimId, swimId));

					const now = new Date();
					const future = new Date(now.getTime() + 60_000);
					const past = new Date(now.getTime() - 60_000);

					// Expected available count per lane name.
					const expectedAvailable = new Map<string, number>();

					for (let li = 0; li < lanes.length; li++) {
						const l = lanes[li];
						const nActive = Math.min(activePerLane[li], 10);
						const nExpired = Math.min(expiredPerLane[li], nActive);

						const spots = await db
							.select({ id: spot.id, position: spot.position })
							.from(spot)
							.where(eq(spot.laneId, l.id));
						spots.sort((a, b) => a.position - b.position);

						let countedActive = 0;
						for (let i = 0; i < nActive; i++) {
							const isExpired = i < nExpired;
							await db.insert(claim).values({
								spotId: spots[i].id,
								swimId,
								status: 'reserved',
								memberId: `m-${randomUUID()}`,
								memberDisplay: `Member ${i}`,
								reservedAt: new Date(now.getTime() - 120_000),
								expiresAt: isExpired ? past : future
							});
							// Expired reserved claims are NOT active under lazy expiry.
							if (!isExpired) countedActive++;
						}
						expectedAvailable.set(l.name, 10 - countedActive);
					}

					const resolved = await service.resolveShareLink(link.token, now);
					expect(resolved.ok).toBe(true);
					if (!resolved.ok) return;

					// The week has exactly the one seeded swim; assert its lane availability.
					expect(resolved.swims).toHaveLength(1);
					for (const laneView of resolved.swims[0].lanes) {
						expect(laneView.available).toBe(expectedAvailable.get(laneView.name));
					}
				}
			),
			{ numRuns: NUM_RUNS }
		);
	});

	// Example (Req 3.4): an unknown token resolves to a not-found result.
	it('Req 3.4: resolveShareLink returns not-found for an unknown token', async () => {
		await truncateAll(sql);
		const resolved = await service.resolveShareLink('this-token-does-not-exist-000000000000');
		expect(resolved.ok).toBe(false);
		if (resolved.ok) return;
		expect(resolved.error).toBe('not_found');
	});

	// Example (Req 3.5): requesting a share link for a missing event errors.
	it('Req 3.5: getOrCreateShareLink errors when the event does not exist', async () => {
		await truncateAll(sql);
		const res = await service.getOrCreateShareLink(randomUUID());
		expect(res.ok).toBe(false);
		if (res.ok) return;
		expect(res.error).toBe('not_found');
	});
});

describe.skipIf(hasRealDb)('EventService share links (no database configured)', () => {
	it('skips DB-backed tests when no real database is configured', () => {
		expect(hasRealDb).toBe(false);
		console.info(skipReason);
	});
});
