// src/lib/server/services/event-service.update-release.test.ts
//
// Example tests for EventService.updateWeekReleaseTime — the admin "edit when
// sign-ups open" on an existing week:
//   - updates the release time and returns it;
//   - rejects a release later than an existing swim (Req 1.4) and changes nothing;
//   - rejects a missing/invalid release time;
//   - returns not_found for an unknown week.
//
// DB-backed and guarded (DB_TEST=1 + real DATABASE_URL), else skips cleanly.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type postgres from 'postgres';
import { eq } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { EventService } from './event-service';
import { db } from '../db';
import { signupEvent } from '../db/schema';
import { hasRealDb, rebuildSchema, skipReason, truncateAll } from './test-db';

async function seedWeekWithSwim(
	service: EventService,
	swimDate: string,
	swimTime: string
): Promise<string> {
	const now = new Date();
	const week = await service.createWeek({ releaseTime: new Date(now.getTime() - 60_000) });
	if (!week.ok) throw new Error('seed week failed');
	const added = await service.addSwim(week.weekId, { swimDate, swimTime }, now);
	if (!added.ok) throw new Error('seed swim failed: ' + JSON.stringify(added));
	return week.weekId;
}

describe.skipIf(!hasRealDb)('EventService.updateWeekReleaseTime (real PostgreSQL)', () => {
	let sql: postgres.Sql;
	const service = new EventService();

	beforeAll(async () => {
		sql = await rebuildSchema();
	}, 60_000);

	afterAll(async () => {
		if (sql) await sql.end({ timeout: 5 });
	});

	it('updates the release time and returns it', async () => {
		const now = new Date();
		const swimDate = new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
		const weekId = await seedWeekWithSwim(service, swimDate, '18:00');

		const newRelease = new Date(now.getTime() + 5 * 86_400_000);
		const result = await service.updateWeekReleaseTime(weekId, { releaseTime: newRelease });
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.releaseTime.getTime()).toBe(newRelease.getTime());

		const [row] = await db
			.select({ releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId));
		expect(row.releaseTime.getTime()).toBe(newRelease.getTime());

		await truncateAll(sql);
	});

	it('rejects a release later than an existing swim and changes nothing', async () => {
		const now = new Date();
		const swimDate = new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
		const weekId = await seedWeekWithSwim(service, swimDate, '18:00');

		const [before] = await db
			.select({ releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId));

		// One second after the swim starts -> violates Req 1.4.
		const tooLate = new Date(`${swimDate}T18:00:01Z`);
		const result = await service.updateWeekReleaseTime(weekId, { releaseTime: tooLate });
		expect(result.ok).toBe(false);
		if (result.ok || result.error !== 'validation') return;
		expect(result.fieldErrors.some((fe) => fe.field === 'releaseTime')).toBe(true);

		const [after] = await db
			.select({ releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId));
		expect(after.releaseTime.getTime()).toBe(before.releaseTime.getTime());

		await truncateAll(sql);
	});

	it('rejects a missing release time', async () => {
		const now = new Date();
		const swimDate = new Date(now.getTime() + 10 * 86_400_000).toISOString().slice(0, 10);
		const weekId = await seedWeekWithSwim(service, swimDate, '18:00');

		const result = await service.updateWeekReleaseTime(weekId, { releaseTime: null });
		expect(result.ok).toBe(false);
		if (result.ok) return;
		expect(result.error).toBe('validation');

		await truncateAll(sql);
	});

	it('returns not_found for an unknown week', async () => {
		const result = await service.updateWeekReleaseTime(randomUUID(), {
			releaseTime: new Date()
		});
		expect(result).toEqual({ ok: false, error: 'not_found', message: 'Week not found' });
	});
});
