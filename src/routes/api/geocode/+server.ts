// src/routes/api/geocode/+server.ts
//
// GET /api/geocode?q=… — place lookup for the admin location picker. Admin-
// gated like every other admin capability (requireAdmin at the top, same
// pattern as /admin/events/[id]/members): the sign-up page is public and must
// never trigger upstream geocoding. Returns `{ results: [{ name, address,
// lat, lng }] }` as JSON; upstream failures become a 502 with an empty list
// plus an `error` message so the picker can show a friendly state.

import { json } from '@sveltejs/kit';
import { requireAdmin } from '../../../lib/server/auth';
import { searchPlaces } from '../../../lib/server/geocode';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	requireAdmin(locals, url.pathname + url.search);
	const q = url.searchParams.get('q') ?? '';
	try {
		const results = await searchPlaces(q);
		return json({ results });
	} catch {
		return json(
			{ results: [], error: 'Location search is unavailable right now. Please try again.' },
			{ status: 502 }
		);
	}
};
