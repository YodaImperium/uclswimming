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
import { claim, lane, signupEvent, spot } from '../db/schema';
import type { AuthenticatedPrincipal } from '../auth/provider';
import { activeClaimCondition, type Database, type LaneAvailability } from './event-service';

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

/** Req 13.2: user-facing message when a member already holds an active claim. */
export const ALREADY_CLAIMED_MESSAGE = 'You already hold a spot in this swim.';

/** Req 13.4: message when a confirm would duplicate; the earlier spot is kept. */
export const ALREADY_CLAIMED_CONFIRM_MESSAGE =
	'You already hold a spot in this swim; your earlier spot was kept.';

/**
 * The per-member partial unique index name used to distinguish its 23505 from
 * the per-spot index (`one_active_claim_per_spot`), which keeps mapping to
 * `spot_taken`.
 */
const PER_MEMBER_INDEX = 'one_active_claim_per_member_per_event';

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
		eventId: string,
		laneId: string,
		identity: ClaimIdentity,
		now: Date = new Date()
	): Promise<FastClaimResult> {
		const nowIso = now.toISOString();
		const expiresAt = new Date(now.getTime() + GRACE_PERIOD_MS);

		try {
			return await this.db.transaction(async (tx): Promise<FastClaimResult> => {
				// (a) Hard release gate for everyone (Req 6.2 / 6.3). FOR SHARE keeps
				// the event row stable for the duration of the transaction.
				const gate = await tx.execute<{ id: string }>(sql`
					select ${signupEvent.id} as id
					from ${signupEvent}
					where ${signupEvent.id} = ${eventId}::uuid
					  and ${signupEvent.releaseTime} <= ${nowIso}::timestamptz
					for share
				`);
				if (gate.length === 0) {
					// Distinguish "event missing" from "not yet open" so callers can
					// react precisely; both reserve nothing.
					const exists = await tx
						.select({ id: signupEvent.id })
						.from(signupEvent)
						.where(eq(signupEvent.id, eventId))
						.limit(1);
					if (exists.length === 0) {
						return { ok: false, error: 'not_found', message: 'Signup event not found' };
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
						// Req 13: denormalize the event onto the claim so the per-member
						// index applies. It is the eventId this transaction gated on, which
						// is the event that owns the chosen spot's lane.
						signupEventId: eventId,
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
			//   - one_active_claim_per_member_per_event -> already_claimed (Req 13.2/13.3):
			//     a real-identity (session) claim where the member already holds an
			//     active claim in this event. Reserve nothing; the existing claim stands.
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
		// active claim for this member in the event, the UPDATE violates
		// `one_active_claim_per_member_per_event` and raises 23505 (Req 13.4).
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
			// claim in this event. Do NOT confirm. Release THIS just-reserved spot in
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
	 * Req 3.3, 5.3 — per-lane available counts under the shared lazy-expiry rule.
	 * An expired `reserved` claim is NOT active, so its spot is immediately
	 * available again (Req 4.4) with no dependency on the sweep. This mirrors
	 * EventService.laneAvailability exactly so the two services agree.
	 */
	async availability(eventId: string, now: Date = new Date()): Promise<LaneAvailability[]> {
		const lanes = await this.db
			.select({ id: lane.id, name: lane.name, spotCount: lane.spotCount })
			.from(lane)
			.where(eq(lane.eventId, eventId));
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
 * (`one_active_claim_per_member_per_event`) maps to `already_claimed`, keeping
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
