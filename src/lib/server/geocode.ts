// src/lib/server/geocode.ts
//
// Place lookup for the admin location picker: a thin proxy over the
// OpenStreetMap Nominatim search API (no key needed). The route handler
// (`src/routes/api/geocode/+server.ts`) stays a thin admin-gated adapter over
// `searchPlaces`; the result mapping is a pure function (`toGeocodeResults`)
// so it is unit-testable without network or DB.
//
// Nominatim's usage policy requires an identifying User-Agent and max ~1
// request/second — the endpoint is admin-only and the picker searches on
// submit, not per keystroke, so that is easily within policy.

/** One place the admin can pick as a swim's location. */
export interface GeocodeResult {
	/** Short label, e.g. "UCL Pool" (falls back to the first display_name part). */
	name: string;
	/** Full human-readable address (Nominatim display_name). */
	address: string;
	lat: number;
	lng: number;
}

/** Minimum query length worth sending upstream. */
export const MIN_QUERY_LENGTH = 3;

/** Max results returned to the picker. */
export const MAX_RESULTS = 6;

const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';

/**
 * Map a raw Nominatim `format=jsonv2` response to clean picker results,
 * dropping anything without usable coordinates or a display name. Pure.
 */
export function toGeocodeResults(raw: unknown): GeocodeResult[] {
	if (!Array.isArray(raw)) return [];
	const out: GeocodeResult[] = [];
	for (const row of raw) {
		if (typeof row !== 'object' || row === null) continue;
		const r = row as Record<string, unknown>;
		const display = typeof r.display_name === 'string' ? r.display_name.trim() : '';
		const lat = Number(r.lat);
		const lng = Number(r.lon);
		if (!display) continue;
		if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
		if (lat < -90 || lat > 90 || lng < -180 || lng > 180) continue;
		const named = typeof r.name === 'string' ? r.name.trim() : '';
		out.push({
			name: named || display.split(',')[0].trim(),
			address: display,
			lat,
			lng
		});
	}
	return out;
}

/**
 * Search places by free text. Returns [] for too-short queries; throws when
 * the upstream call fails (the route maps that to a 502). `fetchImpl` is
 * injectable for tests.
 */
export async function searchPlaces(
	q: string,
	fetchImpl: typeof fetch = fetch
): Promise<GeocodeResult[]> {
	const query = q.trim();
	if (query.length < MIN_QUERY_LENGTH) return [];
	const url =
		`${NOMINATIM_URL}?format=jsonv2&addressdetails=1&limit=${MAX_RESULTS}` +
		`&q=${encodeURIComponent(query)}`;
	const res = await fetchImpl(url, {
		headers: {
			// Nominatim usage policy: a valid, identifying User-Agent is required.
			'User-Agent': 'uclswimming-admin-location-picker/1.0',
			'Accept-Language': 'en'
		}
	});
	if (!res.ok) {
		throw new Error(`Nominatim returned HTTP ${res.status}`);
	}
	return toGeocodeResults(await res.json());
}
