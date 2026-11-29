// src/lib/server/services/event-service.ts
//
// EventService — the only code (together with the other services) that touches
// the database for week, swim, lane, spot, share-link, and admin-view logic.
//
// The model is: WEEK (signup_event, holds the single release time that gates the
// whole week) -> SWIM (a dated, timed session) -> LANE -> SPOT -> CLAIM. Covers
// Requirements 1 (create week / add swims), 2 (lane configuration, per swim), 3
// (share links, per week) and 6.5 (admin occupied-spot view). Inputs are
// validated with Zod and expected failures are returned as discriminated results
// ({ ok: true, ... } | { ok: false, error }) rather than thrown, per the
// design's Error Handling section. All multi-row writes run in one transaction.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db as defaultDb } from '../db';
import { claim, lane, location, shareLink, signupEvent, spot, swim } from '../db/schema';

/** The Drizzle database handle type (shared singleton or a transaction). */
export type Database = typeof defaultDb;

// --- Result types -----------------------------------------------------------

/** A single field-level validation error. */
export interface FieldError {
	field: string;
	message: string;
}

export type CreateWeekResult =
	| { ok: true; weekId: string }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] };

export type AddSwimResult =
	| { ok: true; swimId: string }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] }
	| { ok: false; error: 'not_found'; message: string };

export type UpdateSwimLocationResult =
	| { ok: true }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] }
	| { ok: false; error: 'not_found'; message: string };

export type RemoveSwimResult =
	| { ok: true }
	| { ok: false; error: 'not_found'; message: string };

export type ReplaceLaneConfigResult =
	| { ok: true }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] }
	| { ok: false; error: 'not_found'; message: string };

export type GetOrCreateShareLinkResult =
	| { ok: true; token: string }
	| { ok: false; error: 'not_found'; message: string };

export interface LaneAvailability {
	laneId: string;
	name: string;
	spotCount: number;
	available: number;
}

/** A member who has signed up for a lane (public attendee-list view). */
export interface LaneOccupant {
	display: string;
	adminAdded: boolean;
}

export interface LaneWithOccupants extends LaneAvailability {
	occupants: LaneOccupant[];
}

/** A swim summarized for the public claim page, with its lanes' availability. */
export interface SwimAvailability {
	swimId: string;
	swimDate: string;
	swimTime: string;
	lanes: LaneAvailability[];
}

/** A location as submitted for editing (not yet persisted). */
export interface SwimLocationInput {
	name: string;
	address: string;
	lat: number;
	lng: number;
}

/** A persisted location, as shown on the sign-up page and in the admin. */
export interface SwimLocationView extends SwimLocationInput {
	locationId: string;
}

/** A swim with per-lane occupant lists (public attendee view). */
export interface SwimWithOccupants {
	swimId: string;
	swimDate: string;
	swimTime: string;
	/** The venue this swim takes place at; null when none is set. */
	location: SwimLocationView | null;
	lanes: LaneWithOccupants[];
}

export type ResolveShareLinkResult =
	| {
			ok: true;
			week: { id: string; releaseTime: Date };
			swims: SwimWithOccupants[];
	  }
	| { ok: false; error: 'not_found'; message: string };

/**
 * Result of the cheap share-link/swim membership check used by form actions:
 * one query on the happy path, a second only to tell a bad link from a bad swim.
 */
export type ShareLinkSwimCheckResult =
	| { ok: true }
	| { ok: false; error: 'link_not_found'; message: string }
	| { ok: false; error: 'swim_not_found'; message: string };

export interface AdminSpotView {
	spotId: string;
	position: number;
	/** The claiming member's display identity when occupied; null when available. */
	occupantDisplay: string | null;
	/** The active claim occupying this spot; null when the spot is free. */
	claimId: string | null;
	/** Whether the occupying claim was admin-added (for display); false when free. */
	adminAdded: boolean;
}

export interface AdminLaneView {
	laneId: string;
	name: string;
	spotCount: number;
	spots: AdminSpotView[];
}

/** A swim with its lanes projected for the admin management view. */
export interface AdminSwimView {
	swimId: string;
	swimDate: string;
	swimTime: string;
	/** The venue this swim takes place at; null when none is set. */
	location: SwimLocationView | null;
	lanes: AdminLaneView[];
}

export type DeleteWeekResult = { ok: true } | { ok: false; error: 'not_found'; message: string };

export interface UpdateWeekReleaseTimeInput {
	releaseTime?: string | Date | null;
}

export type UpdateWeekReleaseTimeResult =
	| { ok: true; releaseTime: Date }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] }
	| { ok: false; error: 'not_found'; message: string };

export type GetWeekForAdminResult =
	| {
			ok: true;
			week: { id: string; releaseTime: Date };
			swims: AdminSwimView[];
	  }
	| { ok: false; error: 'not_found'; message: string };

/** A week summarized for the admin index listing. */
export interface WeekListItem {
	id: string;
	releaseTime: Date;
	/** Number of swims in the week. */
	swimCount: number;
	/** Earliest swim date (YYYY-MM-DD) in the week, or null when the week has no swims. */
	firstSwimDate: string | null;
	/** Latest swim date (YYYY-MM-DD) in the week, or null when the week has no swims. */
	lastSwimDate: string | null;
}

// --- Validation schemas -----------------------------------------------------

/** YYYY-MM-DD calendar date. */
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
/** HH:MM or HH:MM:SS time of day. */
const timeOfDay = /^\d{2}:\d{2}(:\d{2})?$/;

/** Today's calendar date in UTC as YYYY-MM-DD (for the "not earlier than today" rule). */
function todayUtc(now: Date): string {
	return now.toISOString().slice(0, 10);
}

/**
 * Parse a combined swim date + time (interpreted as UTC) into a Date, so it can
 * be compared with the week's release time.
 *
 * Exported so HomePageService uses the EXACT same UTC convention
 * (`${swimDate}T${swimTime}Z`) when comparing swim datetimes with `now`,
 * keeping the whole system's datetime comparisons consistent.
 */
