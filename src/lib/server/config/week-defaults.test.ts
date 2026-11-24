// src/lib/server/config/week-defaults.test.ts
//
// Unit tests for the admin "next week" defaults (src/lib/server/config/week-defaults.ts).
// Pure — no database — so they run in the default suite:
//   - the shipped WEEK_DEFAULTS parses and is semantically valid;
//   - parseWeekDefaults rejects bad shapes and a swim earlier than the release
//     on the same weekday;
//   - nextWeekPlan computes the next future release occurrence and places each
//     swim on its weekday in the 7-day window starting at the release date.

import { describe, expect, it } from 'vitest';
import {
	WEEK_DEFAULTS,
	nextWeekPlan,
	parseWeekDefaults,
	swimsForRelease,
	type WeekDefaultsConfig
} from './week-defaults';

const config = (overrides?: Partial<WeekDefaultsConfig>): WeekDefaultsConfig => ({
	release: { day: 'sunday', time: '18:00' },
	swims: [
		{ day: 'tuesday', time: '18:00' },
		{ day: 'thursday', time: '19:30' }
	],
	...overrides
});

describe('parseWeekDefaults', () => {
	it('accepts the shipped WEEK_DEFAULTS', () => {
		const parsed = parseWeekDefaults(WEEK_DEFAULTS);
		expect(parsed.ok).toBe(true);
	});

	it('rejects a malformed time', () => {
		const parsed = parseWeekDefaults({ release: { day: 'sunday', time: '25:00' }, swims: [] });
		expect(parsed.ok).toBe(false);
	});

	it('rejects an unknown weekday', () => {
		const parsed = parseWeekDefaults({ release: { day: 'funday', time: '18:00' }, swims: [] });
		expect(parsed.ok).toBe(false);
	});

	it('rejects a swim earlier than the release on the same weekday', () => {
		const parsed = parseWeekDefaults({
			release: { day: 'sunday', time: '18:00' },
			swims: [{ day: 'sunday', time: '17:00' }]
		});
		expect(parsed.ok).toBe(false);
		if (!parsed.ok) expect(parsed.message).toMatch(/earlier than the release/);
	});

	it('accepts a swim later than the release on the same weekday', () => {
		const parsed = parseWeekDefaults({
			release: { day: 'sunday', time: '18:00' },
			swims: [{ day: 'sunday', time: '19:00' }]
		});
		expect(parsed.ok).toBe(true);
	});
});

describe('nextWeekPlan', () => {
	it('computes the next Sunday 18:00 UTC release and places swims in the release week', () => {
		// 2026-06-10 is a Wednesday; the next Sunday is 2026-06-14.
		const now = new Date('2026-06-10T12:00:00Z');
		const plan = nextWeekPlan(config(), now);

		expect(plan.releaseTime.toISOString()).toBe('2026-06-14T18:00:00.000Z');
		expect(plan.releaseDate).toBe('2026-06-14');
		// Tuesday = release day + 2, Thursday = release day + 4.
		expect(plan.swims).toEqual([
			{ swimDate: '2026-06-16', swimTime: '18:00' },
			{ swimDate: '2026-06-18', swimTime: '19:30' }
		]);
	});

	it('rolls the release forward a full week when "now" is exactly the release moment', () => {
		const now = new Date('2026-06-14T18:00:00Z'); // exactly Sunday 18:00
		const plan = nextWeekPlan(config(), now);
		expect(plan.releaseTime.toISOString()).toBe('2026-06-21T18:00:00.000Z');
		expect(plan.swims[0]).toEqual({ swimDate: '2026-06-23', swimTime: '18:00' });
	});

	it('crosses a month boundary correctly', () => {
		const now = new Date('2026-06-28T19:00:00Z'); // Sunday, after 18:00
		const plan = nextWeekPlan(config(), now);
		expect(plan.releaseTime.toISOString()).toBe('2026-07-05T18:00:00.000Z');
		expect(plan.swims[1]).toEqual({ swimDate: '2026-07-09', swimTime: '19:30' });
	});

	it('keeps every swim at or after the release moment', () => {
		const now = new Date('2026-06-10T12:00:00Z');
		const plan = nextWeekPlan(config(), now);
		for (const swim of plan.swims) {
			const swimDatetime = new Date(`${swim.swimDate}T${swim.swimTime}:00Z`);
			expect(swimDatetime.getTime()).toBeGreaterThanOrEqual(plan.releaseTime.getTime());
		}
	});
});

describe('swimsForRelease', () => {
	it('anchors swims to the actual release weekday, not the configured one', () => {
		// 2026-06-15 is a Monday; with a Monday release the Tuesday swim is the
		// next day and the Thursday swim three days later.
		const release = new Date('2026-06-15T18:00:00Z');
		expect(release.getUTCDay()).toBe(1); // Monday
		const swims = swimsForRelease(config(), release);
		expect(swims).toEqual([
			{ swimDate: '2026-06-16', swimTime: '18:00' },
			{ swimDate: '2026-06-18', swimTime: '19:30' }
		]);
	});

	it('wraps a swim scheduled before the release weekday into the next week window', () => {
		// Release on Thursday 2026-06-18; a Tuesday swim lands on 2026-06-23
		// (offset (2 - 4 + 7) % 7 = 5 days after the release).
		const release = new Date('2026-06-18T18:00:00Z');
		const cfg = config({ swims: [{ day: 'tuesday', time: '18:00' }] });
		expect(swimsForRelease(cfg, release)).toEqual([{ swimDate: '2026-06-23', swimTime: '18:00' }]);
	});
});
