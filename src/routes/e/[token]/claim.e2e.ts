// src/routes/e/[token]/claim.e2e.ts
//
// Playwright mobile-viewport tests for the share-link claim interface
// (Task 11.1, Requirements 9.1/9.2/9.3/9.4). At a mobile viewport (<= 480px
// wide) the claim page must be a single column with no horizontal scrolling and
// every interactive claim control must clear a 44x44px touch target.
//
// The claim page needs a real signup event with an OPEN share link, so this
// spec SEEDS one directly against PostgreSQL before loading the page. Seeding is
// done with the `postgres` client (not the services) because the services pull
// in `$app/env/private`, which only resolves inside the SvelteKit build — the
// Playwright test process cannot import it.
//
// DB gate: the spec SKIPS cleanly when DATABASE_URL is unset or still the repo
// placeholder, mirroring the server test harness (isPlaceholderUrl). This keeps
// the suite green in a no-DB environment; run it with a real DATABASE_URL to get
// full claim-page coverage.

import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';

const DATABASE_URL = process.env.DATABASE_URL;

/** A DATABASE_URL still set to the repo placeholder is NOT a real database. */
function isPlaceholderUrl(url: string | undefined): boolean {
	if (!url) return true;
	return (
		url.includes('user:password@host') ||
		url.includes('@host:port') ||
		url.includes('db-name')
	);
}

const hasRealDb = !isPlaceholderUrl(DATABASE_URL);

/** Mobile viewport (<= 480px wide) for Req 9.1/9.3/9.4. */
const MOBILE = { width: 390, height: 844 };

/**
 * Seed one OPEN signup event with a share link and return its token. The event
 * is open because release_time is in the past while the swim datetime is in the
 * future (release <= swim satisfies the release_before_swim CHECK).
 */
async function seedOpenEvent(sql: postgres.Sql): Promise<string> {
	const token = `e2e-${randomUUID()}`;

	// Swim ~2 days out so the event is both future-dated and past its release.
	const swim = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
	const swimDate = swim.toISOString().slice(0, 10); // YYYY-MM-DD
	const swimTime = '18:00:00';
	const releaseTime = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1h ago

	const [event] = await sql<{ id: string }[]>`
		insert into signup_event (swim_date, swim_time, release_time)
		values (${swimDate}, ${swimTime}, ${releaseTime})
		returning id
	`;

	// One lane with a handful of spots so the claim button is enabled.
	const [lane] = await sql<{ id: string }[]>`
		insert into lane (event_id, name, spot_count)
		values (${event.id}, ${'High'}, ${5})
		returning id
	`;
	for (let position = 0; position < 5; position++) {
		await sql`insert into spot (lane_id, position) values (${lane.id}, ${position})`;
	}

	await sql`
		insert into share_link (event_id, token)
		values (${event.id}, ${token})
	`;

	return token;
}

test.describe('claim interface — mobile viewport (Req 9)', () => {
	test.skip(
		!hasRealDb,
		'Set DATABASE_URL to a real Postgres instance to run the claim-page e2e'
	);

	let sql: postgres.Sql;
	let token: string;

	test.beforeAll(async () => {
		sql = postgres(DATABASE_URL as string, { max: 2, onnotice: () => {} });
		token = await seedOpenEvent(sql);
	});

	test.afterAll(async () => {
		await sql?.end({ timeout: 5 });
	});

	test('is single-column with no horizontal scroll at <= 480px', async ({ page }) => {
		await page.setViewportSize(MOBILE);
		await page.goto(`/e/${token}`);

		await expect(page.locator('h1')).toBeVisible();

		// Req 9.3/9.4: no horizontal scrolling — content fits the viewport width.
		const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(scrollWidth).toBeLessThanOrEqual(MOBILE.width);
	});

	test('renders claim controls at >= 44x44px', async ({ page }) => {
		await page.setViewportSize(MOBILE);
		await page.goto(`/e/${token}`);

		// Req 9.2: every interactive claim control meets the 44x44px touch target.
		const controls = page.locator('button.control, a.control');
		const count = await controls.count();
		expect(count).toBeGreaterThan(0);

		for (let i = 0; i < count; i++) {
			const box = await controls.nth(i).boundingBox();
			expect(box).not.toBeNull();
			if (box) {
				expect(box.width).toBeGreaterThanOrEqual(44);
				expect(box.height).toBeGreaterThanOrEqual(44);
			}
		}
	});
});
