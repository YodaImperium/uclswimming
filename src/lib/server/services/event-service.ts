// src/lib/server/services/event-service.ts
//
// EventService — the only code (together with the other services) that touches
// the database for signup-event, lane, spot, share-link, and admin-view logic.
//
// Covers Requirements 1 (create event), 2 (lane configuration), 3 (share links)
// and 6.5 (admin occupied-spot view). Inputs are validated with Zod and expected
// failures are returned as discriminated results ({ ok: true, ... } |
// { ok: false, error }) rather than thrown, per the design's Error Handling
// section. All multi-row writes run inside a single transaction.

import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { db as defaultDb } from '../db';
import { claim, lane, shareLink, signupEvent, spot } from '../db/schema';

/** The Drizzle database handle type (shared singleton or a transaction). */
export type Database = typeof defaultDb;

// --- Result types -----------------------------------------------------------

/** A single field-level validation error. */
export interface FieldError {
	field: string;
	message: string;
}

export type CreateEventResult =
	| { ok: true; eventId: string }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] };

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

export type ResolveShareLinkResult =
	| {
			ok: true;
			event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
			lanes: LaneAvailability[];
	  }
	| { ok: false; error: 'not_found'; message: string };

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

export type DeleteEventResult = { ok: true } | { ok: false; error: 'not_found'; message: string };

export type GetEventForAdminResult =
	| {
			ok: true;
			event: { id: string; swimDate: string; swimTime: string; releaseTime: Date };
			lanes: AdminLaneView[];
	  }
	| { ok: false; error: 'not_found'; message: string };

/** A signup event summarized for the admin index listing. */
export interface EventListItem {
	id: string;
	swimDate: string;
	swimTime: string;
	releaseTime: Date;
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
 * be compared with the release time. Mirrors the DB `release_before_swim` CHECK.
 *
 * Exported so HomePageService uses the EXACT same UTC convention
 * (`${swimDate}T${swimTime}Z`) when comparing swim datetimes with `now`,
 * keeping the whole system's datetime comparisons consistent.
 */
export function combinedSwimDatetime(swimDate: string, swimTime: string): Date {
	const time = swimTime.length === 5 ? `${swimTime}:00` : swimTime;
	return new Date(`${swimDate}T${time}Z`);
}

const createEventSchema = z.object({
	swimDate: z
		.string({ error: 'swim date is required' })
		.trim()
		.min(1, 'swim date is required')
		.regex(dateOnly, 'swim date must be a calendar date (YYYY-MM-DD)'),
	swimTime: z
		.string({ error: 'swim time is required' })
		.trim()
		.min(1, 'swim time is required')
		.regex(timeOfDay, 'swim time must be a time of day (HH:MM)'),
	releaseTime: z
		.union([z.string(), z.date()], { error: 'release time is required' })
		.refine((v) => (v instanceof Date ? !isNaN(v.getTime()) : v.trim().length > 0), {
			message: 'release time is required'
		})
});

export interface CreateEventInput {
	swimDate?: string | null;
	swimTime?: string | null;
	releaseTime?: string | Date | null;
}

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
	 * Req 1.1–1.5: create a signup event with the default High/Intermediate/Low
	 * lanes (10 spots each). Validates required fields and the release-time
	 * ordering before writing anything; on any violation nothing is created.
	 */
	async createEvent(input: CreateEventInput, now: Date = new Date()): Promise<CreateEventResult> {
		const fieldErrors: FieldError[] = [];

		const parsed = createEventSchema.safeParse({
			swimDate: input.swimDate ?? undefined,
			swimTime: input.swimTime ?? undefined,
			releaseTime: input.releaseTime ?? undefined
		});

		if (!parsed.success) {
			for (const issue of parsed.error.issues) {
				const field = String(issue.path[0] ?? 'form');
				fieldErrors.push({ field, message: issue.message });
			}
			return { ok: false, error: 'validation', fieldErrors };
		}

		const { swimDate, swimTime } = parsed.data;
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

		// Req 1.2: swim date must be no earlier than today.
		if (swimDate < todayUtc(now)) {
			fieldErrors.push({
				field: 'swimDate',
				message: 'swim date must not be earlier than today'
			});
		}

		// Req 1.4: release time must be on or before the combined swim datetime.
		const swimDatetime = combinedSwimDatetime(swimDate, swimTime);
		if (releaseTime.getTime() > swimDatetime.getTime()) {
			fieldErrors.push({
				field: 'releaseTime',
				message: 'release time must be on or before the swim date and time'
			});
		}

		if (fieldErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors };
		}