export function combinedSwimDatetime(swimDate: string, swimTime: string): Date {
	const time = swimTime.length === 5 ? `${swimTime}:00` : swimTime;
	return new Date(`${swimDate}T${time}Z`);
}

const createWeekSchema = z.object({
	releaseTime: z
		.union([z.string(), z.date()], { error: 'release time is required' })
		.refine((v) => (v instanceof Date ? !isNaN(v.getTime()) : v.trim().length > 0), {
			message: 'release time is required'
		})
});

const addSwimSchema = z.object({
	swimDate: z
		.string({ error: 'swim date is required' })
		.trim()
		.min(1, 'swim date is required')
		.regex(dateOnly, 'swim date must be a calendar date (YYYY-MM-DD)'),
	swimTime: z
		.string({ error: 'swim time is required' })
		.trim()
		.min(1, 'swim time is required')
		.regex(timeOfDay, 'swim time must be a time of day (HH:MM)')
});

/**
 * A swim's venue: name 1..120 and address 1..200 after trimming, coordinates
 * within the valid lat/lng ranges (mirrors the `location` table CHECKs).
 */
const locationInputSchema = z.object({
	name: z
		.string({ error: 'location name is required' })
		.trim()
		.min(1, 'location name is required')
		.max(120, 'location name must be at most 120 characters'),
	address: z
		.string({ error: 'location address is required' })
		.trim()
		.min(1, 'location address is required')
		.max(200, 'location address must be at most 200 characters'),
	lat: z
		.number({ error: 'latitude is required' })
		.min(-90, 'latitude must be between -90 and 90')
		.max(90, 'latitude must be between -90 and 90'),
	lng: z
		.number({ error: 'longitude is required' })
		.min(-180, 'longitude must be between -180 and 180')
		.max(180, 'longitude must be between -180 and 180')
});

/** Validate a location input; returns field errors keyed `location.<field>`. */
function validateLocationInput(raw: unknown): FieldError[] {
	const parsed = locationInputSchema.safeParse(raw);
	if (parsed.success) return [];
	return parsed.error.issues.map((issue) => ({
		field: `location.${String(issue.path[0] ?? 'form')}`,
		message: issue.message
	}));
}

export interface CreateWeekInput {
	releaseTime?: string | Date | null;
}

export interface AddSwimInput {
	swimDate?: string | null;
	swimTime?: string | null;
	/** Optional venue for the swim; null/undefined leaves it without one. */
	location?: SwimLocationInput | null;
}

export interface UpdateSwimLocationInput {
	/** The new location; null CLEARS the swim's location. */
	location?: SwimLocationInput | null;
}

export interface CreateWeekWithSwimsInput {
	releaseTime?: string | Date | null;
	swims?: AddSwimInput[];
}

export type CreateWeekWithSwimsResult =
	| { ok: true; weekId: string; swimIds: string[] }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] };

export interface LaneInput {
	name: string;
	spotCount: number;
}

const DEFAULT_LANES = ['High', 'Intermediate', 'Low'] as const;
const DEFAULT_SPOTS_PER_LANE = 10;

// --- Service ----------------------------------------------------------------

export class EventService {
	constructor(private readonly db: Database = defaultDb) {}

	/**
	 * Req 1: create a WEEK carrying only the single release time that gates every
	 * swim in it. A share link is created atomically so the week is immediately
	 * publicly linkable (the home page only links a swim when its week has a
	 * share link). No swims/lanes exist yet — the admin adds swims afterward.
	 */
	async createWeek(input: CreateWeekInput): Promise<CreateWeekResult> {
		const parsed = createWeekSchema.safeParse({
			releaseTime: input.releaseTime ?? undefined
		});

		if (!parsed.success) {
			const fieldErrors: FieldError[] = parsed.error.issues.map((issue) => ({
				field: String(issue.path[0] ?? 'form'),
				message: issue.message
			}));
			return { ok: false, error: 'validation', fieldErrors };
		}

		const releaseTime =
			parsed.data.releaseTime instanceof Date
				? parsed.data.releaseTime
				: new Date(parsed.data.releaseTime);

		if (isNaN(releaseTime.getTime())) {
			return {
				ok: false,
				error: 'validation',
				fieldErrors: [{ field: 'releaseTime', message: 'release time is required' }]
			};
		}

		const weekId = await this.db.transaction(async (tx) => {
			const [week] = await tx
				.insert(signupEvent)
				.values({ releaseTime })
				.returning({ id: signupEvent.id });

			// Fresh high-entropy token (~190 bits) so no week is ever a non-clickable
			// dead end. The manual share page stays idempotent via getOrCreateShareLink.
			await tx.insert(shareLink).values({ eventId: week.id, token: generateToken() });

			return week.id;
		});

		return { ok: true, weekId };
	}

