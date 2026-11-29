// src/lib/server/config/week-defaults.ts
//
// EDIT THIS FILE to change what the admin panel's "Create next week (defaults)"
// button builds. All times are UTC, 24-hour HH:MM — the whole app compares and
// displays datetimes in UTC (`${date}T${time}Z`), so the defaults are too.
//
//   release.day/time — when sign-ups for the new week OPEN. "Next week" means
//     the next occurrence of this weekday+time strictly in the future.
//   locations[]      — the venues a swim can take place at (name, address, map
//     coordinates). Names are the identity of a location: unique ignoring
//     case/whitespace, so a swim can reference one by name.
//   swims[]          — the swims pre-created in the new week (each gets the
//     default High/Intermediate/Low lanes, 10 spots each). A swim's date is the
//     occurrence of its weekday in the 7-day window starting at the release
//     date, so a swim on the same weekday as the release must be at/after the
//     release time (validated when this file is parsed). Each swim names the
//     location it takes place at via `location` (a name from locations[]).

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

/** A venue a swim can take place at: name, address, and map coordinates. */
const locationSchema = z.object({
	name: z
		.string()
		.trim()
		.min(1, 'location name must not be empty')
		.max(120, 'location name must be at most 120 characters'),
	address: z
		.string()
		.trim()
		.min(1, 'location address must not be empty')
		.max(200, 'location address must be at most 200 characters'),
	lat: z
		.number()
		.min(-90, 'latitude must be between -90 and 90')
		.max(90, 'latitude must be between -90 and 90'),
	lng: z
		.number()
		.min(-180, 'longitude must be between -180 and 180')
		.max(180, 'longitude must be between -180 and 180')
});

const swimDefaultSchema = z.object({
	day: weekdaySchema,
	time: timeSchema,
	// Name of one of the locations[] entries (matched ignoring case/whitespace).
	location: z.string().trim().min(1, 'swim location must name one of the locations[] entries')
});

const weekDefaultsSchema = z.object({
	release: z.object({ day: weekdaySchema, time: timeSchema }),
	locations: z.array(locationSchema).max(20),
	swims: z.array(swimDefaultSchema).max(7)
});

/** A location as configured in the defaults file. */
export interface LocationDefault {
	name: string;
	address: string;
	lat: number;
	lng: number;
}

export interface WeekDefaultsConfig {
	release: { day: Weekday; time: string };
	locations: LocationDefault[];
	swims: { day: Weekday; time: string; location: string }[];
}

/**
 * THE DEFAULTS — edit this object. Example: sign-ups open every Saturday at
 * 18:00 UTC, with swims on Monday/Tuesday/Thursday, all at the UCL Pool.
 */
export const WEEK_DEFAULTS: unknown = {
	release: { day: 'saturday', time: '18:00' },
	locations: [
		{
			name: 'Oasis Sports Centre',
			address: '32 Endell St., London WC2H 9AG',
			lat: 51.5158,
			lng: -0.1258
    },
    {
			name: 'Pancras Square Leisure',
			address: '5 Pancras Sq, London N1C 4AG',
			lat: 51.5338,
			lng: -0.1267
		}
	],
	swims: [
		{ day: 'monday', time: '18:00', location: 'Oasis Sports Centre' },
		{ day: 'tuesday', time: '20:00', location: 'Oasis Sports Centre' },
		{ day: 'thursday', time: '20:00', location: 'Pancras Square Leisure' }
	]
};

/** A fully computed week: the release moment plus each swim's date + time + location. */
export interface WeekPlan {
	releaseTime: Date;
	releaseDate: string; // YYYY-MM-DD (UTC)
	swims: { swimDate: string; swimTime: string; location: LocationDefault }[];
}

function weekdayIndex(day: Weekday): number {
	return WEEKDAYS.indexOf(day);
}

function parseTime(time: string): { hour: number; minute: number } {
	const [hour, minute] = time.split(':').map(Number);
	return { hour, minute };
}

/** Normalize a location name for identity comparison (trim + lowercase). */
function locationKey(name: string): string {
	return name.trim().toLowerCase();
}

/**
 * Validate the raw WEEK_DEFAULTS object (unknown at the type level so a bad edit
 * is caught here, not in production). Besides the zod shape checks, it enforces
 * the semantic rules: location names are unique (ignoring case/whitespace),
 * every swim's `location` names one of the configured locations, and a swim
 * scheduled on the release weekday must not be earlier than the release time
 * (its date lands on the release date).
 */
export function parseWeekDefaults(
	raw: unknown
): { ok: true; config: WeekDefaultsConfig } | { ok: false; message: string } {
	const parsed = weekDefaultsSchema.safeParse(raw);
	if (!parsed.success) {
		return { ok: false, message: parsed.error.issues.map((i) => i.message).join('; ') };
	}
	const config = parsed.data;

	// Location names are the identity of a location — reject duplicates.
	const seenLocations = new Set<string>();
	for (const loc of config.locations) {
		const key = locationKey(loc.name);
		if (seenLocations.has(key)) {
			return { ok: false, message: `duplicate location name: ${loc.name}` };
		}
		seenLocations.add(key);
	}

	// Every swim must reference a configured location by name.
	for (const swim of config.swims) {
		if (!seenLocations.has(locationKey(swim.location))) {
			return {
				ok: false,
				message: `swim on ${swim.day} at ${swim.time} references unknown location "${swim.location}" (configured: ${config.locations.map((l) => l.name).join(', ') || 'none'})`
			};
		}
	}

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
 * date itself), and resolve its location name to the configured location
 * object. Anchored to the ACTUAL release weekday, so an admin-edited release
 * date keeps the swims on their configured weekdays.
 */
export function swimsForRelease(
	config: WeekDefaultsConfig,
	releaseTime: Date
): { swimDate: string; swimTime: string; location: LocationDefault }[] {
	const releaseDay = releaseTime.getUTCDay();
	const locationByKey = new Map(config.locations.map((l) => [locationKey(l.name), l]));
	return config.swims.map((swim) => {
		const offset = (weekdayIndex(swim.day) - releaseDay + 7) % 7;
		const swimDate = addDaysUtc(releaseTime, offset).toISOString().slice(0, 10);
		// parseWeekDefaults guarantees the name resolves; fall back to the raw
		// name so a direct (unvalidated) call still produces a usable plan.
		const location = locationByKey.get(locationKey(swim.location)) ?? {
			name: swim.location,
			address: '',
			lat: 0,
			lng: 0
		};
		return { swimDate, swimTime: swim.time, location };
	});
}

/**
 * Compute the concrete "next week" plan from the (already parsed) defaults:
 * the release is the next future occurrence of the configured release
 * weekday+time, and each swim lands on its weekday in the 7-day window
 * starting at the release date, carrying its resolved location. Pure — `now`
 * is injectable for tests.
 */
export function nextWeekPlan(config: WeekDefaultsConfig, now: Date): WeekPlan {
	const releaseTime = nextOccurrence(weekdayIndex(config.release.day), config.release.time, now);
	const releaseDate = releaseTime.toISOString().slice(0, 10);
	return { releaseTime, releaseDate, swims: swimsForRelease(config, releaseTime) };
}
