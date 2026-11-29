<!--
	SwimRow — one swim on the sign-up page. The date-block + weekday/time/location
	header sits OUTSIDE any card, directly on the page background (clicking it
	opens the details pop-up with location + map). Only the lanes are wrapped in
	a single surface card, packed tightly, so the lane cards still read as
	distinct but clearly belong to one swim. Mobile-first; theme tokens only
	(Req 10.3).
-->
<script lang="ts">
	import LaneCard from './LaneCard.svelte';
	import LocationMap from './LocationMap.svelte';
	import IconMapPin from '@tabler/icons-svelte/icons/map-pin';

	/** Structural type of one swim as the sign-up page renders it. */
	export interface SwimRowSwim {
		swimId: string;
		swimDate: string; // YYYY-MM-DD
		swimTime: string; // HH:MM:SS
		lanes: {
			laneId: string;
			name: string;
			spotCount: number;
			available: number;
			occupants: { display: string; adminAdded: boolean }[];
		}[];
	}

	/** Where a swim takes place — the swim's persisted location (from the DB). */
	export interface SwimLocation {
		name: string;
		address: string;
		lat: number;
		lng: number;
	}

	let {
		swim,
		location = null as SwimLocation | null,
		disabled = false,
		myClaims = [] as { swimId: string; laneId: string }[],
		erroredLaneId = null as string | null,
		errorMessage = null as string | null,
		onbusy
	}: {
		swim: SwimRowSwim;
		/** Where this swim takes place; shown in the details pop-up with a map. */
		location?: SwimLocation | null;
		/** True while any claim/release is in flight, or this swim already holds one. */
		disabled?: boolean;
		/** The member's active claims for the week; this swim's entry picks its lane. */
		myClaims?: { swimId: string; laneId: string }[];
		/** When the last action failed for a lane in THIS swim, that lane's id. */
		erroredLaneId?: string | null;
		errorMessage?: string | null;
		onbusy?: (busy: boolean) => void;
	} = $props();

	/** The member's own lane in this swim, if any. */
	const myLaneId = $derived(myClaims.find((c) => c.swimId === swim.swimId)?.laneId ?? null);

	// --- Details pop-up (location + map) ------------------------------------
	//
	// The card itself has no room for extra metadata, so a "Details" button in
	// the header opens a native <dialog> (same pattern as LaneCard's attendee
	// list) with the swim's location and a map.

	let detailsDialog: HTMLDialogElement | undefined = $state();
	// The MapLibre map is only mounted while the dialog is open — a map created
	// in a display:none dialog has a 0x0 container and would render blank.
	// (<dialog> fires `close` but no `open` event, so openDetails sets the flag.)
	let detailsOpen = $state(false);

	function openDetails() {
		detailsOpen = true;
		detailsDialog?.showModal();
	}

	function closeOnBackdrop(e: MouseEvent) {
		if (e.target === detailsDialog) detailsDialog?.close();
	}

	// --- Formatting --------------------------------------------------------

	function formatDate(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			timeZone: 'GMT'
		});
	}

	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for the swim's date block. */
	function dateBlock(ymd: string): { month: string; day: string } {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
	}
</script>

