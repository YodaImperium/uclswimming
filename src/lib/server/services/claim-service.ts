// src/lib/server/services/claim-service.ts
//
// ClaimService — the concurrency-safe claim transaction and the lazy-expiry
// availability/sweep logic (Requirements 4, 5, 6). Together with EventService it
// is the only code that touches the database for claim logic.
//
// The capacity invariant (Req 5.4) is the system's most important guarantee and
// is enforced by TWO cooperating PostgreSQL primitives inside ONE transaction:
//
//   1. `SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1` picks a single FREE spot and
//      locks it, so two concurrent claimants never select the same row and never
//      block each other — each takes a distinct free row or falls through.
//   2. The `one_active_claim_per_spot` partial unique index is the backstop: if
//      two writers ever target the same spot, the second INSERT raises a
//      unique-violation (SQLSTATE 23505), which maps to `spot_taken`.
//
// "Free" is computed with the shared lazy-expiry rule (see `activeClaimCondition`
// in event-service.ts): a `reserved` claim whose `expires_at <= now()` does NOT
// count as active, so an expired reservation frees its spot the instant the
// 3-minute window passes — no scheduler required.
//
// Expected failures are returned as discriminated results, never thrown.

import { and, eq, inArray, sql } from 'drizzle-orm';
import { db as defaultDb } from '../db';
import { claim, lane, signupEvent, spot, swim } from '../db/schema';
import type { AuthenticatedPrincipal } from '../auth/provider';
import {
	activeClaimCondition,
	type Database,
	type FieldError,
	type LaneAvailability
} from './event-service';

// --- Constants --------------------------------------------------------------

/** Req 4.3 / 6.4: the fast-claim authentication grace window is exactly 3 minutes. */
export const GRACE_PERIOD_MS = 3 * 60 * 1000;

/** Req 4.5: user-facing message when a reservation expired before authentication. */
export const EXPIRY_MESSAGE =
	'Your reservation expired because authentication was not completed in time.';

// --- Provisional identity ---------------------------------------------------

/**
 * The minimal identity captured at fast-claim time (Req 6.1). Before the member
 * authenticates we only have a provisional identity; confirmClaim later binds
 * the authenticated principal. Shape is consistent with confirmClaim's principal.
 */
export interface ClaimIdentity {
	/** Stable member identity captured at claim time. */
	memberId: string;
	/** Display identity shown to the admin per occupied spot (Req 6.5). */
	memberDisplay: string;
}

// --- Result types -----------------------------------------------------------

export type FastClaimResult =
	| { ok: true; claimId: string; spotId: string; expiresAt: Date }
	| { ok: false; error: 'not_open'; message: string } // Req 6.2 / 6.3
	| { ok: false; error: 'lane_full'; message: string } // Req 4.7
	| { ok: false; error: 'spot_taken'; message: string } // Req 5.1 / 5.2
	| { ok: false; error: 'already_claimed'; message: string } // Req 13.1 / 13.2 / 13.3
	| { ok: false; error: 'not_found'; message: string };

export type ConfirmClaimResult =
	| { ok: true; claimId: string }
	| { ok: false; error: 'expired'; message: string } // Req 4.6 (at/after expiry)
	| { ok: false; error: 'already_claimed'; message: string } // Req 13.4
	| { ok: false; error: 'not_found'; message: string };

/**
 * Admin Req 2 — the result of releasing an active claim.
 *
 * Mirrors the FastClaimResult/ConfirmClaimResult discriminated shape: a success
 * carries the released claim's id and the spot it freed; expected failures are
 * returned, never thrown.
 */
export type RemoveClaimResult =
	| { ok: true; claimId: string; spotId: string }
	| { ok: false; error: 'not_found'; message: string } // Admin Req 2.4
	| { ok: false; error: 'not_active'; message: string }; // Admin Req 2.5

/**
 * Admin Req 3 — the result of a manual add (admin-added confirmed claim).
 *
 * Mirrors the FastClaimResult discriminated shape: a success carries the new
 * claim's id, the spot it occupies, and the synthetic member id minted for it;
 * every expected failure is returned, never thrown. The `spot_taken` variant is
 * the concurrency backstop (23505 on `one_active_claim_per_spot`) and
 * `already_claimed` the per-member backstop (23505 on
 * `one_active_claim_per_swim_per_member`); both reuse the member-path mapping.
 */
export type AddManualClaimResult =
	| { ok: true; claimId: string; spotId: string; memberId: string }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] } // Admin Req 3.3, 3.4
	| { ok: false; error: 'lane_full'; message: string } // Admin Req 3.6
	| { ok: false; error: 'already_claimed'; message: string } // Admin Req 3.7
	| { ok: false; error: 'spot_taken'; message: string } // Admin Req 5.1 — concurrency backstop
	| { ok: false; error: 'not_found'; message: string }; // Admin Req 3.8

/**
 * Admin Req 4 — the result of moving an active claim to a free spot in a target
 * lane (a re-point, never a swap).
 *
 * Mirrors the FastClaimResult/AddManualClaimResult discriminated shape: a success
 * carries the moved claim's id plus the spot it left (`fromSpotId`) and the spot
 * it now occupies (`toSpotId`); every expected failure is returned, never thrown.
 * The `spot_taken` variant is the concurrency backstop (23505 on
 * `one_active_claim_per_spot`) on the last free target spot and reuses the same
 * member-path mapping as the other methods.
 */
