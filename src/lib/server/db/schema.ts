import {
	pgTable,
	uuid,
	text,
	integer,
	boolean,
	date,
	time,
	timestamp,
	uniqueIndex,
	index,
	check
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * signup_event — a single swim session configured by an administrator.
 * Req 1.4: release time must be on or before the combined swim date + time.
 */
export const signupEvent = pgTable(
	'signup_event',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		swimDate: date('swim_date').notNull(),
		swimTime: time('swim_time').notNull(),
		releaseTime: timestamp('release_time', { withTimezone: true }).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
	},
	(t) => [
		check('release_before_swim', sql`${t.releaseTime} <= (${t.swimDate} + ${t.swimTime})`)
	]
);

/**
 * lane — a named grouping of spots within a signup event.
 * Req 2.2/2.3/2.6/2.7: name 1..40 trimmed and unique per event; spot_count 1..50.
 */
export const lane = pgTable(
	'lane',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		eventId: uuid('event_id')
			.notNull()
			.references(() => signupEvent.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		spotCount: integer('spot_count').notNull()
	},
	(t) => [
		check('lane_name_length', sql`char_length(btrim(${t.name})) between 1 and 40`),
		check('lane_spot_range', sql`${t.spotCount} between 1 and 50`),
		uniqueIndex('lane_name_unique_per_event').on(t.eventId, t.name),
		index('lane_by_event').on(t.eventId)
	]
);

/**
 * spot — a single reservable position within a lane.
 */
export const spot = pgTable(
	'spot',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		laneId: uuid('lane_id')
			.notNull()
			.references(() => lane.id, { onDelete: 'cascade' }),
		position: integer('position').notNull()
	},
	(t) => [
		uniqueIndex('spot_unique_position').on(t.laneId, t.position),
		index('spot_by_lane').on(t.laneId)
	]
);

/**
 * claim — a reservation of one spot by one member.
 * Status lifecycle: 'reserved' -> 'confirmed' | 'released'.
 * Req 5.1/5.4: THE capacity invariant — at most one ACTIVE claim per spot.
 * 'reserved' and 'confirmed' are active; 'released' is not. This makes a
 * double-claim a database-level impossibility.
 */
export const claim = pgTable(
	'claim',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		spotId: uuid('spot_id')
			.notNull()
			.references(() => spot.id, { onDelete: 'cascade' }),
		// Req 13: the event that scopes the per-member rule. Denormalized from the
		// chosen spot's lane/event and set at INSERT time. The per-member partial
		// unique index needs (event, member) on the claim row, and carrying the
		// event id directly avoids a spot->lane->event join on the hot claim path.
		signupEventId: uuid('signup_event_id')
			.notNull()
			.references(() => signupEvent.id, { onDelete: 'cascade' }),
		status: text('status').notNull(), // 'reserved' | 'confirmed' | 'released'
		memberId: text('member_id').notNull(), // identity captured at claim time (Req 6.1)
		memberDisplay: text('member_display').notNull(), // shown to admin per occupied spot (Req 6.5)
		reservedAt: timestamp('reserved_at', { withTimezone: true }).defaultNow().notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }), // set for reserved fast-claims (Req 4.3)
		confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
		// Admin Req 3.1: marker that this claim was created by an administrator through
		// the manual-add capability. Default false; true only for admin-added claims.
		adminAdded: boolean('admin_added').notNull().default(false)
	},
	(t) => [
		uniqueIndex('one_active_claim_per_spot')
			.on(t.spotId)
			.where(sql`${t.status} in ('reserved','confirmed')`),
		// Req 13.1 / 13.3: THE per-member invariant — at most one ACTIVE claim per
		// member per event. Partial on the same active-status predicate as the
		// capacity index, so a 'released'/expired-then-swept claim frees the member
		// to claim again (Req 13.5). A provisional fast-claim carries a random
		// member_id, so this index does not catch a duplicate until confirmClaim
		// binds the real identity.
		uniqueIndex('one_active_claim_per_member_per_event')
			.on(t.signupEventId, t.memberId)
			.where(sql`${t.status} in ('reserved','confirmed')`),
		index('claim_by_event').on(t.signupEventId),
		check('status_valid', sql`${t.status} in ('reserved','confirmed','released')`)
	]
);

/**
 * share_link — a unique URL generated for a signup event.
 * Req 3.1: token unique across all events. Req 3.2: one link per event.
 */
export const shareLink = pgTable(
	'share_link',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		eventId: uuid('event_id')
			.notNull()
			.unique()
			.references(() => signupEvent.id, { onDelete: 'cascade' }),
		token: text('token').notNull()
	},
	(t) => [uniqueIndex('share_link_token_unique').on(t.token)]
);

/**
 * social_event — a club social occasion displayed on the home page.
 * Req 8.1: title 1..120, description 1..1000 (after trimming).
 */
export const socialEvent = pgTable(
	'social_event',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		title: text('title').notNull(),
		eventDate: date('event_date').notNull(),
		description: text('description').notNull()
	},
	(t) => [
		check('social_title_length', sql`char_length(btrim(${t.title})) between 1 and 120`),
		check('social_description_length', sql`char_length(btrim(${t.description})) between 1 and 1000`)
	]
);

// Inferred row types for use by services.
export type SignupEvent = typeof signupEvent.$inferSelect;
export type NewSignupEvent = typeof signupEvent.$inferInsert;

export type Lane = typeof lane.$inferSelect;
export type NewLane = typeof lane.$inferInsert;

export type Spot = typeof spot.$inferSelect;
export type NewSpot = typeof spot.$inferInsert;

export type Claim = typeof claim.$inferSelect;
export type NewClaim = typeof claim.$inferInsert;

export type ShareLink = typeof shareLink.$inferSelect;
export type NewShareLink = typeof shareLink.$inferInsert;

export type SocialEvent = typeof socialEvent.$inferSelect;
export type NewSocialEvent = typeof socialEvent.$inferInsert;

/** Claim status lifecycle values. */
export type ClaimStatus = 'reserved' | 'confirmed' | 'released';
