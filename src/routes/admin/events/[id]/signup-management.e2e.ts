// src/routes/admin/events/[id]/signup-management.e2e.ts
//
// Task 9.2 (admin-signup-management) — Playwright mobile-viewport tests for the
// Admin_Event_View signup-management controls (Requirements 2.1, 3.1, 4.1 under
// the mobile-first layout). At a mobile viewport (<= 480px wide) the admin event
// page must:
//   - be a SINGLE-COLUMN layout (lanes stack vertically),
//   - render every NEW interactive control (remove / add / move) at >= 44x44px,
//   - produce NO horizontal scrolling while the remove/add/move controls are
//     present.
//
// Follows the conventions of src/routes/e/[token]/claim.e2e.ts: seed directly
// against PostgreSQL with the `postgres` client (the services import
// `$app/env/private`, which only resolves inside the SvelteKit build, so the
// Playwright process cannot import them), and SKIP cleanly when no real database
// is configured.
//
// The Admin_Event_View is gated to administrators by the `handle` hook, so this
// spec mints an administrator session cookie (an HS256 JWT signed with the same
// SESSION_SECRET the server verifies with) and attaches it to the browser
// context before navigating. Both DATABASE_URL and SESSION_SECRET are resolved
// from the process env first, then from the repo `.env` (the same file the
// preview server loads), so the test and server agree. The spec SKIPS cleanly
// when either is missing or still the repo placeholder.

import { expect, test } from '@playwright/test';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SignJWT } from 'jose';