export type MoveClaimResult =
	| { ok: true; claimId: string; fromSpotId: string; toSpotId: string }
	| { ok: false; error: 'lane_full'; message: string } // Admin Req 4.3
	| { ok: false; error: 'not_active'; message: string } // Admin Req 4.5
	| { ok: false; error: 'spot_taken'; message: string } // Admin Req 4.7 — concurrency backstop
	| { ok: false; error: 'not_found'; message: string }; // Admin Req 4.6

/**
 * Admin Req 3.2 — the namespace prefix guaranteeing a synthetic member id can
 * never equal an Entra `sub` (which is an opaque Entra-issued string, never
 * prefixed with `admin:`). It also disjoint-partitions synthetic ids from real
 * ones for the `one_active_claim_per_swim_per_member` index.
 */
export const SYNTHETIC_MEMBER_PREFIX = 'admin:';

/**
 * Admin Req 3.2 — mint a fresh synthetic member id, e.g. `admin:3f1c…`. The
 * UUIDv4 body (~122 bits of randomness) makes synthetic–synthetic collisions
 * astronomically unlikely, and the `admin:` prefix keeps it disjoint from any
 * Entra-derived id.
 */
export function generateSyntheticMemberId(): string {
	return `${SYNTHETIC_MEMBER_PREFIX}${crypto.randomUUID()}`;
}

/** Admin Req 3.3 / 3.4: inclusive display-name length bounds for a manual add. */
export const DISPLAY_NAME_MIN = 1;
export const DISPLAY_NAME_MAX = 80;

/** Req 13.2: user-facing message when a member already holds an active claim. */
export const ALREADY_CLAIMED_MESSAGE = 'You already hold a spot in this swim.';

/** Req 13.4: message when a confirm would duplicate; the earlier spot is kept. */
export const ALREADY_CLAIMED_CONFIRM_MESSAGE =
	'You already hold a spot in this swim; your earlier spot was kept.';

/**
 * The per-member (per-swim) partial unique index name used to distinguish its
 * 23505 from the per-spot index (`one_active_claim_per_spot`), which keeps
 * mapping to `spot_taken`.
 */
const PER_MEMBER_INDEX = 'one_active_claim_per_swim_per_member';

export interface SweptClaim {
	claimId: string;
	spotId: string;
}

export interface SweepExpiredResult {
	/** The claims flipped from reserved -> released by this sweep. */
	released: SweptClaim[];
	/** The user-facing expiry message (Req 4.5). */
	message: string;
}

// --- Service ----------------------------------------------------------------

export class ClaimService {
	constructor(private readonly db: Database = defaultDb) {}