	/**
	 * Create a WEEK together with its swims in ONE transaction — used by the
	 * admin "create next week from defaults" shortcut. Applies the same
	 * validation as createWeek + addSwim (release time required; each swim a
	 * valid calendar date/time, not earlier than today, at/after the release
	 * time) and seeds every swim with the default High/Intermediate/Low lanes
	 * (10 spots each). On any validation failure NOTHING is created.
	 */
	async createWeekWithSwims(
		input: CreateWeekWithSwimsInput,
		now: Date = new Date()
	): Promise<CreateWeekWithSwimsResult> {
		const releaseParsed = createWeekSchema.safeParse({
			releaseTime: input.releaseTime ?? undefined
		});
		if (!releaseParsed.success) {
			return {
				ok: false,
				error: 'validation',
				fieldErrors: releaseParsed.error.issues.map((issue) => ({
					field: String(issue.path[0] ?? 'form'),
					message: issue.message
				}))
			};
		}
		const releaseTime =
			releaseParsed.data.releaseTime instanceof Date
				? releaseParsed.data.releaseTime
				: new Date(releaseParsed.data.releaseTime);
		if (isNaN(releaseTime.getTime())) {
			return {
				ok: false,
				error: 'validation',
				fieldErrors: [{ field: 'releaseTime', message: 'release time is required' }]
			};
		}

		const fieldErrors: FieldError[] = [];
		const swims: { swimDate: string; swimTime: string; location: SwimLocationInput | null }[] =
			[];
		for (const [index, raw] of (input.swims ?? []).entries()) {
			const parsed = addSwimSchema.safeParse({
				swimDate: raw.swimDate ?? undefined,
				swimTime: raw.swimTime ?? undefined
			});
			if (!parsed.success) {
				for (const issue of parsed.error.issues) {
					fieldErrors.push({
						field: String(issue.path[0] ?? 'form'),
						message: `swim ${index + 1}: ${issue.message}`
					});
				}
				continue;
			}
			const { swimDate, swimTime } = parsed.data;
			if (swimDate < todayUtc(now)) {
				fieldErrors.push({
					field: 'swimDate',
					message: `swim ${index + 1}: swim date must not be earlier than today`
				});
			}
			if (releaseTime.getTime() > combinedSwimDatetime(swimDate, swimTime).getTime()) {
				fieldErrors.push({
					field: 'swimTime',
					message: `swim ${index + 1}: the swim must be at or after the week’s release time`
				});
			}
			let swimLocation: SwimLocationInput | null = null;
			if (raw.location != null) {
				const locParsed = locationInputSchema.safeParse(raw.location);
				if (!locParsed.success) {
					for (const issue of locParsed.error.issues) {
						fieldErrors.push({
							field: `location.${String(issue.path[0] ?? 'form')}`,
							message: `swim ${index + 1}: ${issue.message}`
						});
					}
				} else {
					swimLocation = locParsed.data;
				}
			}
			swims.push({ swimDate, swimTime, location: swimLocation });
		}
		if (fieldErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors };
		}

