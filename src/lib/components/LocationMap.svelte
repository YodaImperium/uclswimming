<!--
	LocationMap — a small map showing a swim's location, built on the mapcn
	MapLibre map component (shadcn-svelte registry) with a single pin marker at
	the venue. The map itself is non-interactive (panning/zooming off — the
	dialog it lives in is the interactive surface); the link below opens the
	full map. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	// Sets the bundled MapLibre worker URL — must be imported before the map.
	import './map-worker';
	import { Map, MapMarker, MarkerContent } from '#lib/components/ui/map/index.js';
	import IconMapPin from '@tabler/icons-svelte/icons/map-pin';

	let { lat, lng, name }: { lat: number; lng: number; name?: string } = $props();

	const fullMapUrl = $derived(
		`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`
	);
</script>

<div class="location-map">
	<div class="map-frame" role="img" aria-label={name ? `Map showing ${name}` : 'Map showing the swim location'}>
		<Map
			class="h-full w-full"
			center={[lng, lat]}
			zoom={15.5}
			options={{ interactive: false, attributionControl: { compact: true } }}
		>
			<MapMarker longitude={lng} latitude={lat} anchor="bottom">
				<MarkerContent>
					<span class="marker-pin" aria-hidden="true"><IconMapPin /></span>
				</MarkerContent>
			</MapMarker>
		</Map>
	</div>
	<a class="map-link" href={fullMapUrl} target="_blank" rel="noopener noreferrer">
		Open in OpenStreetMap
	</a>
</div>

<style>
	.location-map {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
	}

	.map-frame {
		width: 100%;
		aspect-ratio: 16 / 9;
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		overflow: hidden;
		background-color: var(--color-surface);
	}

	/* The pin marker: brand-colored, anchored at its tip (anchor="bottom"). */
	.marker-pin {
		display: flex;
		color: var(--color-brand);
		filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.45));
	}

	.marker-pin :global(svg) {
		width: 1.875rem;
		height: 1.875rem;
	}

	.map-link {
		align-self: flex-start;
		font-size: 0.75rem;
		color: var(--color-brand);
		text-decoration: underline;
	}

	.map-link:hover {
		color: var(--color-brand-hover);
	}

	.map-link:focus-visible {
		outline: 2px solid var(--color-brand);
		outline-offset: 2px;
	}
</style>