	/**
	 * Req 4.1, 4.2, 4.3, 4.7, 5.1, 5.2, 6.2, 6.3, 6.4 — the fast-claim transaction.
	 *
	 * In ONE transaction:
	 *   (a) Release gate: the event must exist and have `release_time <= now`,
	 *       else `not_open` reserving nothing (Req 6.2 / 6.3).
	 *   (b) Pick ONE free spot in the lane via FOR UPDATE SKIP LOCKED LIMIT 1,
	 *       where "free" uses the shared lazy-expiry rule.
	 *   (c) No free spot -> `lane_full` (Req 4.7).
	 *   (d) INSERT a `reserved` claim with expires_at = now + 3 minutes (Req 4.3),
	 *       identity captured at claim time (Req 6.1).
	 *   (e) A unique-violation (23505) on `one_active_claim_per_spot` -> `spot_taken`
	 *       reserving nothing, availability unchanged (Req 5.1 / 5.2).
	 *
	 * FOR UPDATE SKIP LOCKED + the partial unique index together guarantee that
	 * for a contested last spot exactly one attempt wins (Req 5.4).
	 */
	async fastClaim(
		swimId: string,
		laneId: string,
		identity: ClaimIdentity,
		now: Date = new Date()
	): Promise<FastClaimResult> {
		const nowIso = now.toISOString();
		const expiresAt = new Date(now.getTime() + GRACE_PERIOD_MS);

		try {
			return await this.db.transaction(async (tx): Promise<FastClaimResult> => {
				// (a) Hard release gate for everyone (Req 6.2 / 6.3). The release time
				// lives on the WEEK, so join the swim to its week. FOR SHARE keeps the
				// week row stable for the duration of the transaction.
				const gate = await tx.execute<{ id: string }>(sql`
					select ${swim.id} as id
					from ${swim}
					join ${signupEvent} on ${signupEvent.id} = ${swim.eventId}
					where ${swim.id} = ${swimId}::uuid
					  and ${signupEvent.releaseTime} <= ${nowIso}::timestamptz
					for share of ${signupEvent}
				`);
				if (gate.length === 0) {
					// Distinguish "swim missing" from "not yet open" so callers can
					// react precisely; both reserve nothing.
					const exists = await tx
						.select({ id: swim.id })
						.from(swim)
						.where(eq(swim.id, swimId))
						.limit(1);
					if (exists.length === 0) {
						return { ok: false, error: 'not_found', message: 'Swim not found' };
					}
					return {
						ok: false,
						error: 'not_open',
						message: 'Sign-ups for this swim are not yet open.'
					};
				}

				// (b) Pick one free spot and LOCK it. A spot is free when it has no
				// ACTIVE claim under the shared lazy-expiry rule (an expired `reserved`
				// claim is NOT active). FOR UPDATE SKIP LOCKED locks a distinct free row
				// for this transaction and lets concurrent claimants take other rows, so
				// two contenders never pick the same spot.
				const picked = await tx.execute<{ id: string }>(sql`
					select ${spot.id} as id
					from ${spot}
					where ${spot.laneId} = ${laneId}::uuid
					  and not exists (
						select 1 from ${claim} c
						where c.spot_id = ${spot.id}
						  and c.status in ('reserved','confirmed')
						  and not (c.status = 'reserved' and c.expires_at <= ${nowIso}::timestamptz)
					  )
					order by ${spot.position}
					for update skip locked
					limit 1
				`);

				// (c) No free spot after SKIP LOCKED -> lane is full (Req 4.7).
				if (picked.length === 0) {
					return { ok: false, error: 'lane_full', message: 'This lane is full.' };
				}
				const spotId = picked[0].id;

				// Release any EXPIRED reservation still sitting on the chosen spot, in a
				// separate statement so its index change is applied before the insert.
				// The partial unique index `one_active_claim_per_spot` covers every
				// 'reserved'/'confirmed' row regardless of expiry, so an expired reserved
				// row left in place would collide with the new insert. Flipping it to
				// 'released' first removes it from the index predicate. This keeps lazy
				// expiry-on-read authoritative — the spot is reclaimable the instant it
				// expires, with no dependency on the external sweep — while the index
				// still blocks a second ACTIVE claim under real contention
				// (-> 23505 -> spot_taken).
				await tx
					.update(claim)
					.set({ status: 'released' })
					.where(
						and(
							eq(claim.spotId, spotId),
							eq(claim.status, 'reserved'),
							sql`${claim.expiresAt} is not null and ${claim.expiresAt} <= ${nowIso}::timestamptz`
						)
					);

				// (d) Insert the new reservation with a 3-minute expiry (Req 4.3) and the
				// identity captured at claim time (Req 6.1).
				const inserted = await tx
					.insert(claim)
					.values({
						spotId,
						// Req 13: denormalize the swim onto the claim so the per-member
						// index applies. It is the swimId this transaction gated on, which
						// is the swim that owns the chosen spot's lane.
						swimId,
						status: 'reserved',
						memberId: identity.memberId,
						memberDisplay: identity.memberDisplay,
						reservedAt: now,
						expiresAt
					})
					.returning({ id: claim.id, spotId: claim.spotId });

				const row = inserted[0];
				return { ok: true, claimId: row.id, spotId: row.spotId, expiresAt };
			});
		} catch (err) {
			// (e) The partial unique index backstop. Distinguish WHICH invariant was
			// violated by the constraint (index) name so the two collisions map to
			// distinct outcomes, keeping both guarantees DB-enforced and race-proof:
			//   - one_active_claim_per_swim_per_member -> already_claimed (Req 13.2/13.3):
			//     a real-identity (session) claim where the member already holds an
			//     active claim in this swim. Reserve nothing; the existing claim stands.
			//   - one_active_claim_per_spot (or unknown)  -> spot_taken (Req 5.1/5.2):
			//     a concurrent claim already took this spot. Reserve nothing; availability
			//     unchanged.
			if (isUniqueViolation(err)) {
				if (constraintName(err) === PER_MEMBER_INDEX) {
					return {
						ok: false,
						error: 'already_claimed',
						message: ALREADY_CLAIMED_MESSAGE
					};
				}
				return {
					ok: false,
					error: 'spot_taken',
					message: 'That spot is no longer available.'
				};
			}
			throw err;
		}
	}

	/**
	 * Look up a still-valid provisional reservation by claim id: the claim must
	 * be `reserved` and unexpired (`expires_at > now`), and the result carries the
	 * swim + lane it occupies. Returns null when the claim does not exist, is no
	 * longer reserved, or has expired.
	 *
	 * Used as the server-side idempotency backstop for the no-session fast-claim
	 * path: the action stores the new reservation's id in the short-lived
	 * `pending_claim` cookie, so a repeated submit of the SAME form (double click,
	 * refresh, retry) can return the existing reservation instead of inserting a
	 * duplicate "Pending member" row per click.
	 */
	async activeReservation(
		claimId: string,
		now: Date = new Date()
	): Promise<{ claimId: string; swimId: string; laneId: string; expiresAt: Date } | null> {
		const nowIso = now.toISOString();
		const rows = await this.db
			.select({
				claimId: claim.id,
				swimId: claim.swimId,
				laneId: spot.laneId,
				expiresAt: claim.expiresAt
			})
			.from(claim)
			.innerJoin(spot, eq(spot.id, claim.spotId))
			.where(
				and(
					eq(claim.id, claimId),
					eq(claim.status, 'reserved'),
					sql`${claim.expiresAt} is not null and ${claim.expiresAt} > ${nowIso}::timestamptz`
				)
			)
			.limit(1);
		const row = rows[0];
		if (!row || !row.expiresAt) return null;
		return {
			claimId: row.claimId,
			swimId: row.swimId,
			laneId: row.laneId,
			expiresAt: row.expiresAt
		};
	}

