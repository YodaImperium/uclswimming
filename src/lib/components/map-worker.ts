// src/lib/components/map-worker.ts
//
// Point MapLibre at the BUNDLED worker file (emitted by Vite via the `?url`
// import) instead of the map component's default unpkg CDN URL, so the map
// works without runtime CDN access. Import this module BEFORE any map
// component so the side effect runs before Map.svelte's module-level fallback
// (which only sets the CDN URL when none is set yet).

import * as MapLibreGL from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

if (typeof window !== 'undefined' && !MapLibreGL.getWorkerUrl()) {
	MapLibreGL.setWorkerUrl(workerUrl);
}
