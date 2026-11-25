<!--
	SwimRow — one swim on the sign-up page. Each swim is its own bordered card
	standing on the page background (no divider lines, no container card around
	the week): a date-block + weekday/time header, then its lanes as LaneCards
	in a responsive grid. Mobile-first; theme tokens only (Req 10.3).
-->
<script lang="ts">
	import LaneCard from './LaneCard.svelte';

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

	let {
		swim,
		disabled = false,
		myClaims = [] as { swimId: string; laneId: string }[],
		erroredLaneId = null as string | null,
		errorMessage = null as string | null,
		onbusy
	}: {
		swim: SwimRowSwim;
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
	<div class="swim-header">
		<div class="date-block" aria-hidden="true">
			<span class="date-month">{dateBlock(swim.swimDate).month}</span>
			<span class="date-day">{dateBlock(swim.swimDate).day}</span>
		</div>
		<div class="swim-heading-text">
			<h2 id={`swim-${swim.swimId}`} class="swim-title">{formatDate(swim.swimDate)}</h2>
			<p class="swim-time">{formatTime(swim.swimTime)}</p>
		</div>
	</div>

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
</section>

<style>
	/* Each swim is its own card on the page — bordered, no dividers between
	 * swims and no container card around them. */
	.swim-row {
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		box-shadow: var(--shadow-card);
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.swim-header {
		display: flex;
		gap: 0.875rem;
		align-items: center;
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

	.swim-time {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-muted);
	}

	/*
	 * Responsive lane grid: one column on mobile (Req 9.1/9.3 — no horizontal
	 * scroll), filling to 2–3 columns as width allows. `auto-fit` + a minmax
	 * track width keeps each lane card comfortably wide before wrapping.
	 */
	.lane-grid {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(16rem, 1fr));
		gap: 0.875rem;
	}
</style>