	/**
	 * Req 4.6, 6.1 — confirm a reserved claim WITHIN the grace window only.
	 *
	 * Converts `reserved` -> `confirmed` only if the claim is still `reserved` and
	 * not expired (`expires_at > now`), setting `confirmed_at` and binding the
	 * authenticated principal's id/displayName. At or after `expires_at`, or if the
	 * claim is not reserved, confirmation fails and never produces an active claim.
	 */
	async confirmClaim(
		claimId: string,
		principal: AuthenticatedPrincipal,
		now: Date = new Date()
	): Promise<ConfirmClaimResult> {
		const nowIso = now.toISOString();

		// Idempotency guard (Req 13.4 safety): if this exact claim is ALREADY
		// confirmed to this same member, treat the confirm as a success rather than
		// re-running the bind (which would be a no-op anyway). This keeps a repeated
		// callback from being misread as a duplicate against the member's own row.
		const alreadyConfirmed = await this.db
			.select({ id: claim.id })
			.from(claim)
			.where(and(eq(claim.id, claimId), eq(claim.status, 'confirmed'), eq(claim.memberId, principal.id)))
			.limit(1);
		if (alreadyConfirmed.length > 0) {
			return { ok: true, claimId: alreadyConfirmed[0].id };
		}

		// Attempt the bind: reserved + unexpired -> confirmed, binding the real
		// identity. If binding `member_id = principal.id` would create a SECOND
		// active claim for this member in the swim, the UPDATE violates
		// `one_active_claim_per_swim_per_member` and raises 23505 (Req 13.4).
		let updated: { id: string }[];
		try {
			updated = await this.db
				.update(claim)
				.set({
					status: 'confirmed',
					confirmedAt: now,
					memberId: principal.id,
					memberDisplay: principal.displayName
				})
				.where(
					and(
						eq(claim.id, claimId),
						eq(claim.status, 'reserved'),
						// Not expired: a null expiry never applies to a reserved fast-claim,
						// but guard anyway; require expires_at strictly after now.
						sql`${claim.expiresAt} is not null and ${claim.expiresAt} > ${nowIso}::timestamptz`
					)
				)
				.returning({ id: claim.id });
		} catch (err) {
			// Req 13.4: binding the identity would duplicate the member's active
			// claim in this swim. Do NOT confirm. Release THIS just-reserved spot in
			// a fresh statement (the failing UPDATE aborted its own transaction), keep
			// the member's existing active claim, and return already_claimed.
			if (isUniqueViolation(err) && constraintName(err) === PER_MEMBER_INDEX) {
				await this.db
					.update(claim)
					.set({ status: 'released' })
					.where(and(eq(claim.id, claimId), eq(claim.status, 'reserved')));
				return {
					ok: false,
					error: 'already_claimed',
					message: ALREADY_CLAIMED_CONFIRM_MESSAGE
				};
			}
			throw err;
		}

		if (updated.length > 0) {
			return { ok: true, claimId: updated[0].id };
		}

		// Nothing updated: either the claim does not exist, or it is no longer a
		// reserved-and-unexpired claim. Distinguish the two for a precise message.
		const existing = await this.db
			.select({ id: claim.id })
			.from(claim)
			.where(eq(claim.id, claimId))
			.limit(1);
		if (existing.length === 0) {
			return { ok: false, error: 'not_found', message: 'Reservation not found' };
		}
		return { ok: false, error: 'expired', message: EXPIRY_MESSAGE };
	}

