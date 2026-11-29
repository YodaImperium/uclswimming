<!--
	LocationFields — the admin location picker. Instead of typing name/address/
	lat/lng by hand, the admin SEARCHES for the venue: saved locations (already
	in the DB) are offered as quick picks, and anything else is looked up via
	GET /api/geocode (OpenStreetMap Nominatim) — picking a result fills the
	hidden locationName/locationAddress/locationLat/locationLng inputs that
	submit with the form. A selected location shows as a card with a small
	mapcn map preview; "Remove" clears it (an empty name clears the swim's
	location server-side).

	Values initialize from the `values` prop (retained values after a failed
	submit); parents re-mount via {#key form}. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import './map-worker';
	import Button from './Button.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { Map, MapMarker, MarkerContent } from '#lib/components/ui/map/index.js';
	import IconMapPin from '@tabler/icons-svelte/icons/map-pin';
	import IconSearch from '@tabler/icons-svelte/icons/search';
	import IconX from '@tabler/icons-svelte/icons/x';
	import IconLoader from '@tabler/icons-svelte/icons/loader-2';

	/** Structural type of a saved location (avoids importing server code here). */
	export interface LocationOption {
		locationId: string;
		name: string;
		address: string;
		lat: number;
		lng: number;
	}

	/** A picked location — exactly what the hidden inputs submit. */
	interface PickedLocation {
		name: string;
		address: string;
		lat: number;
		lng: number;
	}

	let {
		idPrefix,
		locations = [],
		values = undefined,
		errors = {}
	}: {
		/** Prefix for the field ids, e.g. "add-swim-loc". */
		idPrefix: string;
		/** Saved locations offered as quick picks. */
		locations?: LocationOption[];
		/** Retained values after a failed submit (string form). */
		values?: { name?: string; address?: string; lat?: string; lng?: string };
		/** Per-field errors keyed "location.name" / "location.address" / … */
		errors?: Record<string, string>;
	} = $props();

	// Initial selection from retained values (re-mounted on a new form result).
	let selected = $state<PickedLocation | null>(
		untrack(() =>
			values?.name
				? {
						name: values.name,
						address: values.address ?? '',
						lat: Number(values.lat),
						lng: Number(values.lng)
					}
				: null
		)
	);

	let query = $state('');
	/** null = no search run yet (show saved locations); [] = searched, no hits. */
	let results = $state<PickedLocation[] | null>(null);
	let searching = $state(false);
	let searchError = $state<string | null>(null);

	let searchTimer: ReturnType<typeof setTimeout> | undefined;

	async function runSearch() {
		const q = query.trim();
		if (q.length < 3) {
			results = null;
			return;
		}
		searching = true;
		searchError = null;
		try {
			const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}`);
			const body = await res.json();
			if (!res.ok) throw new Error(body?.error ?? 'Search failed');
			results = (body.results ?? []) as PickedLocation[];
		} catch (e) {
			searchError = e instanceof Error ? e.message : 'Location search failed. Please try again.';
			results = [];
		} finally {
			searching = false;
		}
	}

	/** Debounced auto-search while typing (submit button/Enter search immediately). */
	function onQueryInput() {
		if (searchTimer) clearTimeout(searchTimer);
		searchTimer = setTimeout(() => {
			void runSearch();
		}, 450);
	}

	function pick(loc: PickedLocation) {
		selected = { name: loc.name, address: loc.address, lat: loc.lat, lng: loc.lng };
		results = null;
		query = '';
		searchError = null;
	}

	function change() {
		selected = null;
	}

	function remove() {
		selected = null;
		results = null;
		query = '';
	}

	const hasErrors = $derived(Object.keys(errors).length > 0);
</script>

<div class="location-fields">
	{#if selected}
		<!-- Selected location card + the hidden inputs that actually submit. -->
		<input type="hidden" name="locationName" value={selected.name} />
		<input type="hidden" name="locationAddress" value={selected.address} />
		<input type="hidden" name="locationLat" value={selected.lat} />
		<input type="hidden" name="locationLng" value={selected.lng} />

		<div class="selected-card">
			<div class="selected-head">
				<span class="selected-pin" aria-hidden="true"><IconMapPin /></span>
				<div class="selected-text">
					<p class="selected-name">{selected.name}</p>
					<p class="selected-address">{selected.address}</p>
				</div>
			</div>
			<div class="selected-map" role="img" aria-label="Map showing {selected.name}">
				<Map
					class="h-full w-full"
					center={[selected.lng, selected.lat]}
					zoom={15}
					options={{ interactive: false, attributionControl: { compact: true } }}
				>
					<MapMarker longitude={selected.lng} latitude={selected.lat} anchor="bottom">
						<MarkerContent>
							<span class="marker-pin" aria-hidden="true"><IconMapPin /></span>
						</MarkerContent>
					</MapMarker>
				</Map>
			</div>
			<div class="selected-actions">
				<Button variant="outline" onclick={change}>Change</Button>
				<Button variant="ghost" onclick={remove}><IconX aria-hidden="true" /> Remove</Button>
			</div>
		</div>
	{:else}
		<!-- Lookup search: type a venue, pick a result (or a saved location).
		     A div, not a <form> — this component lives inside the parent's form. -->
		<div class="search-row">
			<Input
				id="{idPrefix}-search"
				type="search"
				placeholder="Search for the venue, e.g. UCL Pool…"
				aria-label="Search for a location"
				bind:value={query}
				oninput={onQueryInput}
				onkeydown={(e) => {
					if (e.key === 'Enter') {
						e.preventDefault();
						if (searchTimer) clearTimeout(searchTimer);
						void runSearch();
					}
				}}
				class="min-h-11 text-sm"
			/>
			<Button
				type="button"
				variant="outline"
				disabled={searching}
				onclick={() => {
					if (searchTimer) clearTimeout(searchTimer);
					void runSearch();
				}}
			>
				{#if searching}
					<IconLoader class="animate-spin" aria-hidden="true" />
				{:else}
					<IconSearch aria-hidden="true" />
				{/if}
				Search
			</Button>
		</div>

		{#if results === null}
			{#if locations.length > 0}
				<div class="result-section">
					<p class="result-label">Saved locations</p>
					<ul class="result-list" role="listbox" aria-label="Saved locations">
						{#each locations as loc (loc.locationId)}
							<li>
								<button type="button" class="result-item" onclick={() => pick(loc)}>
									<IconMapPin class="result-pin" aria-hidden="true" />
									<span class="result-text">
										<span class="result-name">{loc.name}</span>
										<span class="result-address">{loc.address}</span>
									</span>
								</button>
							</li>
						{/each}
					</ul>
				</div>
			{:else}
				<p class="hint-text">No saved locations yet — search above to add one.</p>
			{/if}
		{:else if searching}
			<p class="hint-text"><IconLoader class="inline animate-spin" aria-hidden="true" /> Searching…</p>
		{:else if searchError}
			<p class="error-text" role="alert">{searchError}</p>
		{:else if results.length === 0}
			<p class="hint-text">No places found for “{query.trim()}”.</p>
		{:else}
			<div class="result-section">
				<p class="result-label">Places</p>
				<ul class="result-list" role="listbox" aria-label="Search results">
					{#each results as r (r.lat + ',' + r.lng + ',' + r.name)}
						<li>
							<button type="button" class="result-item" onclick={() => pick(r)}>
								<IconMapPin class="result-pin" aria-hidden="true" />
								<span class="result-text">
									<span class="result-name">{r.name}</span>
									<span class="result-address">{r.address}</span>
								</span>
							</button>
						</li>
					{/each}
				</ul>
			</div>
		{/if}
	{/if}

	{#if hasErrors}
		{#each Object.entries(errors) as [field, message] (field)}
			<p class="error-text" role="alert">{message}</p>
		{/each}
	{:else if !selected}
		<p class="hint-text">Leave empty to leave the swim without a location.</p>
	{/if}
</div>

<style>
	.location-fields {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.search-row {
		display: flex;
		gap: 0.5rem;
		align-items: center;
	}

	.search-row :global(.form-field) {
		flex: 1;
		min-width: 0;
	}

	.hint-text {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.error-text {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-danger);
	}

	.result-section {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}

	.result-label {
		margin: 0;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-muted);
	}

	.result-list {
		margin: 0;
		padding: 0;
		list-style: none;
		display: flex;
		flex-direction: column;
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		overflow: hidden;
		background-color: var(--color-surface);
	}

	.result-item {
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
		width: 100%;
		min-height: 44px;
		padding: 0.625rem 0.75rem;
		border: none;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
	}

	.result-item:hover {
		background-color: color-mix(in srgb, var(--color-brand) 6%, var(--color-surface));
	}

	.result-item:focus-visible {
		outline: 2px solid var(--color-brand);
		outline-offset: -2px;
	}

	:global(.result-pin) {
		flex-shrink: 0;
		margin-top: 0.125rem;
		color: var(--color-brand);
	}

	:global(.result-pin svg) {
		width: 1rem;
		height: 1rem;
	}

	.result-text {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
	}

	.result-name {
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-ink);
	}

	.result-address {
		font-size: 0.75rem;
		color: var(--color-muted);
	}

	/* Selected location card. */
	.selected-card {
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		padding: 0.75rem;
		background-color: var(--color-surface);
	}

	.selected-head {
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
	}

	.selected-pin {
		flex-shrink: 0;
		margin-top: 0.125rem;
		color: var(--color-brand);
	}

	.selected-pin :global(svg) {
		width: 1.125rem;
		height: 1.125rem;
	}

	.selected-text {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
	}

	.selected-name {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		color: var(--color-ink);
	}

	.selected-address {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.selected-map {
		height: 9rem;
		border: 1px solid var(--color-border);
		border-radius: 0.375rem;
		overflow: hidden;
		background-color: var(--color-surface);
	}

	.selected-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.marker-pin {
		display: flex;
		color: var(--color-brand);
		filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.45));
	}

	.marker-pin :global(svg) {
		width: 1.5rem;
		height: 1.5rem;
	}
</style>
