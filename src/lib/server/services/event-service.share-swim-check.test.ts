// src/lib/server/services/event-service.share-swim-check.test.ts
//
// Example tests for EventService.checkShareLinkSwim — the cheap one-query
// membership check the claim/release form actions use to validate a posted
// swim against the share token without resolving the whole week:
//   - ok for a swim that belongs to the token's week;
//   - link_not_found for an unknown token;
//   - swim_not_found for a valid token but a swim from a DIFFERENT week.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

async function seedWeekWithSwim(service: EventService): Promise<{ weekId: string; swimId: string; token: string }> {
	const now = new Date();
	const swimDate = new Date(now.getTime() + 30 * 86_400_000).toISOString().slice(0, 10);
	const week = await service.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime: '18:00' }, now);
	if (!added.ok) throw new Error('seed swim failed');
	const link = await service.getOrCreateShareLink(week.weekId);
	if (!link.ok) throw new Error('seed share link failed');
	return { weekId: week.weekId, swimId: added.swimId, token: link.token };
}

describe.skipIf(!hasRealDb)('EventService.checkShareLinkSwim (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('ok when the swim belongs to the token’s week', async () => {
		const { swimId, token } = await seedWeekWithSwim(service);
		const result = await service.checkShareLinkSwim(token, swimId);
		expect(result).toEqual({ ok: true });
		await truncateAll(sql);
	});

	it('link_not_found for an unknown token', async () => {
		const { swimId } = await seedWeekWithSwim(service);
		const result = await service.checkShareLinkSwim(randomUUID(), swimId);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toBe('link_not_found');
		await truncateAll(sql);
	});

	it('swim_not_found when the swim belongs to a different week', async () => {
		const first = await seedWeekWithSwim(service);
		const second = await seedWeekWithSwim(service);
		const result = await service.checkShareLinkSwim(first.token, second.swimId);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.error).toBe('swim_not_found');
		await truncateAll(sql);
	});
});