	/**
	 * Admin Req 3.1, 3.5, 3.6, 3.7, 3.8, 5.1, 5.2 — manually add an admin-added
	 * confirmed claim to a free spot of a lane.
	 *
	 * Validate the display name first (pure, no DB): a rejected name creates
	 * nothing and returns `validation` (Admin Req 3.3, 3.4). Then, in ONE
	 * transaction, run the SAME free-spot selection `fastClaim` uses — but with NO
	 * release-time gate (the single behavioral difference from the member path,
	 * Admin Req 3.5):
	 *   (a) Verify the lane exists under this swim, else `not_found` reserving
	 *       nothing (Admin Req 3.8).
	 *   (b) Pick ONE free spot in the lane via the lazy-expiry "free" predicate +
	 *       FOR UPDATE SKIP LOCKED LIMIT 1, ordered by position — identical to
	 *       fastClaim so concurrent adds never pick the same row.
	 *   (c) Release any EXPIRED reservation still sitting on the chosen spot (same
	 *       reason as fastClaim: the per-spot partial index covers every
	 *       reserved/confirmed row regardless of expiry, so an expired reserved row
	 *       left in place would collide with the insert).
	 *   (d) INSERT a `confirmed`, `admin_added` claim with the trimmed display name,
	 *       a freshly minted synthetic member id, and confirmed_at = now.
	 *   (e) 0 rows from the insert (no free spot) -> `lane_full` (Admin Req 3.6).
	 *
	 * A 23505 unique-violation is mapped exactly as fastClaim does via the shared
	 * isUniqueViolation/constraintName helpers:
	 *   - one_active_claim_per_swim_per_member -> already_claimed (Admin Req 3.7):
	 *     the member id already holds an active claim in this swim. (A fresh
	 *     synthetic id never triggers this naturally; it is the invariant backstop.)
	 *   - one_active_claim_per_spot (or unknown)  -> spot_taken (Admin Req 5.1):
	 *     a concurrent writer took the last free spot; the per-spot backstop keeps
	 *     capacity intact.
	 */
	async addManualClaim(
		swimId: string,
		laneId: string,
		displayName: string,
		now: Date = new Date(),
		options: { memberId?: string } = {}
	): Promise<AddManualClaimResult> {
		// (0) Validate the display name first (pure, no DB). A rejected name creates
		// nothing (Admin Req 3.3, 3.4).
		const validated = validateDisplayName(displayName);
		if (!validated.ok) {
			return { ok: false, error: 'validation', fieldErrors: validated.fieldErrors };
		}
		const trimmedDisplay = validated.displayName;
		const nowIso = now.toISOString();

		// Identity binding: when the admin picked a REAL member from the search
		// (someone who has signed in via Entra before — their Entra sub is on an
		// existing claim row), bind the claim to that member id so it is genuinely
		// theirs (they can release it, it counts against their one-per-swim rule).
		// Otherwise mint a synthetic `admin:` guest id as before.
		let memberId: string;
		let adminAdded: boolean;
		const bindMemberId = options.memberId?.trim();
		if (bindMemberId) {
			const real = await this.db
				.select({ memberId: claim.memberId })
				.from(claim)
				.where(
					and(
						eq(claim.memberId, bindMemberId),
						sql`${claim.memberId} not like ${SYNTHETIC_MEMBER_PREFIX + '%'}`
					)
				)
				.limit(1);
			if (real.length === 0) {
				return {
					ok: false,
					error: 'validation',
					fieldErrors: [
						{ field: 'memberId', message: 'Unknown member — pick someone from the search results.' }
					]
				};
			}
			memberId = bindMemberId;
			adminAdded = false;
		} else {
			memberId = generateSyntheticMemberId();
			adminAdded = true;
		}

		try {
			return await this.db.transaction(async (tx): Promise<AddManualClaimResult> => {
				// (a) Verify the lane exists under this swim. NO release-time gate is
				// checked here (override, Admin Req 3.5). Not found -> reserve nothing.
				const laneExists = await tx
					.select({ id: lane.id })
					.from(lane)
					.where(and(eq(lane.id, laneId), eq(lane.swimId, swimId)))
					.limit(1);
				if (laneExists.length === 0) {
					return { ok: false, error: 'not_found', message: 'Lane not found in this swim' };
				}

				// (b) Pick one free spot and LOCK it — identical selection to fastClaim:
				// the lazy-expiry "free" predicate + FOR UPDATE SKIP LOCKED so concurrent
				// adds take distinct rows and never collide on the same spot.
				const picked = await tx.execute<{ id: string }>(sql`
					select ${spot.id} as id
					from ${spot}
					where ${spot.laneId} = ${laneId}::uuid
					  and not exists (
						select 1 from ${claim} c
						where c.spot_id = ${spot.id}
						  and c.status in ('reserved','confirmed')
						  and not (c.status = 'reserved' and c.expires_at <= ${nowIso}::timestamptz)
					  )
					order by ${spot.position}
					for update skip locked
					limit 1
				`);

				// (c') No free spot after SKIP LOCKED -> lane is full (Admin Req 3.6).
				if (picked.length === 0) {
					return { ok: false, error: 'lane_full', message: 'This lane is full.' };
				}
				const spotId = picked[0].id;

				// (c) Release any EXPIRED reservation still sitting on the chosen spot,
				// in a separate statement so its index change lands before the insert —
				// the same approach fastClaim uses (an expired reserved row still sits in
				// the one_active_claim_per_spot predicate and would otherwise collide).
				await tx
					.update(claim)
					.set({ status: 'released' })
					.where(
						and(
							eq(claim.spotId, spotId),
							eq(claim.status, 'reserved'),
							sql`${claim.expiresAt} is not null and ${claim.expiresAt} <= ${nowIso}::timestamptz`
						)
					);

				// (d) Insert the admin-added confirmed claim with the synthetic id, the
				// trimmed display name, confirmed_at = now, and admin_added = true
				// (Admin Req 3.1).
				const inserted = await tx
					.insert(claim)
					.values({
						spotId,
						swimId,
						status: 'confirmed',
						memberId,
						memberDisplay: trimmedDisplay,
						confirmedAt: now,
						adminAdded
					})
					.returning({ id: claim.id, spotId: claim.spotId });

				const row = inserted[0];
				return { ok: true, claimId: row.id, spotId: row.spotId, memberId };
			});
		} catch (err) {
			// 23505 backstop, mapped exactly as fastClaim does (Admin Req 3.7 / 5.1).
			if (isUniqueViolation(err)) {
				if (constraintName(err) === PER_MEMBER_INDEX) {
					return {
						ok: false,
						error: 'already_claimed',
						message: ALREADY_CLAIMED_MESSAGE
					};
				}
				return {
					ok: false,
					error: 'spot_taken',
					message: 'That spot is no longer available.'
				};
			}
			throw err;
		}
	}

	/**
	 * Admin Req 2.1, 2.2, 2.3, 2.4, 2.5 — release an active claim.
	 *
	 * A single guarded UPDATE does the work. Guarding on
	 * `status IN ('reserved','confirmed')` and scoping to the event lets the method
	 * both perform the release and distinguish its two rejection cases:
	 *
	 *   UPDATE claim SET status = 'released'
	 *    WHERE id = :claimId AND swim_id = :swimId
	 *      AND status IN ('reserved','confirmed')
	 *   RETURNING id, spot_id;
	 *
	 *   - 1 row  -> the claim was active and is now `released`. Its spot leaves the
	 *     `one_active_claim_per_spot` predicate and is immediately free, raising the
	 *     lane's availability by one (Admin Req 2.1, 2.2). Because `released` also
	 *     leaves the `one_active_claim_per_swim_per_member` predicate, the member
	 *     may claim again in the swim (Admin Req 2.3).
	 *   - 0 rows -> disambiguate with a follow-up read scoped to the swim:
	 *       * the claim id does not exist in this swim -> `not_found` (Admin Req 2.4);
	 *       * the claim exists but is already `released`  -> `not_active` (Admin Req 2.5).
	 *
	 * No release-time gate is checked (none is relevant to a release), and no
	 * capacity or per-member concern arises because a release only FREES resources.
	 */
	async removeClaim(swimId: string, claimId: string): Promise<RemoveClaimResult> {
		// Guarded release: flip an active claim to `released`, scoped to the swim.
		const released = await this.db
			.update(claim)
			.set({ status: 'released' })
			.where(
				and(
					eq(claim.id, claimId),
					eq(claim.swimId, swimId),
					inArray(claim.status, ['reserved', 'confirmed'])
				)
			)
			.returning({ id: claim.id, spotId: claim.spotId });

		if (released.length > 0) {
			const row = released[0];
			return { ok: true, claimId: row.id, spotId: row.spotId };
		}

		// 0 rows: either the claim is absent from this swim, or it exists but is
		// not active (already released). A swim-scoped read tells the two apart.
		const existing = await this.db
			.select({ id: claim.id })
			.from(claim)
			.where(and(eq(claim.id, claimId), eq(claim.swimId, swimId)))
			.limit(1);

		if (existing.length === 0) {
			return { ok: false, error: 'not_found', message: 'Claim not found in this swim' };
		}
		return { ok: false, error: 'not_active', message: 'This claim is not active.' };
	}

