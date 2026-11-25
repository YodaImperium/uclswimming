<!--
	LocationMap — a small map showing a swim's location. Uses the OpenStreetMap
	embed (no API key needed) with a marker at the given coordinates, plus a link
	to open the full map. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	let { lat, lng, name }: { lat: number; lng: number; name?: string } = $props();

	// Roughly 500m around the point (degrees are wider than tall at London's
	// latitude, so the longitude delta is smaller than the latitude delta).
	const DLAT = 0.003;
	const DLNG = 0.005;

	const embedSrc = $derived(
		`https://www.openstreetmap.org/export/embed.html?bbox=${lng - DLNG}%2C${lat - DLAT}%2C${lng + DLNG}%2C${lat + DLAT}&layer=mapnik&marker=${lat}%2C${lng}`
	);
	const fullMapUrl = $derived(
		`https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=17/${lat}/${lng}`
	);
</script>

<div class="location-map">
	<iframe
		src={embedSrc}
		title={name ? `Map showing ${name}` : 'Map showing the swim location'}
		loading="lazy"
		class="map-frame"
	></iframe>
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
		background-color: var(--color-surface);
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