		const eventId = await this.db.transaction(async (tx) => {
			const [event] = await tx
				.insert(signupEvent)
				.values({ swimDate, swimTime, releaseTime })
				.returning({ id: signupEvent.id });

			// Every event is publicly linkable from the home page, which only makes a
			// swim card clickable when a share link exists. Create one atomically with
			// the event (fresh high-entropy token, ~190 bits) so no event is ever a
			// non-clickable dead end. The manual share page stays idempotent via
			// getOrCreateShareLink.
			await tx.insert(shareLink).values({ eventId: event.id, token: generateToken() });

			for (const laneName of DEFAULT_LANES) {
				const [createdLane] = await tx
					.insert(lane)
					.values({ eventId: event.id, name: laneName, spotCount: DEFAULT_SPOTS_PER_LANE })
					.returning({ id: lane.id });

				await tx.insert(spot).values(
					Array.from({ length: DEFAULT_SPOTS_PER_LANE }, (_, i) => ({
						laneId: createdLane.id,
						position: i + 1
					}))
				);
			}

			return event.id;
		});

		return { ok: true, eventId };
	}

	/**
	 * Req 2.1–2.8: validate and atomically apply a lane configuration, RECONCILING
	 * it against the persisted one by lane name so unchanged lanes keep their spots
	 * and sign-ups (claims). On any validation violation the submission is rejected
	 * with a field-specific error and the previous configuration is retained
	 * unchanged. Lanes only present before are removed (cascading their claims);
	 * lanes only present in the submission are created; kept lanes grow/shrink by
	 * the spot delta. Shrinking a lane is rejected when a spot being removed still
	 * holds an active claim, so no sign-up is ever silently dropped. All writes run
	 * in one transaction.
	 */
	async replaceLaneConfiguration(
		eventId: string,
		lanes: LaneInput[]
	): Promise<ReplaceLaneConfigResult> {
		const fieldErrors = validateLaneConfiguration(lanes);
		if (fieldErrors.length > 0) {
			return { ok: false, error: 'validation', fieldErrors };
		}

		// The event must exist (otherwise there is no configuration to replace).
		const existing = await this.db
			.select({ id: signupEvent.id })
			.from(signupEvent)
			.where(eq(signupEvent.id, eventId))
			.limit(1);
		if (existing.length === 0) {
			return { ok: false, error: 'not_found', message: 'Signup event not found' };
		}

		// Reconcile the submitted configuration against the persisted one BY NAME
		// (names are unique within a submission, enforced above). Matching lanes are
		// KEPT so their spots — and therefore the sign-ups (claims) on them — survive
		// an edit that did not change them. Only genuine changes touch the database:
		//
		//   - a submitted name with no existing lane  -> INSERT the lane + its spots;
		//   - an existing lane absent from the submit  -> DELETE it (cascades claims),
		//     i.e. the admin explicitly removed that lane;
		//   - a kept lane whose spot count GREW        -> add the extra higher-position
		//     spots only;
		//   - a kept lane whose spot count SHRANK      -> remove only the now-excess
		//     highest-position spots, but ONLY if none of them holds an ACTIVE claim;
		//     if a to-be-removed spot has an active sign-up, REJECT the whole save so
		//     no one is silently dropped.
		//
		// This replaces the previous delete-all/recreate, which wiped every sign-up
		// even for unchanged lanes.
		const now = new Date();
		const normalizedKey = (name: string) => name.trim().toLowerCase();

		const existingLanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.eventId, eventId));
		const existingByKey = new Map(existingLanes.map((l) => [normalizedKey(l.name), l]));

		// Pre-flight the shrink-with-active-claims check OUTSIDE the write so a
		// rejection leaves the persisted configuration untouched. For each kept lane
		// that is shrinking, a removed spot is one whose position exceeds the new
		// count; if any such spot still has an active claim we cannot drop it.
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
						"cannot shrink this lane: a spot being removed still has a sign-up. Remove that person first."
				});
			}
		}
		if (conflictErrors.length > 0) {
			return { ok: false, error: "validation", fieldErrors: conflictErrors };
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
						.values({ eventId, name: trimmedName, spotCount: l.spotCount })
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
				// stored name to the submitted casing/spot count, then add or trim spots
				// only by the delta.
				if (match.name !== trimmedName || match.spotCount !== l.spotCount) {
					await tx
						.update(lane)
						.set({ name: trimmedName, spotCount: l.spotCount })
						.where(eq(lane.id, match.id));
				}

				if (l.spotCount > match.spotCount) {
					// Grow: append the new higher-position spots (existing ones untouched).
					await tx.insert(spot).values(
						Array.from({ length: l.spotCount - match.spotCount }, (_, i) => ({
							laneId: match.id,
							position: match.spotCount + i + 1
						}))
					);
				} else if (l.spotCount < match.spotCount) {
					// Shrink: delete only the now-excess highest-position spots (the
					// pre-flight above guarantees none holds an active claim). Any
					// released/expired claim on those spots cascades away.
					await tx
						.delete(spot)
						.where(and(eq(spot.laneId, match.id), sql`position > ${l.spotCount}`));
				}
			}
		});

		return { ok: true };
	}

	/**
	 * Req 3.1, 3.2, 3.5: return the existing share-link token for an event if one
	 * exists, otherwise generate a globally unique high-entropy token. Errors if
	 * the event does not exist.
	 */
	async getOrCreateShareLink(eventId: string): Promise<GetOrCreateShareLinkResult> {
		const event = await this.db
			.select({ id: signupEvent.id })
			.from(signupEvent)
			.where(eq(signupEvent.id, eventId))
			.limit(1);
		if (event.length === 0) {
			return { ok: false, error: 'not_found', message: 'Signup event not found' };
		}

		const existing = await this.db
			.select({ token: shareLink.token })
			.from(shareLink)
			.where(eq(shareLink.eventId, eventId))
			.limit(1);
		if (existing.length > 0) {
			// Req 3.2: idempotent — return the existing token.
			return { ok: true, token: existing[0].token };
		}

		// Generate a unique token, retrying on the (astronomically unlikely)
		// event_id or token unique-violation if a concurrent request created one.
		for (let attempt = 0; attempt < 5; attempt++) {
			const token = generateToken();
			try {
				const [row] = await this.db
					.insert(shareLink)
					.values({ eventId, token })
					.returning({ token: shareLink.token });
				return { ok: true, token: row.token };
			} catch (err) {
				if (isUniqueViolation(err)) {
					// Another request may have created the link for this event, or a
					// token collided. Re-read; if a link now exists, return it.
					const again = await this.db
						.select({ token: shareLink.token })
						.from(shareLink)
						.where(eq(shareLink.eventId, eventId))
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
	 * Req 3.3, 3.4: resolve a share-link token to its event, returning each lane
	 * with its available-spot count, or a not-found result.
	 */
	async resolveShareLink(token: string, now: Date = new Date()): Promise<ResolveShareLinkResult> {
		const rows = await this.db
			.select({
				id: signupEvent.id,
				swimDate: signupEvent.swimDate,
				swimTime: signupEvent.swimTime,
				releaseTime: signupEvent.releaseTime
			})
			.from(shareLink)
			.innerJoin(signupEvent, eq(shareLink.eventId, signupEvent.id))
			.where(eq(shareLink.token, token))
			.limit(1);

		if (rows.length === 0) {
			return { ok: false, error: 'not_found', message: 'The signup event could not be found' };
		}

		const event = rows[0];
		const lanes = await this.laneAvailability(event.id, now);
		return { ok: true, event, lanes };
	}

	/**
	 * Public attendee-list view: per lane, the display names of members with an
	 * active claim (confirmed, or reserved and not yet expired). Used by the
	 * share-link claim page to show who has already signed up for each lane.
	 */
	async laneOccupants(eventId: string, now: Date = new Date()): Promise<LaneWithOccupants[]> {
		const lanes = await this.laneAvailability(eventId, now);
		if (lanes.length === 0) return [];

		const laneIds = lanes.map((l) => l.laneId);

		// Active claims per lane, joined through spot.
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
	 * Req 6.5: return the event with every lane and spot; each occupied spot
	 * (one with an active claim) carries the claiming member's display identity,
	 * and unoccupied spots are available (occupantDisplay = null).
	 */
	async getEventForAdmin(eventId: string, now: Date = new Date()): Promise<GetEventForAdminResult> {
		const events = await this.db
			.select({
				id: signupEvent.id,
				swimDate: signupEvent.swimDate,
				swimTime: signupEvent.swimTime,
				releaseTime: signupEvent.releaseTime
			})
			.from(signupEvent)
			.where(eq(signupEvent.id, eventId))
			.limit(1);
		if (events.length === 0) {
			return { ok: false, error: 'not_found', message: 'Signup event not found' };
		}
		const event = events[0];

		const lanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.eventId, eventId));

		const laneIds = lanes.map((l) => l.id);
		if (laneIds.length === 0) {
			return { ok: true, event, lanes: [] };
		}

		// All spots for these lanes, each left-joined to its active claim (if any).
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

		const laneViews: AdminLaneView[] = lanes.map((l) => ({
			laneId: l.id,
			name: l.name,
			spotCount: l.spotCount,
			spots: (byLane.get(l.id) ?? []).sort((a, b) => a.position - b.position)
		}));

		return { ok: true, event, lanes: laneViews };
	}

	/**
	 * Delete a signup event. The DB schema cascades the delete, so removing the
	 * signup_event row also removes its lanes, spots, claims, and share link
	 * automatically. Returns not_found when no event matched the given id.
	 */
	async deleteEvent(eventId: string): Promise<DeleteEventResult> {
		const deleted = await this.db
			.delete(signupEvent)
			.where(eq(signupEvent.id, eventId))
			.returning({ id: signupEvent.id });

		if (deleted.length === 0) {
			return { ok: false, error: 'not_found', message: 'Signup event not found' };
		}

		return { ok: true };
	}

	/**
	 * List all signup events for the admin index, ordered by swim date then
	 * swim time ascending. A plain read with no expected-failure modes, so it
	 * returns an array directly rather than a discriminated result.
	 */
	async listEvents(): Promise<EventListItem[]> {
		return this.db
			.select({
				id: signupEvent.id,
				swimDate: signupEvent.swimDate,
				swimTime: signupEvent.swimTime,
				releaseTime: signupEvent.releaseTime
			})
			.from(signupEvent)
			.orderBy(asc(signupEvent.swimDate), asc(signupEvent.swimTime));
	}

	/**
	 * Reusable availability helper (Req 3.3, 5.3). Per lane,
	 * available = spot_count − number of active claims, where a claim is active
	 * when its status is 'confirmed', or 'reserved' with expires_at > now().
	 * Task 6/7's ClaimService reuses/replaces this lazy-expiry rule.
	 */
	async laneAvailability(eventId: string, now: Date = new Date()): Promise<LaneAvailability[]> {
		const lanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.eventId, eventId));
		if (lanes.length === 0) return [];

		const laneIds = lanes.map((l) => l.id);

		// Count active claims per lane via spot -> claim.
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
 * EventService — the two must agree on what counts as an active claim
 * (Req 3.3, 4.4, 5.3). A `reserved` claim whose `expires_at <= now()` is
 * treated as inactive (lazy expiry-on-read, authoritative per the design).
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