	/**
	 * Member-facing: the member's active claims across a whole week, one per swim
	 * at most (enforced by `one_active_claim_per_swim_per_member`). Returns, per
	 * swim, the lane and claim id so the claim page can show "you're signed up
	 * here" and offer a cancel button on that lane. The member id is a verified
	 * session identity, never a client-supplied value.
	 */
	async memberActiveClaimsForWeek(
		weekId: string,
		memberId: string,
		now: Date = new Date()
	): Promise<{ swimId: string; laneId: string; claimId: string }[]> {
		const rows = await this.db
			.select({
				swimId: claim.swimId,
				laneId: spot.laneId,
				claimId: claim.id
			})
			.from(claim)
			.innerJoin(spot, eq(spot.id, claim.spotId))
			.innerJoin(swim, eq(swim.id, claim.swimId))
			.where(
				and(
					eq(swim.eventId, weekId),
					eq(claim.memberId, memberId),
					activeClaimCondition(now)
				)
			);
		return rows.map((r) => ({ swimId: r.swimId, laneId: r.laneId, claimId: r.claimId }));
	}

	/**
	 * Admin manual-add search: distinct REAL members — anyone whose Entra identity
	 * has ever been bound to a claim (member_id is the Entra `sub`, never the
	 * synthetic `admin:` prefix) — whose display name matches `query`
	 * case-insensitively, most recently active first. Drives the searchable picker
	 * in the admin add-person form so an admin can attach the claim to the
	 * person's actual account instead of a guest name. An empty query lists the
	 * most recent real members.
	 */
	async searchMembers(
		query: string,
		limit: number = 10
	): Promise<{ memberId: string; displayName: string }[]> {
		// Escape LIKE wildcards so the query matches literally; the default escape
		// character in PostgreSQL is the backslash.
		const escaped = query.trim().replace(/[\\%_]/g, (m) => `\\${m}`);
		const pattern = `%${escaped}%`;
		const rows = await this.db.execute<{
			memberId: string;
			displayName: string;
			lastActive: string;
		}>(sql`
			select member_id as "memberId", member_display as "displayName", last_active as "lastActive"
			from (
				select distinct on (member_id) member_id, member_display, reserved_at as last_active
				from ${claim}
				where member_id not like ${SYNTHETIC_MEMBER_PREFIX + '%'}
				  and member_display ilike ${pattern}
				order by member_id, reserved_at desc
			) latest
			order by last_active desc
			limit ${limit}
		`);
		return rows.map((r) => ({ memberId: r.memberId, displayName: r.displayName }));
	}

	/**
	 * Member-facing: release the member's OWN active claim in a swim (cancel my
	 * spot). Scoped by (swimId, memberId) — the member id comes from the verified
	 * session, so a user can only ever release their own claim. Flips the claim to
	 * `released`, which frees the spot and lifts the per-member rule, so the
	 * member can sign up again afterwards.
	 */
	async releaseOwnClaim(
		swimId: string,
		memberId: string,
		now: Date = new Date()
	): Promise<RemoveClaimResult> {
		const released = await this.db
			.update(claim)
			.set({ status: 'released' })
			.where(
				and(
					eq(claim.swimId, swimId),
					eq(claim.memberId, memberId),
					activeClaimCondition(now)
				)
			)
			.returning({ id: claim.id, spotId: claim.spotId });

		if (released.length > 0) {
			return { ok: true, claimId: released[0].id, spotId: released[0].spotId };
		}
		return { ok: false, error: 'not_found', message: 'You do not hold a spot in this swim.' };
	}

