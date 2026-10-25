// src/lib/server/services/social-event-service.ts
//
// SocialEventService — the only code (together with the other services) that
// touches the database for social-event logic (Requirement 8). Inputs are
// validated with Zod and expected failures are returned as discriminated
// results ({ ok: true, ... } | { ok: false, error }) rather than thrown, per
// the design's Error Handling section.
//
// The DB enforces the same bounds via CHECK constraints (social_title_length,
// social_description_length, both trimmed); validation here mirrors them so a
// bad submission is rejected cleanly with a field-level error and persists
// nothing (Req 8.2).

import { asc, desc, eq, gte } from 'drizzle-orm';
import { z } from 'zod';
import { db as defaultDb } from '../db';
import { socialEvent } from '../db/schema';
import type { Database, FieldError } from './event-service';

// --- Result types -----------------------------------------------------------

export type CreateSocialEventResult =
	| { ok: true; socialEventId: string }
	| { ok: false; error: 'validation'; fieldErrors: FieldError[] };

export type DeleteSocialEventResult =
	| { ok: true; socialEventId: string }
	| { ok: false; error: 'not_found'; message: string };

/** A social event as surfaced on the home page / upcoming list. */
export interface UpcomingSocialEvent {
	id: string;
	title: string;
	/** Calendar date as YYYY-MM-DD. */
	date: string;
	description: string;
}

// --- Validation schema ------------------------------------------------------

/** YYYY-MM-DD calendar date. */
const dateOnly = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Req 8.1 / 8.2 / 8.3 — a social event requires a title of 1..120 characters
 * (after trimming, matching the DB CHECK), a present calendar date, and a
 * description of 1..1000 characters (after trimming). Each violation names the
 * offending field.
 */
const createSocialEventSchema = z.object({
	title: z
		.string({ error: 'title is required' })
		.transform((v) => v.trim())
		.pipe(
			z
				.string()
				.min(1, 'title is required')
				.max(120, 'title must be at most 120 characters')
		),
	date: z
		.string({ error: 'date is required' })
		.trim()
		.min(1, 'date is required')
		.regex(dateOnly, 'date must be a calendar date (YYYY-MM-DD)')
		.refine((v) => !isNaN(new Date(`${v}T00:00:00Z`).getTime()), {
			message: 'date must be a valid calendar date'
		}),
	description: z
		.string({ error: 'description is required' })
		.transform((v) => v.trim())
		.pipe(
			z
				.string()
				.min(1, 'description is required')
				.max(1000, 'description must be at most 1000 characters')
		)
});

export interface CreateSocialEventInput {
	title?: string | null;
	date?: string | null;
	description?: string | null;
}

// --- Service ----------------------------------------------------------------

export class SocialEventService {
	constructor(private readonly db: Database = defaultDb) {}

	/**
	 * Req 8.1, 8.2, 8.3 — validate and persist a social event. On any violation
	 * the submission is rejected with a field-level error and NOTHING is
	 * persisted (Req 8.2); on success a unique id is assigned and the event is
	 * stored (Req 8.3). The input `date` maps to the `event_date` column.
	 */
	async createSocialEvent(input: CreateSocialEventInput): Promise<CreateSocialEventResult> {
		const parsed = createSocialEventSchema.safeParse({
			title: input.title ?? undefined,
			date: input.date ?? undefined,
			description: input.description ?? undefined
		});

		if (!parsed.success) {
			const fieldErrors: FieldError[] = parsed.error.issues.map((issue) => ({
				field: String(issue.path[0] ?? 'form'),
				message: issue.message
			}));
			return { ok: false, error: 'validation', fieldErrors };
		}

		const { title, date, description } = parsed.data;

		const [row] = await this.db
			.insert(socialEvent)
			.values({ title, eventDate: date, description })
			.returning({ id: socialEvent.id });

		return { ok: true, socialEventId: row.id };
	}

	/**
	 * Req 8.5, 8.6 — delete a social event. On success the event is removed
	 * (Req 8.5); if no such event exists a not-found result is returned (Req 8.6).
	 */
	async deleteSocialEvent(id: string): Promise<DeleteSocialEventResult> {
		const deleted = await this.db
			.delete(socialEvent)
			.where(eq(socialEvent.id, id))
			.returning({ id: socialEvent.id });

		if (deleted.length === 0) {
			return { ok: false, error: 'not_found', message: 'Social event not found' };
		}
		return { ok: true, socialEventId: deleted[0].id };
	}

	/**
	 * Every social event, ordered by date descending (newest first), for the
	 * admin management view where past socials must also be visible to delete.
	 * A plain read with no expected-failure modes, so it returns an array.
	 */
	async listAll(): Promise<UpcomingSocialEvent[]> {
		return this.db
			.select({
				id: socialEvent.id,
				title: socialEvent.title,
				date: socialEvent.eventDate,
				description: socialEvent.description
			})
			.from(socialEvent)
			.orderBy(desc(socialEvent.eventDate));
	}

	/**
	 * Req 7.5 / 8.4 — social events whose date is on or after today (date-only
	 * comparison against `now`), ordered by date ascending. HomePageService
	 * consumes this to surface upcoming socials.
	 */
	async listUpcoming(now: Date = new Date()): Promise<UpcomingSocialEvent[]> {
		const today = now.toISOString().slice(0, 10);

		const rows = await this.db
			.select({
				id: socialEvent.id,
				title: socialEvent.title,
				date: socialEvent.eventDate,
				description: socialEvent.description
			})
			.from(socialEvent)
			.where(gte(socialEvent.eventDate, today))
			.orderBy(asc(socialEvent.eventDate));

		return rows;
	}
}
