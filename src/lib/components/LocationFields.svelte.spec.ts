// src/lib/components/LocationFields.svelte.spec.ts
//
// Browser tests for the admin location picker (the lookup search): saved
// locations are offered as quick picks; typing searches via /api/geocode
// (fetch stubbed); picking a result fills the hidden form inputs that submit;
// the selected card offers Change/Remove. No lat/lng number inputs exist.
// (Tests run in the browser, so plain DOM queries are available.)

import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import LocationFields from './LocationFields.svelte';

const SAVED = {
	locationId: 'loc-1',
	name: 'UCL Pool',
	address: 'Gower Street, London WC1E 6BT',
	lat: 51.5246,
	lng: -0.134
};

const FOUND = {
	name: 'Bloomsbury Pool',
	address: 'Coram’s Fields, London WC1H 0AH',
	lat: 51.5216,
	lng: -0.1198
};

afterEach(() => {
	vi.unstubAllGlobals();
});

function stubGeocode(results: unknown[]) {
	vi.stubGlobal(
		'fetch',
		vi.fn().mockResolvedValue({ ok: true, json: async () => ({ results }) })
	);
}

/** Read a hidden input's submitted value (null when the input is absent). */
function hiddenValue(name: string): string | null {
	const el = document.querySelector(`input[name="${name}"]`);
	return el instanceof HTMLInputElement ? el.value : null;
}

function hiddenCount(name: string): number {
	return document.querySelectorAll(`input[name="${name}"]`).length;
}

describe('LocationFields (location lookup picker)', () => {
	it('offers saved locations as quick picks and fills the hidden inputs on pick', async () => {
		render(LocationFields, { idPrefix: 't', locations: [SAVED] });

		// No lat/lng number inputs anywhere.
		expect(page.getByLabelText('Latitude').query()).toBeNull();
		expect(page.getByLabelText('Longitude').query()).toBeNull();

		const saved = page.getByRole('button', { name: /UCL Pool/ });
		await expect.element(saved).toBeInTheDocument();
		await saved.click();

		// The selected card shows the venue; the hidden inputs carry the values.
		await expect.element(page.getByText('Gower Street, London WC1E 6BT')).toBeInTheDocument();
		expect(hiddenValue('locationName')).toBe('UCL Pool');
		expect(hiddenValue('locationAddress')).toBe(SAVED.address);
		expect(hiddenValue('locationLat')).toBe('51.5246');
		expect(hiddenValue('locationLng')).toBe('-0.134');
	});

	it('searches via /api/geocode while typing and picks a result', async () => {
		stubGeocode([FOUND]);
		render(LocationFields, { idPrefix: 't2', locations: [] });

		await expect
			.element(page.getByText('No saved locations yet — search above to add one.'))
			.toBeInTheDocument();

		const search = page.getByLabelText('Search for a location');
		await search.fill('bloomsbury');
		// Debounced auto-search (450ms) — wait for the result to appear.
		const result = page.getByRole('button', { name: /Bloomsbury Pool/ });
		await expect.element(result).toBeInTheDocument();
		await result.click();

		expect(hiddenValue('locationName')).toBe('Bloomsbury Pool');
		expect(hiddenValue('locationLat')).toBe('51.5216');
		const fetchMock = vi.mocked(fetch);
		expect(fetchMock).toHaveBeenCalled();
		const calledUrls = fetchMock.mock.calls.map((c) => String(c[0]));
		expect(calledUrls.some((u) => u.includes('/api/geocode?q=bloomsbury'))).toBe(true);
	});

	it('shows an error state when the lookup fails', async () => {
		vi.stubGlobal(
			'fetch',
			vi.fn().mockResolvedValue({
				ok: false,
				status: 502,
				json: async () => ({ results: [], error: 'Location search is unavailable right now. Please try again.' })
			})
		);
		render(LocationFields, { idPrefix: 't3', locations: [] });

		await page.getByLabelText('Search for a location').fill('somewhere');
		await page.getByRole('button', { name: /Search/ }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent(/unavailable/);
	});

	it('Remove clears the selection so nothing is submitted', async () => {
		render(LocationFields, { idPrefix: 't4', locations: [SAVED] });
		await page.getByRole('button', { name: /UCL Pool/ }).click();
		expect(hiddenValue('locationName')).toBe('UCL Pool');
		await page.getByRole('button', { name: /Remove/ }).click();
		expect(hiddenCount('locationName')).toBe(0);
		// Back at the search UI with saved locations offered again.
		await expect.element(page.getByRole('button', { name: /UCL Pool/ })).toBeInTheDocument();
	});
});
