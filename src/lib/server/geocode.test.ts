// src/lib/server/geocode.test.ts
//
// Unit tests for the place-lookup used by the admin location picker:
//   - toGeocodeResults maps Nominatim rows to clean { name, address, lat, lng }
//     results (named POIs keep their name; otherwise the first display_name
//     part; rows without usable coordinates/display are dropped);
//   - searchPlaces skips the upstream call for too-short queries, throws on
//     upstream errors, and maps successful responses (fetch is injected);
//   - GET /api/geocode is admin-gated: no session -> 303 to /auth/login,
//     member -> 403, admin -> 200 with results (fetch stubbed).
//
// Pure — no database — so they run in the default suite.

import { describe, expect, it, vi, afterEach } from 'vitest';
import { searchPlaces, toGeocodeResults, MIN_QUERY_LENGTH } from './geocode';
import { GET } from '../../routes/api/geocode/+server';
import type { Session } from './auth';

const adminSession: Session = {
	id: 'admin-1',
	email: 'admin@example.com',
	displayName: 'Admin User',
	role: 'administrator'
};

const memberSession: Session = {
	id: 'member-1',
	email: 'member@example.com',
	displayName: 'Member User',
	role: 'member'
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('toGeocodeResults', () => {
	it('maps Nominatim rows, keeping the POI name and full display address', () => {
		const raw = [
			{
				display_name: 'UCL Pool, Gower Street, London, WC1E 6BT, United Kingdom',
				name: 'UCL Pool',
				lat: '51.5246',
				lon: '-0.134'
			}
		];
		expect(toGeocodeResults(raw)).toEqual([
			{
				name: 'UCL Pool',
				address: 'UCL Pool, Gower Street, London, WC1E 6BT, United Kingdom',
				lat: 51.5246,
				lng: -0.134
			}
		]);
	});

	it('falls back to the first display_name part when the row has no name', () => {
		const raw = [{ display_name: 'Bloomsbury Fitness Centre, 7 Endsleigh St, London', lat: '51.52', lon: '-0.13' }];
		expect(toGeocodeResults(raw)[0].name).toBe('Bloomsbury Fitness Centre');
	});

	it('drops rows without usable coordinates or a display name', () => {
		const raw = [
			{ display_name: 'No coords', lat: 'abc', lon: '0' },
			{ display_name: '', lat: '51.5', lon: '-0.1' },
			{ display_name: 'Out of range', lat: '95', lon: '0' },
			{ lat: '51.5', lon: '-0.1' },
			'garbage',
			null
		];
		expect(toGeocodeResults(raw)).toEqual([]);
	});

	it('returns [] for a non-array payload', () => {
		expect(toGeocodeResults({ error: 'nope' })).toEqual([]);
		expect(toGeocodeResults(null)).toEqual([]);
	});
});

describe('searchPlaces', () => {
	it('does not call upstream for queries shorter than the minimum', async () => {
		const fetchImpl = vi.fn();
		expect(await searchPlaces('ab', fetchImpl as unknown as typeof fetch)).toEqual([]);
		expect(fetchImpl).not.toHaveBeenCalled();
		expect(MIN_QUERY_LENGTH).toBe(3);
	});

	it('maps a successful upstream response and sends an identifying User-Agent', async () => {
		const fetchImpl = vi.fn().mockResolvedValue({
			ok: true,
			json: async () => [{ display_name: 'UCL Pool, London', name: 'UCL Pool', lat: '51.52', lon: '-0.13' }]
		});
		const results = await searchPlaces('ucl pool', fetchImpl as unknown as typeof fetch);
		expect(results).toEqual([{ name: 'UCL Pool', address: 'UCL Pool, London', lat: 51.52, lng: -0.13 }]);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toContain('nominatim.openstreetmap.org/search');
		expect(url).toContain('q=ucl%20pool');
		expect((init.headers as Record<string, string>)['User-Agent']).toMatch(/uclswimming/);
	});

	it('throws when the upstream call fails', async () => {
		const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 429 });
		await expect(searchPlaces('ucl pool', fetchImpl as unknown as typeof fetch)).rejects.toThrow(
			/429/
		);
	});
});

describe('GET /api/geocode authorization', () => {
	function makeEvent(session: Session | null, q = 'ucl pool') {
		return {
			locals: { session },
			url: new URL(`http://localhost/api/geocode?q=${encodeURIComponent(q)}`)
		} as unknown as Parameters<typeof GET>[0];
	}

	it('redirects an unauthenticated request to login (303)', async () => {
		let thrown: unknown;
		try {
			await GET(makeEvent(null));
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toMatchObject({ status: 303, location: expect.stringContaining('/auth/login') });
	});

	it('forbids a non-admin member (403)', async () => {
		let thrown: unknown;
		try {
			await GET(makeEvent(memberSession));
		} catch (e) {
			thrown = e;
		}
		expect(thrown).toMatchObject({ status: 403 });
	});

	it('returns mapped results for an admin', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: true,
				json: async () => [
					{ display_name: 'UCL Pool, Gower Street, London', name: 'UCL Pool', lat: '51.5246', lon: '-0.134' }
				]
			})
		);
		const res = await GET(makeEvent(adminSession));
		expect(res.status).toBe(200);
		const body = await res.json();
		expect(body.results).toEqual([
			{ name: 'UCL Pool', address: 'UCL Pool, Gower Street, London', lat: 51.5246, lng: -0.134 }
		]);
	});

	it('returns 502 with an empty list when the upstream fails', async () => {
		vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 503 }));
		const res = await GET(makeEvent(adminSession));
		expect(res.status).toBe(502);
		const body = await res.json();
		expect(body.results).toEqual([]);
		expect(typeof body.error).toBe('string');
	});
});