	/**
	 * Admin Req 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 5.1 — move an active claim to a
	 * free spot in a target lane. This is a RE-POINT, never a swap: the claim keeps
	 * its identity (status, member_id, member_display); only its spot_id changes.
	 *
	 * In ONE transaction with NO release-time gate (override, Admin Req 4.4):
	 *   (a) Load the claim scoped to the swim FOR UPDATE. No row -> `not_found`
	 *       (Admin Req 4.6). If its status is not active — released, OR reserved
	 *       with expires_at <= now under the shared lazy-expiry rule — -> `not_active`
	 *       (Admin Req 4.5). Capture its current spot_id as `fromSpotId`.
	 *   (b) Verify the target lane exists under this swim. No row -> `not_found`
	 *       (Admin Req 4.6).
	 *   (c) Pick ONE free spot in the TARGET lane with the IDENTICAL selection
	 *       addManualClaim/fastClaim use: the lazy-expiry "free" predicate +
	 *       FOR UPDATE SKIP LOCKED LIMIT 1 ordered by position, so concurrent moves
	 *       take distinct rows and never collide on the same spot.
	 *   (d) Release any EXPIRED reservation still sitting on the chosen target spot,
	 *       in a separate statement so its index change lands before the re-point —
	 *       same reason as fastClaim/addManualClaim (the per-spot partial index
	 *       covers every reserved/confirmed row regardless of expiry, so an expired
	 *       reserved row left in place would collide with the re-point).
	 *   (e) Re-point: UPDATE claim SET spot_id = <free target spot>
	 *       WHERE id = :claimId AND status IN ('reserved','confirmed'), RETURNING
	 *       id, spot_id. Status/member_id/member_display are untouched. The source
	 *       spot frees automatically the instant spot_id changes (it leaves the
	 *       per-spot index predicate), so source availability rises by one and
	 *       target availability falls by one (Admin Req 4.1, 4.2).
	 *   (f) No free spot in the target (0 rows picked / update affects 0 rows) ->
	 *       `lane_full`, the claim stays in its source lane unchanged, and NO claim
	 *       in the target lane is displaced — a move is never a swap (Admin Req 4.3).
	 *
	 * A 23505 on `one_active_claim_per_spot` -> `spot_taken`: the concurrency
	 * backstop on the last free target spot (Admin Req 4.7), mapped via the same
	 * isUniqueViolation/constraintName helpers the other methods use. Because the
	 * spot_id move keeps the SAME row, swim_id and member_id are unchanged and the
	 * `one_active_claim_per_swim_per_member` index is unaffected (the member
	 * already held exactly one active claim and still does).
	 */
	async moveClaim(
		swimId: string,
		claimId: string,
		targetLaneId: string,
		now: Date = new Date()
	): Promise<MoveClaimResult> {
		const nowIso = now.toISOString();

		try {
			return await this.db.transaction(async (tx): Promise<MoveClaimResult> => {
				// (a) Load the claim scoped to the swim and LOCK it. No release-time
				// gate is checked here (override, Admin Req 4.4).
				const claimRows = await tx.execute<{
					id: string;
					spot_id: string;
					status: string;
					expires_at: string | null;
				}>(sql`
					select ${claim.id} as id,
					       ${claim.spotId} as spot_id,
					       ${claim.status} as status,
					       ${claim.expiresAt} as expires_at
					from ${claim}
					where ${claim.id} = ${claimId}::uuid
					  and ${claim.swimId} = ${swimId}::uuid
					for update
				`);

				// No such claim in this swim -> not_found (Admin Req 4.6).
				if (claimRows.length === 0) {
					return { ok: false, error: 'not_found', message: 'Claim not found in this swim' };
				}

				const loaded = claimRows[0];
				const fromSpotId = loaded.spot_id;

				// Active = reserved (unexpired) or confirmed, under the shared lazy-expiry
				// rule. A released claim, or a reserved claim already at/after its expiry,
				// is not active -> not_active (Admin Req 4.5).
				const isReservedExpired =
					loaded.status === 'reserved' &&
					loaded.expires_at !== null &&
					new Date(loaded.expires_at).getTime() <= now.getTime();
				const isActive =
					(loaded.status === 'reserved' && !isReservedExpired) || loaded.status === 'confirmed';
				if (!isActive) {
					return { ok: false, error: 'not_active', message: 'This claim is not active.' };
				}

				// (b) Verify the target lane exists under this SWIM (a move stays within
				// one swim) -> else not_found (Admin Req 4.6).
				const targetLane = await tx
					.select({ id: lane.id })
					.from(lane)
					.where(and(eq(lane.id, targetLaneId), eq(lane.swimId, swimId)))
					.limit(1);
				if (targetLane.length === 0) {
					return { ok: false, error: 'not_found', message: 'Lane not found in this swim' };
				}

				// (c) Pick one free spot in the TARGET lane and LOCK it — identical
				// selection to addManualClaim/fastClaim: the lazy-expiry "free" predicate
				// + FOR UPDATE SKIP LOCKED so concurrent moves take distinct rows.
				const picked = await tx.execute<{ id: string }>(sql`
					select ${spot.id} as id
					from ${spot}
					where ${spot.laneId} = ${targetLaneId}::uuid
					  and not exists (
						select 1 from ${claim} c
						where c.spot_id = ${spot.id}
						  and c.status in ('reserved','confirmed')
						  and not (c.status = 'reserved' and c.expires_at <= ${nowIso}::timestamptz)
					  )
					order by ${spot.position}
					for update skip locked
					limit 1
				`);

				// (f) No free spot in the target -> lane_full. The claim stays in its
				// source lane unchanged; NO claim in the target lane is displaced — a move
				// is never a swap (Admin Req 4.3).
				if (picked.length === 0) {
					return { ok: false, error: 'lane_full', message: 'This lane is full.' };
				}
				const toSpotId = picked[0].id;

				// (d) Release any EXPIRED reservation still sitting on the chosen target
				// spot, in a separate statement so its index change lands before the
				// re-point — same approach fastClaim/addManualClaim use (an expired
				// reserved row still sits in the one_active_claim_per_spot predicate and
				// would otherwise collide with the re-point).
				await tx
					.update(claim)
					.set({ status: 'released' })
					.where(
						and(
							eq(claim.spotId, toSpotId),
							eq(claim.status, 'reserved'),
							sql`${claim.expiresAt} is not null and ${claim.expiresAt} <= ${nowIso}::timestamptz`
						)
					);

				// (e) Re-point: move spot_id on the SAME row, guarded on the claim still
				// being active. Status/member_id/member_display are untouched; the source
				// spot frees the instant spot_id changes (Admin Req 4.1, 4.2).
				const moved = await tx
					.update(claim)
					.set({ spotId: toSpotId })
					.where(and(eq(claim.id, claimId), inArray(claim.status, ['reserved', 'confirmed'])))
					.returning({ id: claim.id, spotId: claim.spotId });

				// Defensive: if the guarded re-point affected 0 rows (the claim ceased to
				// be active between the lock and here), treat it as lane_full-equivalent
				// non-change. In practice the FOR UPDATE lock above holds the row, so this
				// does not occur; keep the claim unchanged and report not_active.
				if (moved.length === 0) {
					return { ok: false, error: 'not_active', message: 'This claim is not active.' };
				}

				return { ok: true, claimId: moved[0].id, fromSpotId, toSpotId: moved[0].spotId };
			});
		} catch (err) {
			// 23505 backstop, mapped via the same isUniqueViolation/constraintName
			// helpers the other methods use. A re-point keeps the SAME row, so
			// swim_id and member_id are unchanged and the per-member index
			// cannot be violated here; the only reachable collision is the per-spot
			// index on the last free target spot taken by a concurrent writer ->
			// spot_taken (Admin Req 4.7 / 5.1).
			if (isUniqueViolation(err)) {
				return {
					ok: false,
					error: 'spot_taken',
					message: 'That spot is no longer available.'
				};
			}
			throw err;
		}
	}

