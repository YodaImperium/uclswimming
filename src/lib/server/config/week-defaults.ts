// src/lib/server/config/week-defaults.ts
//
// EDIT THIS FILE to change what the admin panel's "Create next week (defaults)"
// button builds. All times are UTC, 24-hour HH:MM — the whole app compares and
// displays datetimes in UTC (`${date}T${time}Z`), so the defaults are too.
//
//   release.day/time — when sign-ups for the new week OPEN. "Next week" means
//     the next occurrence of this weekday+time strictly in the future.
//   swims[]          — the swims pre-created in the new week (each gets the
//     default High/Intermediate/Low lanes, 10 spots each). A swim's date is the
//     occurrence of its weekday in the 7-day window starting at the release
//     date, so a swim on the same weekday as the release must be at/after the
//     release time (validated when this file is parsed).

import { z } from 'zod';

export const WEEKDAYS = [
	'sunday',
	'monday',
	'tuesday',
	'wednesday',
	'thursday',
	'friday',
	'saturday'
] as const;

export type Weekday = (typeof WEEKDAYS)[number];

/** HH:MM, 24-hour. */
const timeSchema = z
	.string()
	.regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time must be HH:MM in 24-hour format (UTC)');

const weekdaySchema = z.enum(WEEKDAYS);

const swimDefaultSchema = z.object({
	day: weekdaySchema,
	time: timeSchema
});

const weekDefaultsSchema = z.object({
	release: z.object({ day: weekdaySchema, time: timeSchema }),
	swims: z.array(swimDefaultSchema).max(7)
});

export interface WeekDefaultsConfig {
	release: { day: Weekday; time: string };
	swims: { day: Weekday; time: string }[];
}

/**
 * THE DEFAULTS — edit this object. Example: sign-ups open every Sunday at 18:00
 * UTC, with swims on Tuesday 18:00 and Thursday 19:30 UTC.
 */
export const WEEK_DEFAULTS: unknown = {
	release: { day: 'saturday', time: '18:00' },
  swims: [
    { day: 'monday', time: '18:00'},
		{ day: 'tuesday', time: '20:00' },
		{ day: 'thursday', time: '20:00' }
	]
};

/** A fully computed week: the release moment plus each swim's date + time. */
export interface WeekPlan {
	releaseTime: Date;
	releaseDate: string; // YYYY-MM-DD (UTC)
	swims: { swimDate: string; swimTime: string }[];
}

function weekdayIndex(day: Weekday): number {
	return WEEKDAYS.indexOf(day);
}

function parseTime(time: string): { hour: number; minute: number } {
	const [hour, minute] = time.split(':').map(Number);
	return { hour, minute };
}

/**
 * Validate the raw WEEK_DEFAULTS object (unknown at the type level so a bad edit
 * is caught here, not in production). Besides the zod shape checks, it enforces
 * the one semantic rule: a swim scheduled on the release weekday must not be
 * earlier than the release time, because its date lands on the release date.
 */
export function parseWeekDefaults(
	raw: unknown
): { ok: true; config: WeekDefaultsConfig } | { ok: false; message: string } {
	const parsed = weekDefaultsSchema.safeParse(raw);
	if (!parsed.success) {
		return { ok: false, message: parsed.error.issues.map((i) => i.message).join('; ') };
	}
	const config = parsed.data;
	const releaseIdx = weekdayIndex(config.release.day);
	for (const swim of config.swims) {
		const offset = (weekdayIndex(swim.day) - releaseIdx + 7) % 7;
		if (offset === 0 && swim.time < config.release.time) {
			return {
				ok: false,
				message: `swim on ${swim.day} at ${swim.time} is earlier than the release (${config.release.day} ${config.release.time}) on the same day`
			};
		}
	}
	return { ok: true, config };
}

/** The next occurrence of `weekday` at `time` (UTC) strictly after `now`. */
function nextOccurrence(weekday: number, time: string, now: Date): Date {
	const { hour, minute } = parseTime(time);
	const candidate = new Date(
		Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute, 0, 0)
	);
	const delta = (weekday - candidate.getUTCDay() + 7) % 7;
	candidate.setUTCDate(candidate.getUTCDate() + delta);
	if (candidate.getTime() <= now.getTime()) {
		candidate.setUTCDate(candidate.getUTCDate() + 7);
	}
	return candidate;
}

function addDaysUtc(date: Date, days: number): Date {
	const copy = new Date(date.getTime());
	copy.setUTCDate(copy.getUTCDate() + days);
	return copy;
}

/**
 * Place each configured swim on its weekday within the 7-day window starting at
 * the given release moment (a swim on the release weekday lands on the release
 * date itself). Anchored to the ACTUAL release weekday, so an admin-edited
 * release date keeps the swims on their configured weekdays.
 */
export function swimsForRelease(
	config: WeekDefaultsConfig,
	releaseTime: Date
): { swimDate: string; swimTime: string }[] {
	const releaseDay = releaseTime.getUTCDay();
	return config.swims.map((swim) => {
		const offset = (weekdayIndex(swim.day) - releaseDay + 7) % 7;
		const swimDate = addDaysUtc(releaseTime, offset).toISOString().slice(0, 10);
		return { swimDate, swimTime: swim.time };
	});
}

/**
 * Compute the concrete "next week" plan from the (already parsed) defaults:
 * the release is the next future occurrence of the configured release
 * weekday+time, and each swim lands on its weekday in the 7-day window
 * starting at the release date. Pure — `now` is injectable for tests.
 */
export function nextWeekPlan(config: WeekDefaultsConfig, now: Date): WeekPlan {
	const releaseTime = nextOccurrence(weekdayIndex(config.release.day), config.release.time, now);
	const releaseDate = releaseTime.toISOString().slice(0, 10);
	return { releaseTime, releaseDate, swims: swimsForRelease(config, releaseTime) };
}