		return await this.db.transaction(async (tx): Promise<CreateWeekWithSwimsResult> => {
			const [week] = await tx
				.insert(signupEvent)
				.values({ releaseTime })
				.returning({ id: signupEvent.id });

			// Same atomic share-link creation as createWeek.
			await tx.insert(shareLink).values({ eventId: week.id, token: generateToken() });

			const swimIds: string[] = [];
			for (const { swimDate, swimTime, location: swimLocation } of swims) {
				const locationId = swimLocation ? await this.resolveLocationId(tx, swimLocation) : null;
				const [created] = await tx
					.insert(swim)
					.values({ eventId: week.id, swimDate, swimTime, locationId })
					.returning({ id: swim.id });

				// Identical default lane seeding as addSwim.
				for (const laneName of DEFAULT_LANES) {
					const [createdLane] = await tx
						.insert(lane)
						.values({ swimId: created.id, name: laneName, spotCount: DEFAULT_SPOTS_PER_LANE })
						.returning({ id: lane.id });

					await tx.insert(spot).values(
						Array.from({ length: DEFAULT_SPOTS_PER_LANE }, (_, i) => ({
							laneId: createdLane.id,
							position: i + 1
						}))
					);
				}
				swimIds.push(created.id);
			}

			return { ok: true, weekId: week.id, swimIds };
		});
	}

	/**
	 * Req 1/2: add a swim (a dated, timed session) to a week and auto-seed the
	 * default High/Intermediate/Low lanes (10 spots each). Validates that the swim
	 * date is not earlier than today and that the week's release time is on or
	 * before the combined swim datetime (the rule that used to be a table CHECK).
	 * Multiple swims may share a calendar date. On any violation nothing is created.
	 */
	async addSwim(
		weekId: string,
		input: AddSwimInput,
		now: Date = new Date()
	): Promise<AddSwimResult> {
		const parsed = addSwimSchema.safeParse({
			swimDate: input.swimDate ?? undefined,
			swimTime: input.swimTime ?? undefined
		});

		if (!parsed.success) {
			const fieldErrors: FieldError[] = parsed.error.issues.map((issue) => ({
				field: String(issue.path[0] ?? 'form'),
				message: issue.message
			}));
			return { ok: false, error: 'validation', fieldErrors };
		}

		const { swimDate, swimTime } = parsed.data;

		// The week must exist (it holds the release time we validate against).
		const weeks = await this.db
			.select({ id: signupEvent.id, releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId))
			.limit(1);
		if (weeks.length === 0) {
			return { ok: false, error: 'not_found', message: 'Week not found' };
		}
		const week = weeks[0];

		const fieldErrors: FieldError[] = [];

		// Req 1.2: swim date must be no earlier than today.
		if (swimDate < todayUtc(now)) {
			fieldErrors.push({
				field: 'swimDate',
				message: 'swim date must not be earlier than today'
			});
		}

		// Req 1.4: the week's release time must be on or before the swim datetime.
		const swimDatetime = combinedSwimDatetime(swimDate, swimTime);
		if (week.releaseTime.getTime() > swimDatetime.getTime()) {
			fieldErrors.push({
				field: 'swimTime',
				message: 'the swim must be at or after the week’s release time'
			});
		}

		// The optional location must be valid when given.
		let swimLocation: SwimLocationInput | null = null;
		if (input.location != null) {
			const locParsed = locationInputSchema.safeParse(input.location);
			if (!locParsed.success) {
				for (const issue of locParsed.error.issues) {
					fieldErrors.push({
						field: `location.${String(issue.path[0] ?? 'form')}`,
						message: issue.message
					});
				}
			} else {
				swimLocation = locParsed.data;
			}
		}

		if (fieldErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors };
		}

		const swimId = await this.db.transaction(async (tx) => {
			const locationId = swimLocation ? await this.resolveLocationId(tx, swimLocation) : null;
			const [created] = await tx
				.insert(swim)
				.values({ eventId: weekId, swimDate, swimTime, locationId })
				.returning({ id: swim.id });

			for (const laneName of DEFAULT_LANES) {
				const [createdLane] = await tx
					.insert(lane)
					.values({ swimId: created.id, name: laneName, spotCount: DEFAULT_SPOTS_PER_LANE })
					.returning({ id: lane.id });

				await tx.insert(spot).values(
					Array.from({ length: DEFAULT_SPOTS_PER_LANE }, (_, i) => ({
						laneId: createdLane.id,
						position: i + 1
					}))
				);
			}

			return created.id;
		});

		return { ok: true, swimId };
	}

	/**
	 * Remove a swim from a week. The DB schema cascades, so deleting the swim row
	 * also removes its lanes, spots, and claims. Scoped to the week so an id from
	 * another week cannot be removed through this week's page.
	 */
	async removeSwim(weekId: string, swimId: string): Promise<RemoveSwimResult> {
		const deleted = await this.db
			.delete(swim)
			.where(and(eq(swim.id, swimId), eq(swim.eventId, weekId)))
			.returning({ id: swim.id });

		if (deleted.length === 0) {
			return { ok: false, error: 'not_found', message: 'Swim not found in this week' };
		}
		return { ok: true };
	}

	/**
	 * Change (or clear) a swim's LOCATION. The swim must exist AND belong to the
	 * given week (scoped like removeSwim, so an id from another week cannot be
	 * edited through this week's page). A null location clears the reference;
	 * otherwise the location is validated, then resolved by name (see
	 * resolveLocationId) and the swim is pointed at it. A single guarded UPDATE
	 * does the write.
	 */
	async updateSwimLocation(
		weekId: string,
		swimId: string,
		input: UpdateSwimLocationInput
	): Promise<UpdateSwimLocationResult> {
		const swims = await this.db
			.select({ id: swim.id })
			.from(swim)
			.where(and(eq(swim.id, swimId), eq(swim.eventId, weekId)))
			.limit(1);
		if (swims.length === 0) {
			return { ok: false, error: 'not_found', message: 'Swim not found in this week' };
		}

		let locationId: string | null = null;
		if (input.location != null) {
			const fieldErrors = validateLocationInput(input.location);
			if (fieldErrors.length > 0) {
				return { ok: false, error: 'validation', fieldErrors };
			}
			locationId = await this.resolveLocationId(this.db, input.location);
		}

		await this.db.update(swim).set({ locationId }).where(eq(swim.id, swims[0].id));
		return { ok: true };
	}

	/**
	 * List every persisted location (the admin's "use a saved location" picker),
	 * ordered by name.
	 */
	async listLocations(): Promise<SwimLocationView[]> {
		return await this.db
			.select({
				locationId: location.id,
				name: location.name,
				address: location.address,
				lat: location.lat,
				lng: location.lng
			})
			.from(location)
			.orderBy(asc(location.name));
	}

	/**
	 * Resolve a location input to a location row id: find by normalized name
	 * (trimmed + lowercased — the location_name_unique index enforces it) or
	 * insert a new row. When the name matches an existing row, its address and
	 * coordinates are refreshed, so editing a swim's location updates the
	 * shared venue for every swim at it. Accepts the shared db handle or a
	 * transaction (addSwim / createWeekWithSwims resolve inside their tx).
	 */
	private async resolveLocationId(
		db: Pick<Database, 'select' | 'insert' | 'update'>,
		input: SwimLocationInput
	): Promise<string> {
		const name = input.name.trim();
		const key = name.toLowerCase();
		const findByKey = () =>
			db
				.select({ id: location.id })
				.from(location)
				.where(sql`lower(btrim(${location.name})) = ${key}`)
				.limit(1);

		const existing = await findByKey();
		if (existing.length > 0) {
			await db
				.update(location)
				.set({ address: input.address.trim(), lat: input.lat, lng: input.lng })
				.where(eq(location.id, existing[0].id));
			return existing[0].id;
		}

		try {
			const [created] = await db
				.insert(location)
				.values({ name, address: input.address.trim(), lat: input.lat, lng: input.lng })
				.returning({ id: location.id });
			return created.id;
		} catch (err) {
			// A concurrent insert won the race on the unique name index — reuse it.
			if (isUniqueViolation(err)) {
				const again = await findByKey();
				if (again.length > 0) return again[0].id;
			}
			throw err;
		}
	}

	/**
	 * Req 2.1–2.8: validate and atomically apply a lane configuration FOR A SWIM,
	 * RECONCILING it against the persisted one by lane name so unchanged lanes keep
	 * their spots and sign-ups (claims). On any validation violation the submission
	 * is rejected with a field-specific error and the previous configuration is
	 * retained unchanged. Lanes only present before are removed (cascading their
	 * claims); lanes only present in the submission are created; kept lanes
	 * grow/shrink by the spot delta. Shrinking a lane is rejected when a spot being
	 * removed still holds an active claim, so no sign-up is ever silently dropped.
	 * All writes run in one transaction.
	 */
	async replaceLaneConfiguration(
		swimId: string,
		lanes: LaneInput[]
	): Promise<ReplaceLaneConfigResult> {
		const fieldErrors = validateLaneConfiguration(lanes);
		if (fieldErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors };
		}

		// The swim must exist (otherwise there is no configuration to replace).
		const existing = await this.db
			.select({ id: swim.id })
			.from(swim)
			.where(eq(swim.id, swimId))
			.limit(1);
		if (existing.length === 0) {
			return { ok: false, error: 'not_found', message: 'Swim not found' };
		}

		// Reconcile the submitted configuration against the persisted one BY NAME
		// (names are unique within a submission, enforced above). Matching lanes are
		// KEPT so their spots — and therefore the sign-ups (claims) on them — survive
		// an edit that did not change them. Only genuine changes touch the database:
		//
		//   - a submitted name with no existing lane  -> INSERT the lane + its spots;
		//   - an existing lane absent from the submit  -> DELETE it (cascades claims);
		//   - a kept lane whose spot count GREW        -> add the extra higher-position
		//     spots only;
		//   - a kept lane whose spot count SHRANK      -> remove only the now-excess
		//     highest-position spots, but ONLY if none of them holds an ACTIVE claim;
		//     if a to-be-removed spot has an active sign-up, REJECT the whole save so
		//     no one is silently dropped.
		const now = new Date();
		const normalizedKey = (name: string) => name.trim().toLowerCase();

		const existingLanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.swimId, swimId));
		const existingByKey = new Map(existingLanes.map((l) => [normalizedKey(l.name), l]));

		// Pre-flight the shrink-with-active-claims check OUTSIDE the write so a
		// rejection leaves the persisted configuration untouched.
		const conflictErrors: FieldError[] = [];
		for (let i = 0; i < lanes.length; i++) {
			const submitted = lanes[i];
			const match = existingByKey.get(normalizedKey(submitted.name));
			if (!match || submitted.spotCount >= match.spotCount) continue;

			const blocking = await this.db
				.select({ id: claim.id })
				.from(spot)
				.innerJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
				.where(and(eq(spot.laneId, match.id), sql`${spot.position} > ${submitted.spotCount}`))
				.limit(1);
			if (blocking.length > 0) {
				conflictErrors.push({
					field: `lanes[${i}].spotCount`,
					message:
						'cannot shrink this lane: a spot being removed still has a sign-up. Remove that person first.'
				});
			}
		}
		if (conflictErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors: conflictErrors };
		}

		const submittedKeys = new Set(lanes.map((l) => normalizedKey(l.name)));

		await this.db.transaction(async (tx) => {
			// Remove lanes the admin dropped from the submission (cascades their spots
			// and claims). Untouched lanes are never deleted.
			const removedLaneIds = existingLanes
				.filter((l) => !submittedKeys.has(normalizedKey(l.name)))
				.map((l) => l.id);
			if (removedLaneIds.length > 0) {
				await tx.delete(lane).where(inArray(lane.id, removedLaneIds));
			}

			for (const l of lanes) {
				const trimmedName = l.name.trim();
				const match = existingByKey.get(normalizedKey(l.name));

				if (!match) {
					// New lane: insert it with a full set of spots.
					const [createdLane] = await tx
						.insert(lane)
						.values({ swimId, name: trimmedName, spotCount: l.spotCount })
						.returning({ id: lane.id });
					await tx.insert(spot).values(
						Array.from({ length: l.spotCount }, (_, i) => ({
							laneId: createdLane.id,
							position: i + 1
						}))
					);
					continue;
				}

				// Kept lane: keep the row (and its surviving spots + claims). Update the
				// stored name/spot count, then add or trim spots only by the delta.
				if (match.name !== trimmedName || match.spotCount !== l.spotCount) {
					await tx
						.update(lane)
						.set({ name: trimmedName, spotCount: l.spotCount })
						.where(eq(lane.id, match.id));
				}

				if (l.spotCount > match.spotCount) {
					await tx.insert(spot).values(
						Array.from({ length: l.spotCount - match.spotCount }, (_, i) => ({
							laneId: match.id,
							position: match.spotCount + i + 1
						}))
					);
				} else if (l.spotCount < match.spotCount) {
					await tx
						.delete(spot)
						.where(and(eq(spot.laneId, match.id), sql`position > ${l.spotCount}`));
				}
			}
		});

		return { ok: true };
	}

	/**
	 * Req 3.1, 3.2, 3.5: return the existing share-link token for a WEEK if one
	 * exists, otherwise generate a globally unique high-entropy token. Errors if
	 * the week does not exist.
	 */
	async getOrCreateShareLink(weekId: string): Promise<GetOrCreateShareLinkResult> {
		const week = await this.db
			.select({ id: signupEvent.id })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId))
			.limit(1);
		if (week.length === 0) {
			return { ok: false, error: 'not_found', message: 'Week not found' };
		}

		const existing = await this.db
			.select({ token: shareLink.token })
			.from(shareLink)
			.where(eq(shareLink.eventId, weekId))
			.limit(1);
		if (existing.length > 0) {
			return { ok: true, token: existing[0].token };
		}

		for (let attempt = 0; attempt < 5; attempt++) {
			const token = generateToken();
			try {
				const [row] = await this.db
					.insert(shareLink)
					.values({ eventId: weekId, token })
					.returning({ token: shareLink.token });
				return { ok: true, token: row.token };
			} catch (err) {
				if (isUniqueViolation(err)) {
					const again = await this.db
						.select({ token: shareLink.token })
						.from(shareLink)
						.where(eq(shareLink.eventId, weekId))
						.limit(1);
					if (again.length > 0) return { ok: true, token: again[0].token };
					continue; // token collision — try a fresh token
				}
				throw err;
			}
		}
		throw new Error('Failed to generate a unique share-link token');
	}

	/**
	 * Req 3.3, 3.4: resolve a share-link token to its WEEK, returning the week plus
	 * every swim (ordered by date then time), each swim carrying its lanes with
	 * availability and the public occupant list. A not-found result for an unknown
	 * token.
	 */
	async resolveShareLink(token: string, now: Date = new Date()): Promise<ResolveShareLinkResult> {
		const rows = await this.db
			.select({ id: signupEvent.id, releaseTime: signupEvent.releaseTime })
			.from(shareLink)
			.innerJoin(signupEvent, eq(shareLink.eventId, signupEvent.id))
			.where(eq(shareLink.token, token))
			.limit(1);

		if (rows.length === 0) {
			return { ok: false, error: 'not_found', message: 'The week could not be found' };
		}

		const week = rows[0];
		const swims = await this.swimsWithOccupants(week.id, now);
		return { ok: true, week, swims };
	}

	/**
	 * Cheap membership check for form actions: does `swimId` belong to the week
	 * that `token` resolves to? ONE joined query on the happy path (the actions
	 * only need to validate the posted swim, not the whole week view, so they use
	 * this instead of the full `resolveShareLink`); a second query runs only on
	 * the failure path to distinguish an unknown link from an unknown swim.
	 */
	async checkShareLinkSwim(token: string, swimId: string): Promise<ShareLinkSwimCheckResult> {
		const rows = await this.db
			.select({ id: swim.id })
			.from(shareLink)
			.innerJoin(signupEvent, eq(shareLink.eventId, signupEvent.id))
			.innerJoin(swim, eq(swim.eventId, signupEvent.id))
			.where(and(eq(shareLink.token, token), eq(swim.id, swimId)))
			.limit(1);
		if (rows.length > 0) return { ok: true };

		const link = await this.db
			.select({ id: shareLink.id })
			.from(shareLink)
			.where(eq(shareLink.token, token))
			.limit(1);
		if (link.length === 0) {
			return {
				ok: false,
				error: 'link_not_found',
				message: 'This sign-up link could not be found.'
			};
		}
		return { ok: false, error: 'swim_not_found', message: 'This swim could not be found.' };
	}

	/**
	 * Public attendee-list view for a whole week: each swim (ordered by date then
	 * time) with its lanes, each lane carrying availability and the display names
	 * of members with an active claim (confirmed, or reserved and not yet expired).
	 *
	 * The lane/availability/occupant data for the WHOLE week is fetched in three
	 * batched queries (lanes, active-claim counts, occupant rows) instead of three
	 * queries PER SWIM — on a serverless host every query is a network round trip
	 * to the database, so the old per-swim loop multiplied that cost on every page
	 * load and every form-action revalidation.
	 */
	async swimsWithOccupants(weekId: string, now: Date = new Date()): Promise<SwimWithOccupants[]> {
		const swims = await this.db
			.select({
				id: swim.id,
				swimDate: swim.swimDate,
				swimTime: swim.swimTime,
				locationId: swim.locationId
			})
			.from(swim)
			.where(eq(swim.eventId, weekId))
			.orderBy(asc(swim.swimDate), asc(swim.swimTime));
		if (swims.length === 0) return [];

		const locationById = await this.locationsById(swims.map((s) => s.locationId));

		const swimIds = swims.map((s) => s.id);
		const lanes = await this.db
			.select({ id: lane.id, swimId: lane.swimId, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(inArray(lane.swimId, swimIds));
		if (lanes.length === 0) {
			return swims.map((s) => ({
				swimId: s.id,
				swimDate: s.swimDate,
				swimTime: s.swimTime,
				location: s.locationId ? (locationById.get(s.locationId) ?? null) : null,
				lanes: []
			}));
		}
		const laneIds = lanes.map((l) => l.id);

		const counts = await this.db
			.select({ laneId: spot.laneId, active: sql<number>`count(${claim.id})::int` })
			.from(spot)
			.innerJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
			.where(inArray(spot.laneId, laneIds))
			.groupBy(spot.laneId);

		const claimRows = await this.db
			.select({
				laneId: spot.laneId,
				display: claim.memberDisplay,
				adminAdded: claim.adminAdded
			})
			.from(spot)
			.innerJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
			.where(inArray(spot.laneId, laneIds))
			.orderBy(asc(claim.reservedAt));

		const activeByLane = new Map(counts.map((c) => [c.laneId, Number(c.active)]));
		const occupantsByLane = new Map<string, LaneOccupant[]>();
		for (const row of claimRows) {
			const list = occupantsByLane.get(row.laneId) ?? [];
			list.push({ display: row.display, adminAdded: row.adminAdded ?? false });
			occupantsByLane.set(row.laneId, list);
		}

		const lanesBySwim = new Map<string, LaneWithOccupants[]>();
		for (const l of lanes) {
			const active = activeByLane.get(l.id) ?? 0;
			const entry: LaneWithOccupants = {
				laneId: l.id,
				name: l.name,
				spotCount: l.spotCount,
				available: Math.max(0, l.spotCount - active),
				occupants: occupantsByLane.get(l.id) ?? []
			};
			const list = lanesBySwim.get(l.swimId) ?? [];
			list.push(entry);
			lanesBySwim.set(l.swimId, list);
		}

		return swims.map((s) => ({
			swimId: s.id,
			swimDate: s.swimDate,
			swimTime: s.swimTime,
			location: s.locationId ? (locationById.get(s.locationId) ?? null) : null,
			lanes: lanesBySwim.get(s.id) ?? []
		}));
	}

	/**
	 * Batch-fetch the locations referenced by the given (possibly null) ids into
	 * a Map keyed by location id — one query for a whole week instead of one per
	 * swim (same serverless round-trip reasoning as the lane/occupant batches).
	 */
	private async locationsById(
		locationIds: (string | null)[]
	): Promise<Map<string, SwimLocationView>> {
		const ids = [...new Set(locationIds.filter((id): id is string => id !== null))];
		if (ids.length === 0) return new Map();
		const rows = await this.db
			.select({
				locationId: location.id,
				name: location.name,
				address: location.address,
				lat: location.lat,
				lng: location.lng
			})
			.from(location)
			.where(inArray(location.id, ids));
		return new Map(rows.map((r) => [r.locationId, r]));
	}

	/**
	 * Public attendee-list view for ONE swim: per lane, the display names of
	 * members with an active claim. Used to show who has already signed up.
	 */
	async laneOccupants(swimId: string, now: Date = new Date()): Promise<LaneWithOccupants[]> {
		const lanes = await this.laneAvailability(swimId, now);
		if (lanes.length === 0) return [];

		const laneIds = lanes.map((l) => l.laneId);

		const claimRows = await this.db
			.select({
				laneId: spot.laneId,
				display: claim.memberDisplay,
				adminAdded: claim.adminAdded
			})
			.from(spot)
			.innerJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
			.where(inArray(spot.laneId, laneIds))
			.orderBy(asc(claim.reservedAt));

		const byLane = new Map<string, LaneOccupant[]>();
		for (const row of claimRows) {
			const list = byLane.get(row.laneId) ?? [];
			list.push({ display: row.display, adminAdded: row.adminAdded ?? false });
			byLane.set(row.laneId, list);
		}

		return lanes.map((l) => ({
			...l,
			occupants: byLane.get(l.laneId) ?? []
		}));
	}

	/**
	 * Req 6.5: return a WEEK with every swim, and for each swim every lane and spot;
	 * each occupied spot (one with an active claim) carries the claiming member's
	 * display identity, and unoccupied spots are available (occupantDisplay = null).
	 */
	async getWeekForAdmin(weekId: string, now: Date = new Date()): Promise<GetWeekForAdminResult> {
		const weeks = await this.db
			.select({ id: signupEvent.id, releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId))
			.limit(1);
		if (weeks.length === 0) {
			return { ok: false, error: 'not_found', message: 'Week not found' };
		}
		const week = weeks[0];

		const swims = await this.db
			.select({
				id: swim.id,
				swimDate: swim.swimDate,
				swimTime: swim.swimTime,
				locationId: swim.locationId
			})
			.from(swim)
			.where(eq(swim.eventId, weekId))
			.orderBy(asc(swim.swimDate), asc(swim.swimTime));

		const locationById = await this.locationsById(swims.map((s) => s.locationId));

		const swimViews: AdminSwimView[] = [];
		for (const s of swims) {
			const lanes = await this.adminLaneViews(s.id, now);
			swimViews.push({
				swimId: s.id,
				swimDate: s.swimDate,
				swimTime: s.swimTime,
				location: s.locationId ? (locationById.get(s.locationId) ?? null) : null,
				lanes
			});
		}

		return { ok: true, week, swims: swimViews };
	}

	/** Build the admin lane/spot projection for a single swim. */
	private async adminLaneViews(swimId: string, now: Date): Promise<AdminLaneView[]> {
		const lanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.swimId, swimId));

		const laneIds = lanes.map((l) => l.id);
		if (laneIds.length === 0) return [];

		const spotRows = await this.db
			.select({
				spotId: spot.id,
				laneId: spot.laneId,
				position: spot.position,
				occupantDisplay: claim.memberDisplay,
				claimId: claim.id,
				adminAdded: claim.adminAdded
			})
			.from(spot)
			.leftJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
			.where(inArray(spot.laneId, laneIds));

		const byLane = new Map<string, AdminSpotView[]>();
		for (const row of spotRows) {
			const list = byLane.get(row.laneId) ?? [];
			list.push({
				spotId: row.spotId,
				position: row.position,
				occupantDisplay: row.occupantDisplay ?? null,
				claimId: row.claimId ?? null,
				adminAdded: row.adminAdded ?? false
			});
			byLane.set(row.laneId, list);
		}

		return lanes.map((l) => ({
			laneId: l.id,
			name: l.name,
			spotCount: l.spotCount,
			spots: (byLane.get(l.id) ?? []).sort((a, b) => a.position - b.position)
		}));
	}

	/**
	 * Delete a whole week. The DB schema cascades, so removing the signup_event
	 * row also removes its swims, lanes, spots, claims, and share link. Returns
	 * not_found when no week matched the given id.
	 */
	async deleteWeek(weekId: string): Promise<DeleteWeekResult> {
		const deleted = await this.db
			.delete(signupEvent)
			.where(eq(signupEvent.id, weekId))
			.returning({ id: signupEvent.id });

		if (deleted.length === 0) {
			return { ok: false, error: 'not_found', message: 'Week not found' };
		}

		return { ok: true };
	}

	/**
	 * Change a week's release time (the single moment that gates claiming for the
	 * whole week). The new release must be a valid moment and must stay on or
	 * before EVERY existing swim's datetime — the same Req 1.4 invariant addSwim
	 * enforces at creation time — otherwise the update is rejected as validation
	 * and nothing changes. A single guarded UPDATE does the write.
	 */
	async updateWeekReleaseTime(
		weekId: string,
		input: UpdateWeekReleaseTimeInput
	): Promise<UpdateWeekReleaseTimeResult> {
		const parsed = createWeekSchema.safeParse({
			releaseTime: input.releaseTime ?? undefined
		});
		if (!parsed.success) {
			return {
				ok: false,
				error: 'validation',
				fieldErrors: parsed.error.issues.map((issue) => ({
					field: String(issue.path[0] ?? 'form'),
					message: issue.message
				}))
			};
		}
		const releaseTime =
			parsed.data.releaseTime instanceof Date
				? parsed.data.releaseTime
				: new Date(parsed.data.releaseTime);
		if (isNaN(releaseTime.getTime())) {
			return {
				ok: false,
				error: 'validation',
				fieldErrors: [{ field: 'releaseTime', message: 'release time is required' }]
			};
		}

		const weeks = await this.db
			.select({ id: signupEvent.id })
			.from(signupEvent)
			.where(eq(signupEvent.id, weekId))
			.limit(1);
		if (weeks.length === 0) {
			return { ok: false, error: 'not_found', message: 'Week not found' };
		}

		// Req 1.4 re-checked against the existing swims: the release must be on or
		// before every swim datetime, exactly as addSwim validates at insert time.
		const swims = await this.db
			.select({ swimDate: swim.swimDate, swimTime: swim.swimTime })
			.from(swim)
			.where(eq(swim.eventId, weekId));
		for (const s of swims) {
			if (releaseTime.getTime() > combinedSwimDatetime(s.swimDate, s.swimTime).getTime()) {
				return {
					ok: false,
					error: 'validation',
					fieldErrors: [
						{
							field: 'releaseTime',
							message: `release time must be on or before every swim (${s.swimDate} ${s.swimTime} is earlier)`
						}
					]
				};
			}
		}

		const updated = await this.db
			.update(signupEvent)
			.set({ releaseTime })
			.where(eq(signupEvent.id, weekId))
			.returning({ releaseTime: signupEvent.releaseTime });

		return { ok: true, releaseTime: updated[0].releaseTime };
	}

	/**
	 * List all weeks for the admin index, each with its release time, swim count,
	 * and the date range of its swims, ordered by the earliest swim date (weeks
	 * with no swims sort last by release time). A plain read with no expected
	 * failure modes, so it returns an array directly.
	 */
	async listWeeks(): Promise<WeekListItem[]> {
		const weeks = await this.db
			.select({ id: signupEvent.id, releaseTime: signupEvent.releaseTime })
			.from(signupEvent)
			.orderBy(asc(signupEvent.releaseTime));

		if (weeks.length === 0) return [];

		const weekIds = weeks.map((w) => w.id);

		const swimAgg = await this.db
			.select({
				eventId: swim.eventId,
				count: sql<number>`count(${swim.id})::int`,
				first: sql<string | null>`min(${swim.swimDate})`,
				last: sql<string | null>`max(${swim.swimDate})`
			})
			.from(swim)
			.where(inArray(swim.eventId, weekIds))
			.groupBy(swim.eventId);

		const aggByWeek = new Map(swimAgg.map((a) => [a.eventId, a]));

		const items: WeekListItem[] = weeks.map((w) => {
			const agg = aggByWeek.get(w.id);
			return {
				id: w.id,
				releaseTime: w.releaseTime,
				swimCount: agg ? Number(agg.count) : 0,
				firstSwimDate: agg?.first ?? null,
				lastSwimDate: agg?.last ?? null
			};
		});

		// Order by earliest swim date ascending; weeks with no swims sort last.
		items.sort((a, b) => {
			if (a.firstSwimDate === null && b.firstSwimDate === null) {
				return a.releaseTime.getTime() - b.releaseTime.getTime();
			}
			if (a.firstSwimDate === null) return 1;
			if (b.firstSwimDate === null) return -1;
			return a.firstSwimDate < b.firstSwimDate ? -1 : a.firstSwimDate > b.firstSwimDate ? 1 : 0;
		});

		return items;
	}

	/**
	 * Reusable availability helper (Req 3.3, 5.3) FOR ONE SWIM. Per lane,
	 * available = spot_count − number of active claims, where a claim is active
	 * when its status is 'confirmed', or 'reserved' with expires_at > now().
	 */
	async laneAvailability(swimId: string, now: Date = new Date()): Promise<LaneAvailability[]> {
		const lanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.swimId, swimId));
		if (lanes.length === 0) return [];

		const laneIds = lanes.map((l) => l.id);

		const counts = await this.db
			.select({ laneId: spot.laneId, active: sql<number>`count(${claim.id})::int` })
			.from(spot)
			.innerJoin(claim, and(eq(claim.spotId, spot.id), activeClaimCondition(now)))
			.where(inArray(spot.laneId, laneIds))
			.groupBy(spot.laneId);

		const activeByLane = new Map(counts.map((c) => [c.laneId, Number(c.active)]));

		return lanes.map((l) => {
			const active = activeByLane.get(l.id) ?? 0;
			return {
				laneId: l.id,
				name: l.name,
				spotCount: l.spotCount,
				available: Math.max(0, l.spotCount - active)
			};
		});
	}
}