	/**
	 * Req 3.3, 5.3 — per-lane available counts FOR ONE SWIM under the shared
	 * lazy-expiry rule. An expired `reserved` claim is NOT active, so its spot is
	 * immediately available again (Req 4.4) with no dependency on the sweep. This
	 * mirrors EventService.laneAvailability exactly so the two services agree.
	 */
	async availability(swimId: string, now: Date = new Date()): Promise<LaneAvailability[]> {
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

	/**
	 * Req 4.4, 4.5 — cleanup sweep for expired reservations. Flips every
	 * `reserved` claim whose `expires_at <= now` to `released` and returns their
	 * ids (plus their spot ids) and the user-facing expiry message.
	 *
	 * This is NOT on the correctness-critical path: lazy expiry-on-read already
	 * treats expired reservations as free. The sweep provides eventual cleanup and
	 * the Req 4.5 message; correctness never depends on it running.
	 */
	async sweepExpired(now: Date = new Date()): Promise<SweepExpiredResult> {
		const nowIso = now.toISOString();

		const released = await this.db
			.update(claim)
			.set({ status: 'released' })
			.where(
				and(
					eq(claim.status, 'reserved'),
					sql`${claim.expiresAt} is not null and ${claim.expiresAt} <= ${nowIso}::timestamptz`
				)
			)
			.returning({ claimId: claim.id, spotId: claim.spotId });

		return { released, message: EXPIRY_MESSAGE };
	}
}

// --- Shared helpers ---------------------------------------------------------

/**
 * True when the error (or any error in its `cause` chain) is a PostgreSQL
 * unique-violation (SQLSTATE 23505). Drizzle wraps the driver error in a
 * `DrizzleQueryError`, so the `code` lives on `err.cause` (or deeper), not on
 * the top-level thrown error.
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

/**
 * The name of the violated constraint/index on a PostgreSQL unique-violation,
 * or undefined when it cannot be determined. postgres.js exposes it as
 * `constraint_name`; drizzle wraps the driver error so it may live on a `cause`
 * further down the chain. We also check `constraint` for defensiveness across
 * driver variants. Walk the same cause chain as `isUniqueViolation`.
 *
 * Distinguishing by name lets a per-spot collision (`one_active_claim_per_spot`)
 * map to `spot_taken` while a per-member collision
 * (`one_active_claim_per_swim_per_member`) maps to `already_claimed`, keeping
 * BOTH guarantees DB-enforced and race-proof (Req 5.1/5.2 vs Req 13.2/13.3).
 */
function constraintName(err: unknown): string | undefined {
	let current: unknown = err;
	for (let depth = 0; depth < 5 && current != null; depth++) {
		if (typeof current === 'object') {
			const obj = current as Record<string, unknown>;
			const name = obj.constraint_name ?? obj.constraint;
			if (typeof name === 'string' && name.length > 0) return name;
		}
		current =
			typeof current === 'object' && 'cause' in current
				? (current as { cause: unknown }).cause
				: undefined;
	}
	return undefined;
}

/**
 * Admin Req 3.3 / 3.4 — pure validation of an administrator-entered display name
 * for a manual add. Trims leading/trailing whitespace, then accepts the name iff
 * the trimmed length is within the inclusive [DISPLAY_NAME_MIN, DISPLAY_NAME_MAX]
 * bound. Mirrors the lane-name length validation in event-service.ts: no DB
 * access, so a rejected name creates no claim (the caller returns `validation`
 * and does nothing).
 *
 * Returns `{ ok: true, displayName }` with the trimmed name to insert, or
 * `{ ok: false, fieldErrors }` carrying a single `displayName` FieldError that
 * names the 1–80 rule.
 */
export function validateDisplayName(
	displayName: unknown
): { ok: true; displayName: string } | { ok: false; fieldErrors: FieldError[] } {
	const trimmed = typeof displayName === 'string' ? displayName.trim() : '';

	if (trimmed.length < DISPLAY_NAME_MIN || trimmed.length > DISPLAY_NAME_MAX) {
		return {
			ok: false,
			fieldErrors: [
				{
					field: 'displayName',
					message: `display name must be between ${DISPLAY_NAME_MIN} and ${DISPLAY_NAME_MAX} characters`
				}
			]
		};
	}

	return { ok: true, displayName: trimmed };
}
