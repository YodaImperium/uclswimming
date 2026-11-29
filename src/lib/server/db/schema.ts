import {
	pgTable,
	uuid,
	text,
	integer,
	boolean,
	date,
	time,
	timestamp,
	doublePrecision,
	uniqueIndex,
	index,
	check
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

/**
 * signup_event — a WEEK of swims configured by an administrator.
 *
 * A week holds the SINGLE release time that gates every swim in the week at
 * once (Req: "we release them all at once"). The individual dated sessions live
 * in the `swim` table below; the week itself carries no date/time of its own.
 *
 * The table keeps the historical name `signup_event` (its rows now represent a
 * week) so the many foreign keys, the auth layer, and the sweep endpoint do not
 * churn; the TypeScript concept is "week".
 */
export const signupEvent = pgTable('signup_event', {
	id: uuid('id').defaultRandom().primaryKey(),
	releaseTime: timestamp('release_time', { withTimezone: true }).notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

/**
 * location — a named venue where a swim takes place: display name, street
 * address, and map coordinates (shown on the sign-up page with an embedded
 * map). Swims reference a location via swim.location_id, so several swims
 * (across weeks) can share one venue while each swim can also have its own.
 * The name is the location's identity: unique case-insensitively after
 * trimming, so "UCL Pool" and " ucl pool " resolve to the same row.
 */
export const location = pgTable(
	'location',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		name: text('name').notNull(),
		address: text('address').notNull(),
		lat: doublePrecision('lat').notNull(),
		lng: doublePrecision('lng').notNull()
	},
	(t) => [
		check('location_name_length', sql`char_length(btrim(${t.name})) between 1 and 120`),
		check('location_address_length', sql`char_length(btrim(${t.address})) between 1 and 200`),
		check('location_lat_range', sql`${t.lat} between -90 and 90`),
		check('location_lng_range', sql`${t.lng} between -180 and 180`),
		uniqueIndex('location_name_unique').on(sql`lower(btrim(${t.name}))`)
	]
);

/**
 * swim — a single dated, timed session within a week.
 *
 * Multiple swims may share a calendar date (e.g. a morning and an evening
 * session). The release-before-swim rule (release_time <= swim_date + swim_time)
 * is no longer a table CHECK — release lives on the week and the date/time on
 * the swim — so it is enforced in EventService.addSwim against the week's stored
 * release time.
 *
 * locationId points at the venue; NULL means "no location set yet" (the
 * sign-up page then simply shows no location block). Deleting a location
 * sets the referencing swims' location_id to NULL (never cascades to swims).
 */
export const swim = pgTable(
	'swim',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		eventId: uuid('event_id')
			.notNull()
			.references(() => signupEvent.id, { onDelete: 'cascade' }),
		swimDate: date('swim_date').notNull(),
		swimTime: time('swim_time').notNull(),
		locationId: uuid('location_id').references(() => location.id, { onDelete: 'set null' })
	},
	(t) => [index('swim_by_event').on(t.eventId), index('swim_by_location').on(t.locationId)]
);

/**
 * lane — a named grouping of spots within a SWIM.
 * Req 2.2/2.3/2.6/2.7: name 1..40 trimmed and unique per swim; spot_count 1..50.
 */
export const lane = pgTable(
	'lane',
	{
		id: uuid('id').defaultRandom().primaryKey(),
		swimId: uuid('swim_id')
			.notNull()
			.references(() => swim.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		spotCount: integer('spot_count').notNull()
	},
	(t) => [
		check('lane_name_length', sql`char_length(btrim(${t.name})) between 1 and 40`),
		check('lane_spot_range', sql`${t.spotCount} between 1 and 50`),
		uniqueIndex('lane_name_unique_per_swim').on(t.swimId, t.name),
		index('lane_by_swim').on(t.swimId)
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
		// Req 13: the SWIM that scopes the per-member rule. Denormalized from the
		// chosen spot's lane/swim and set at INSERT time. The per-member partial
		// unique index needs (swim, member) on the claim row, and carrying the
		// swim id directly avoids a spot->lane->swim join on the hot claim path.
		swimId: uuid('swim_id')
			.notNull()
			.references(() => swim.id, { onDelete: 'cascade' }),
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
		// member per SWIM. A member may hold one claim in each swim of a week (e.g.
		// Monday and Wednesday) but never two in the same swim. Partial on the same
		// active-status predicate as the capacity index, so a 'released'/expired-
		// then-swept claim frees the member to claim again in that swim (Req 13.5).
		// A provisional fast-claim carries a random member_id, so this index does
		// not catch a duplicate until confirmClaim binds the real identity.
		uniqueIndex('one_active_claim_per_swim_per_member')
			.on(t.swimId, t.memberId)
			.where(sql`${t.status} in ('reserved','confirmed')`),
		index('claim_by_swim').on(t.swimId),
		check('status_valid', sql`${t.status} in ('reserved','confirmed','released')`)
	]
);

/**
 * share_link — a unique URL generated for a week.
 * Req 3.1: token unique across all weeks. Req 3.2: one link per week.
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
// `SignupEvent` is a week (the table keeps its historical name).
export type SignupEvent = typeof signupEvent.$inferSelect;
export type NewSignupEvent = typeof signupEvent.$inferInsert;

export type Location = typeof location.$inferSelect;
export type NewLocation = typeof location.$inferInsert;

export type Swim = typeof swim.$inferSelect;
export type NewSwim = typeof swim.$inferInsert;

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