// --- Shared helpers ---------------------------------------------------------

/**
 * SQL predicate for an active claim under the lazy-expiry rule:
 * confirmed, or reserved with expires_at strictly after now().
 *
 * Exported so ClaimService shares the EXACT same free/active rule as
 * EventService (Req 3.3, 4.4, 5.3). A `reserved` claim whose
 * `expires_at <= now()` is treated as inactive (lazy expiry-on-read).
 */
export function activeClaimCondition(now: Date) {
	const nowIso = now.toISOString();
	return sql`(${claim.status} = 'confirmed' or (${claim.status} = 'reserved' and (${claim.expiresAt} is null or ${claim.expiresAt} > ${nowIso}::timestamptz)))`;
}

const laneConfigItemSchema = z.object({
	name: z.string(),
	spotCount: z.number()
});

/**
 * Validate a lane configuration against Req 2.1–2.7. Returns an array of
 * field-specific errors (empty when valid). Validation is pure (no DB access),
 * so the previously persisted configuration is only touched on success.
 */
export function validateLaneConfiguration(lanes: unknown): FieldError[] {
	const errors: FieldError[] = [];

	if (!Array.isArray(lanes)) {
		return [{ field: 'lanes', message: 'a lane configuration is required' }];
	}

	// Req 2.4: at least one lane.
	if (lanes.length === 0) {
		return [{ field: 'lanes', message: 'at least one lane is required' }];
	}
	// Req 2.5: at most 20 lanes.
	if (lanes.length > 20) {
		errors.push({ field: 'lanes', message: 'a maximum of 20 lanes is allowed' });
	}

	const seenNames = new Set<string>();
	lanes.forEach((raw, index) => {
		const parsed = laneConfigItemSchema.safeParse(raw);
		if (!parsed.success) {
			errors.push({
				field: `lanes[${index}]`,
				message: 'each lane requires a name and a spot count'
			});
			return;
		}
		const { name, spotCount } = parsed.data;
		const trimmed = typeof name === 'string' ? name.trim() : '';

		// Req 2.3 / 2.7: name 1..40 after trimming, unique within the submission.
		if (trimmed.length < 1) {
			errors.push({ field: `lanes[${index}].name`, message: 'lane name must not be empty' });
		} else if (trimmed.length > 40) {
			errors.push({
				field: `lanes[${index}].name`,
				message: 'lane name must be at most 40 characters'
			});
		} else {
			const key = trimmed.toLowerCase();
			if (seenNames.has(key)) {
				errors.push({
					field: `lanes[${index}].name`,
					message: `duplicate lane name: ${trimmed}`
				});
			}
			seenNames.add(key);
		}

		// Req 2.2 / 2.6: spot count is an integer in 1..50.
		if (!Number.isInteger(spotCount)) {
			errors.push({
				field: `lanes[${index}].spotCount`,
				message: 'spot count must be an integer between 1 and 50'
			});
		} else if (spotCount < 1 || spotCount > 50) {
			errors.push({
				field: `lanes[${index}].spotCount`,
				message: 'spot count must be between 1 and 50'
			});
		}
	});

	return errors;
}

/** Base62 alphabet for share-link tokens. */
const BASE62 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/**
 * Generate a high-entropy base62 token (Req 3.1). 32 random bytes mapped to
 * base62 yield a 43-character token (>= 22 chars) with ~190 bits of entropy.
 */
export function generateToken(): string {
	const bytes = randomBytes(32);
	let out = '';
	for (const b of bytes) {
		out += BASE62[b % 62];
	}
	return out;
}

/**
 * True when the error (or any error in its `cause` chain) is a PostgreSQL
 * unique-violation (SQLSTATE 23505). Drizzle may wrap the driver error, so the
 * `code` can live on `err.cause` rather than the top-level thrown error.
 */
function isUniqueViolation(err: unknown): boolean {
	let current: unknown = err;
	for (let depth = 0; depth < 5 && current != null; depth++) {
		if (
			typeof current === 'object' &&
			'code' in current &&
			(current as { code: unknown }).code === '23505'
		) {
			return true;
		}
		current =
			typeof current === 'object' && 'cause' in current
				? (current as { cause: unknown }).cause
				: undefined;
	}
	return false;
}