<section class="swim-row" aria-labelledby={`swim-${swim.swimId}`}>
	<!-- The date block + title/time part of the header IS the pop-up trigger —
	     a button sized to its content (not stretched across the full width), so
	     only that part is clickable. Spans keep the markup valid inside a button;
	     the swim title span carries the id the section is labelled by. -->
	<div class="swim-header">
		<button
			type="button"
			class="swim-open-details"
			onclick={openDetails}
			aria-haspopup="dialog"
			aria-label="Show details for {formatDate(swim.swimDate)} at {formatTime(swim.swimTime)}"
		>
			<span class="date-block" aria-hidden="true">
				<span class="date-month">{dateBlock(swim.swimDate).month}</span>
				<span class="date-day">{dateBlock(swim.swimDate).day}</span>
			</span>
			<span class="swim-heading-text">
				<span id={`swim-${swim.swimId}`} class="swim-title">{formatDate(swim.swimDate)}</span>
				<span class="swim-time"
					>{formatTime(swim.swimTime)}{#if location}{` · ${location.name}`}{/if}</span
				>
			</span>
		</button>
	</div>

	<div class="swim-lanes">
		<div class="lane-grid">
			{#each swim.lanes as lane (lane.laneId)}
				<LaneCard
					{lane}
					swimId={swim.swimId}
					{disabled}
					{onbusy}
					signedUpLaneId={myLaneId}
					errorMessage={erroredLaneId === lane.laneId ? errorMessage : null}
				/>
			{/each}
		</div>
	</div>

	<!-- Extra swim metadata (location + map) lives in this pop-up: there is no
	     space for it on the card itself. Native dialog, closed via the × button,
	     Escape, or a backdrop click. -->
	<dialog
		class="details-dialog"
		bind:this={detailsDialog}
		onclick={closeOnBackdrop}
		onclose={() => (detailsOpen = false)}
		aria-label="Details for {formatDate(swim.swimDate)} at {formatTime(swim.swimTime)}"
	>
		<header class="details-head">
			<div class="details-title">
				<h3 class="details-heading">{formatDate(swim.swimDate)}</h3>
				<p class="details-time">{formatTime(swim.swimTime)}</p>
			</div>
			<button type="button" class="details-close" onclick={() => detailsDialog?.close()} aria-label="Close details">
				×
			</button>
		</header>
		<div class="details-body">
			{#if detailsOpen && location}
				<div class="location-block">
					<IconMapPin class="mt-0.5 size-5 shrink-0 text-brand" aria-hidden="true" />
					<div class="location-text">
						<p class="location-name">{location.name}</p>
						<p class="location-address">{location.address}</p>
					</div>
				</div>
				<LocationMap lat={location.lat} lng={location.lng} name={location.name} />
			{/if}
		</div>
	</dialog>
</section>

<style>
	/* The swim block itself is uncarded — its header shows the page background. */
	.swim-row {
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
	}

	/* Only the lanes are carded: one surface card per swim wrapping the lane
	 * grid tightly, so the lane cards stay distinct but clearly group as one
	 * swim. */
	.swim-lanes {
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		box-shadow: var(--shadow-card);
		padding: 0.625rem;
	}

	.swim-header {
		display: flex;
		align-items: center;
	}

	/* The pop-up trigger: a button around just the date block + title/time,
	 * sized to its content (NOT stretched across the header's full width).
	 * Tall enough for the 44px touch target (Req 9.2). */
	.swim-open-details {
		display: flex;
		align-items: center;
		gap: 0.875rem;
		min-height: 44px;
		padding: 0.25rem 0.5rem 0.25rem 0;
		border: none;
		border-radius: 0.5rem;
		background: transparent;
		color: inherit;
		font: inherit;
		text-align: left;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.swim-open-details:hover {
		background-color: color-mix(in srgb, var(--color-brand) 6%, var(--color-surface));
	}

	.swim-open-details:focus-visible {
		outline: 2px solid var(--color-brand);
		outline-offset: 2px;
	}

	/* Details pop-up: same native-dialog pattern as LaneCard's attendee list.
	 * display:flex would override the UA's dialog:not([open]) rule, so it is
	 * re-asserted. */
	.details-dialog {
		margin: auto;
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		padding: 0;
		width: min(92vw, 26rem);
		max-height: min(80vh, 36rem);
		overflow: hidden;
		display: flex;
		flex-direction: column;
		background-color: var(--color-surface);
		color: var(--color-text);
		box-shadow: var(--shadow-pop);
		animation: details-in 0.18s ease-out both;
	}

	.details-dialog:not([open]) {
		display: none;
	}

	@keyframes details-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem) scale(0.98);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.details-dialog {
			animation: none;
		}
	}

	.details-dialog::backdrop {
		background-color: rgb(0 0 0 / 0.45);
		backdrop-filter: blur(3px);
	}

	.details-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.875rem 1.25rem;
		border-bottom: 1px solid var(--color-border);
	}

	.details-title {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		min-width: 0;
	}

	.details-heading {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.details-time {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.details-close {
		border: none;
		background: none;
		font-size: 1.25rem;
		line-height: 1;
		cursor: pointer;
		color: var(--color-muted);
		min-height: 44px;
		min-width: 44px;
		margin: -0.5rem -0.5rem -0.5rem 0;
	}

	.details-close:hover {
		color: var(--color-ink);
	}

	.details-body {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		padding: 1rem 1.25rem 1.25rem;
		overflow-y: auto;
	}

	.location-block {
		display: flex;
		align-items: flex-start;
		gap: 0.625rem;
	}

	.location-text {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
	}

	.location-name {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		color: var(--color-ink);
	}

	.location-address {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.date-block {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 3.5rem;
		height: 3.5rem;
		flex-shrink: 0;
		background-color: var(--color-brand-soft);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
	}

	.date-month {
		font-size: 0.625rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--color-brand);
		line-height: 1;
	}

	.date-day {
		font-size: 1.25rem;
		font-weight: 700;
		color: var(--color-ink);
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
	}

	.swim-heading-text {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
		min-width: 0;
	}

	.swim-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		color: var(--color-ink);
		letter-spacing: -0.01em;
	}

	/* The time line also carries the location name inline ("18:00 · UCL Pool");
	 * the full address + map are in the header's details pop-up. */
	.swim-time {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	/*
	 * Responsive lane grid: one column on mobile (Req 9.1/9.3 — no horizontal
	 * scroll), filling to 2–3 columns as width allows. `auto-fit` + a minmax
	 * track width keeps each lane card comfortably wide before wrapping. The gap
	 * is deliberately tight — the lanes belong to one swim.
	 */
	.lane-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
		gap: 0.5rem;
	}
</style>