/** Read a KEY="value" (or KEY=value) pair out of the repo .env, if present. */
function readEnvFile(key: string): string | undefined {
	try {
		const raw = readFileSync(join(process.cwd(), '.env'), 'utf8');
		for (const line of raw.split('\n')) {
			const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
			if (m && m[1] === key) {
				return m[2].replace(/^["']|["']$/g, '').trim();
			}
		}
	} catch {
		// No .env file — fall through to undefined.
	}
	return undefined;
}

function resolveEnv(key: string): string | undefined {
	return process.env[key] ?? readEnvFile(key);
}

/** A value still set to the repo placeholder is NOT usable. */
function isPlaceholder(value: string | undefined): boolean {
	if (!value) return true;
	return (
		value.includes('user:password@host') ||
		value.includes('@host:port') ||
		value.includes('db-name') ||
		value.includes('replace-with')
	);
}

const DATABASE_URL = resolveEnv('DATABASE_URL');
const SESSION_SECRET = resolveEnv('SESSION_SECRET');

const hasRealDb = !isPlaceholder(DATABASE_URL);
// The session secret only needs to be NON-EMPTY: the preview server mints/
// verifies with the same SESSION_SECRET from `.env`, so whatever value is there
// (dev placeholder included) is agreed on by both sides. We skip only when no
// secret is configured at all, since getSession returns null without a key.
const hasSecret = typeof SESSION_SECRET === 'string' && SESSION_SECRET.length > 0;

/** Mobile viewport (<= 480px wide) for the single-column / no-scroll assertions. */
const MOBILE = { width: 390, height: 844 };

/** Mint an administrator session JWT the server's getSession will accept. */
async function mintAdminSessionToken(secret: string): Promise<string> {
	const nowSeconds = Math.floor(Date.now() / 1000);
	return new SignJWT({ name: 'E2E Admin', role: 'administrator', email: 'admin@example.com' })
		.setProtectedHeader({ alg: 'HS256' })
		.setSubject('e2e-admin')
		.setIssuedAt(nowSeconds)
		.setExpirationTime(nowSeconds + 60 * 60)
		.sign(new TextEncoder().encode(secret));
}

/**
 * Seed one signup event with two lanes and a handful of spots, plus one active
 * (admin-added, confirmed) claim occupying a spot — so the page renders ALL
 * three new controls at once: the per-spot Remove, the per-claim Move, and the
 * per-lane Add. Returns the event id.
 */
async function seedWeekWithClaim(sql: postgres.Sql): Promise<string> {
	const swim = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000);
	const swimDate = swim.toISOString().slice(0, 10);

	const [week] = await sql<{ id: string }[]>`
		insert into signup_event (release_time)
		values (${new Date(Date.now() - 3600_000).toISOString()})
		returning id
	`;

	// One swim in the week, carrying the lanes and the claim.
	const [swimRow] = await sql<{ id: string }[]>`
		insert into swim (event_id, swim_date, swim_time)
		values (${week.id}, ${swimDate}, ${'18:00:00'})
		returning id
	`;

	// Two lanes so the "Move to lane" control is rendered (needs >= 2 lanes).
	const laneIds: string[] = [];
	for (const [name, count] of [
		['High', 4],
		['Low', 4]
	] as const) {
		const [lane] = await sql<{ id: string }[]>`
			insert into lane (swim_id, name, spot_count)
			values (${swimRow.id}, ${name}, ${count})
			returning id
		`;
		laneIds.push(lane.id);
		for (let position = 0; position < count; position++) {
			await sql`insert into spot (lane_id, position) values (${lane.id}, ${position})`;
		}
	}

	// One admin-added confirmed claim in the first spot of the first lane so the
	// Remove + Move controls render alongside the per-lane Add forms.
	const [firstSpot] = await sql<{ id: string }[]>`
		select id from spot where lane_id = ${laneIds[0]} order by position limit 1
	`;
	await sql`
		insert into claim (spot_id, swim_id, status, member_id, member_display, confirmed_at, admin_added)
		values (
			${firstSpot.id}, ${swimRow.id}, ${'confirmed'}, ${`admin:${randomUUID()}`},
			${'Alex Occupant'}, ${new Date().toISOString()}, ${true}
		)
	`;

	return week.id;
}

test.describe('admin signup-management controls — mobile viewport (Admin Req 2.1, 3.1, 4.1)', () => {
	test.skip(
		!hasRealDb || !hasSecret,
		'Set DATABASE_URL and SESSION_SECRET to real values to run the admin signup-management e2e'
	);

	let sql: postgres.Sql;
	let eventId: string;
	let token: string;

	test.beforeAll(async () => {
		sql = postgres(DATABASE_URL as string, { max: 2, onnotice: () => {} });
		eventId = await seedWeekWithClaim(sql);
		token = await mintAdminSessionToken(SESSION_SECRET as string);
	});

	test.afterAll(async () => {
		await sql?.end({ timeout: 5 });
	});

	test.beforeEach(async ({ context }) => {
		// Attach the administrator session cookie so the gated Admin_Event_View
		// loads (otherwise the hook 303-redirects to /auth/login).
		await context.addCookies([
			{ name: 'session', value: token, url: 'http://localhost:4173', httpOnly: true, sameSite: 'Lax' }
		]);
	});

	test('is single-column with no horizontal scroll while remove/add/move controls are present', async ({
		page
	}) => {
		await page.setViewportSize(MOBILE);
		await page.goto(`/admin/events/${eventId}`);

		// The page loaded as an admin (not redirected to login).
		await expect(page).toHaveURL(new RegExp(`/admin/events/${eventId}$`));
		await expect(page.locator('h1')).toBeVisible();

		// All three new controls are present: at least one Remove, one Move, and
		// the per-lane Add forms.
		await expect(page.locator('form[action="?/removeClaim"]')).toHaveCount(1);
		await expect(page.locator('form[action="?/moveClaim"]')).toHaveCount(1);
		const addForms = page.locator('form[action="?/addManualClaim"]');
		expect(await addForms.count()).toBeGreaterThanOrEqual(2); // one per lane

		// Single column: the two lane cards stack vertically (same left edge, and
		// the second card sits strictly below the first — not beside it).
		const laneCards = page.locator('.lane-card');
		await expect(laneCards).toHaveCount(2);
		const first = await laneCards.nth(0).boundingBox();
		const second = await laneCards.nth(1).boundingBox();
		expect(first).not.toBeNull();
		expect(second).not.toBeNull();
		if (first && second) {
			expect(Math.abs(first.x - second.x)).toBeLessThanOrEqual(1); // aligned left edges
			expect(second.y).toBeGreaterThanOrEqual(first.y + first.height - 1); // stacked below
		}

		// No horizontal scrolling at <= 480px while all controls are present.
		const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
		expect(scrollWidth).toBeLessThanOrEqual(MOBILE.width);
	});

	test('renders every new interactive control at >= 44x44px', async ({ page }) => {
		await page.setViewportSize(MOBILE);
		await page.goto(`/admin/events/${eventId}`);
		await expect(page).toHaveURL(new RegExp(`/admin/events/${eventId}$`));

		// Every NEW signup-management control: Remove / Move / Add buttons and the
		// move target <select> and the add display-name <input>. Each must clear
		// the 44x44px touch target.
		const controls = page.locator(
			'form[action="?/removeClaim"] button, ' +
				'form[action="?/moveClaim"] button, ' +
				'form[action="?/moveClaim"] select, ' +
				'form[action="?/addManualClaim"] button, ' +
				'form[action="?/addManualClaim"] input[name="displayName"]'
		);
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
