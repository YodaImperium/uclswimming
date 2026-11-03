<!--
	Share-link claim interface (Requirements 3.3, 4.1–4.3, 4.5, 4.7, 5.2, 6.2),
	whole-week view: a share token resolves to a WEEK, and the page shows every
	swim in it on a single page. Each swim is a ROW (day + time header) and its
	lanes sit side by side on wide screens, collapsing to a single column on
	mobile (Req 9). All colours/fonts come from theme tokens (Req 10 — no hex
	literals). The LaneCard component is reused for every lane.

	Content comes from +page.server.ts:
	  - week:  the week this link is for (its single release time);
	  - swims: each swim with its date/time and lanes (availability + occupants);
	  - form:  the result of the `claim` action — on success it carries the
	           claimId + expiresAt driving the live 3-minute countdown (Req 4.3)
	           and the authenticate prompt, plus the swimId/laneId it applied to;
	           on failure a per-lane error message scoped to its swim+lane.
-->
<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import LaneCard from '#lib/components/LaneCard.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const EXPIRY_MESSAGE =
		'Your reservation expired because authentication was not completed in time.';

	const signedIn = $derived(data.signedIn);
	const confirmed = $derived(form && 'confirmed' in form && form.confirmed === true);
	const claimed = $derived(form && 'claimed' in form && form.claimed === true);
	const released = $derived(form && 'released' in form && form.released === true);
	const alreadyClaimed = $derived(form && 'error' in form && form.error === 'already_claimed');

	// The swim + lane a per-lane error applies to (so only that card shows it).
	const erroredSwimId = $derived.by((): string | null => {
		if (!form || claimed || confirmed || alreadyClaimed) return null;
		if ('swimId' in form && typeof form.swimId === 'string') return form.swimId;
		return null;
	});
	const erroredLaneId = $derived.by((): string | null => {
		if (!form || claimed || confirmed || alreadyClaimed) return null;
		if ('laneId' in form && typeof form.laneId === 'string') return form.laneId;
		return null;
	});

	// --- Live countdown (Req 4.3) ------------------------------------------

	const expiresAt = $derived(
		claimed && form && 'expiresAt' in form ? new Date(form.expiresAt as string) : null
	);

	let now = $state(Date.now());

	$effect(() => {
		if (!expiresAt) return;
		now = Date.now();
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	const remainingMs = $derived(expiresAt ? Math.max(0, expiresAt.getTime() - now) : 0);
	const expired = $derived(expiresAt !== null && remainingMs === 0);

	const countdown = $derived.by(() => {
		const totalSeconds = Math.ceil(remainingMs / 1000);
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	});

	// --- Formatting --------------------------------------------------------

	function formatDate(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, {
			weekday: 'long',
			day: 'numeric',
			month: 'long',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for a swim's date block. */
	function dateBlock(ymd: string): { month: string; day: string } {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
	}

	/** Totals across the whole week for the hero summary. */
	const totalSignedUp = $derived(
		data.swims.reduce(
			(sum, s) => sum + s.lanes.reduce((ls, l) => ls + (l.spotCount - l.available), 0),
			0
		)
	);
	const totalSpots = $derived(
		data.swims.reduce((sum, s) => sum + s.lanes.reduce((ls, l) => ls + l.spotCount, 0), 0)
	);

	/**
	 * Swim days always displayed chronologically (earliest first), regardless of
	 * the order the load returned them in. Compares the combined date+time
	 * (YYYY-MM-DD + HH:MM:SS sorts lexicographically = chronologically).
	 */
	const sortedSwims = $derived(
		[...data.swims].sort((a, b) =>
			`${a.swimDate}T${a.swimTime}`.localeCompare(`${b.swimDate}T${b.swimTime}`)
		)
	);
</script>

<svelte:head>
	<title>Sign up — UCL Swimming</title>
</svelte:head>

<main class="page">
	<!-- Week hero -->
	<header class="event-hero">
		<div class="event-info">
			<h1 class="event-title">UCL Swimming</h1>
			<p class="event-meta">Sign up for this week’s swims</p>
			<p class="event-count">{totalSignedUp} of {totalSpots} spots taken this week</p>
			{#if signedIn}
				<p class="signed-in" aria-live="polite">
					Signed in as <strong>{signedIn.displayName}</strong>
				</p>
			{/if}
		</div>
	</header>

	<!-- Status panels -->
	{#if alreadyClaimed && form && 'message' in form}
		<p class="banner banner-error" role="alert">{form.message}</p>
	{/if}

	{#if released}
		<section class="banner banner-success" aria-live="polite">
			<h2 class="banner-title">Spot cancelled</h2>
			<p class="banner-sub">Your spot has been released and is now available again.</p>
		</section>
	{/if}

	{#if confirmed}
		<section class="banner banner-success" aria-live="polite">
			<h2 class="banner-title">You're in!</h2>
			<p class="banner-sub">Your spot is confirmed under your account.</p>
		</section>
	{:else if claimed}
		<section class="banner banner-reserved" aria-live="polite">
			{#if expired}
				<h2 class="banner-title banner-expired">Reservation expired</h2>
				<p class="banner-sub banner-expired-text">{EXPIRY_MESSAGE}</p>
				<a class="btn-primary" href="/e/{data.token}">Try again</a>
			{:else}
				<h2 class="banner-title">Spot reserved!</h2>
				<p class="banner-sub">
					Authenticate within <strong>{countdown}</strong> to keep your spot.
				</p>
				<div class="countdown" role="timer" aria-label="Time remaining to authenticate">
					{countdown}
				</div>
				<a class="btn-primary" href="/auth/login?returnTo=/e/{data.token}">
					Authenticate to keep my spot
				</a>
			{/if}
		</section>
	{/if}

	{#if form && 'message' in form && !claimed && form.error === 'not_open'}
		<p class="banner banner-error" role="alert">{form.message}</p>
	{/if}

	<!-- The week, one row per swim (chronological) -->
	{#if sortedSwims.length === 0}
		<p class="empty-state">No swims have been scheduled for this week yet.</p>
	{:else}
		{#each sortedSwims as swim (swim.swimId)}
			<section class="swim-row" aria-labelledby={`swim-${swim.swimId}`}>
				<div class="swim-header">
					<div class="date-block" aria-hidden="true">
						<span class="date-month">{dateBlock(swim.swimDate).month}</span>
						<span class="date-day">{dateBlock(swim.swimDate).day}</span>
					</div>
					<div class="swim-heading-text">
						<h2 id={`swim-${swim.swimId}`} class="swim-title">{formatDate(swim.swimDate)}</h2>
						<p class="swim-time">Swim at {formatTime(swim.swimTime)}</p>
					</div>
				</div>

				<div class="lane-grid">
					{#each swim.lanes as lane (lane.laneId)}
						{@const myLaneId =
							data.myClaims.find((c) => c.swimId === swim.swimId)?.laneId ?? null}
						<LaneCard
							{lane}
							swimId={swim.swimId}
							disabled={Boolean(claimed || confirmed)}
							signedUpLaneId={myLaneId}
							errorMessage={erroredSwimId === swim.swimId &&
							erroredLaneId === lane.laneId &&
							form &&
							'message' in form
								? String(form.message)
								: null}
						/>
					{/each}
				</div>
			</section>
		{/each}
	{/if}
</main>

<style>
	/*
	 * Mobile-first single column. The page column is wide enough to lay out 2–3
	 * lanes side by side on larger screens (the lane grid handles the responsive
	 * columns); on a phone every lane stacks. Theme tokens only (Req 10.3).
	 */
	.page {
		width: 100%;
		max-width: 64rem; /* room for a few lanes side by side on desktop */
		margin-inline: auto;
		padding: 1.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.event-hero {
		display: flex;
		gap: 1rem;
		align-items: flex-start;
	}

	.event-info {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-width: 0;
	}

	.event-title {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--color-ink);
		line-height: 1.15;
	}

	.event-meta {
		margin: 0;
		font-size: 0.9375rem;
		color: var(--color-nav-text);
	}

	.event-count {
		margin: 0.125rem 0 0;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-text);
		opacity: 0.7;
	}

	.signed-in {
		margin: 0.375rem 0 0;
		font-size: 0.8125rem;
		color: var(--color-accent-alt);
	}

	/* Banners (reserved / confirmed / error) */
	.banner {
		border-radius: 0.75rem;
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		align-items: flex-start;
	}

	.banner-success {
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-accent);
	}

	.banner-reserved {
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-mistral-primary);
	}

	.banner-error {
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-danger);
		color: var(--color-danger);
		font-weight: 600;
		font-size: 0.9375rem;
		margin: 0;
	}

	.banner-title {
		margin: 0;
		font-size: 1.25rem;
		font-weight: 700;
		color: var(--color-ink);
		letter-spacing: -0.01em;
	}

	.banner-expired {
		color: var(--color-danger);
	}

	.banner-sub {
		margin: 0;
		font-size: 0.9375rem;
		color: var(--color-nav-text);
	}

	.banner-expired-text {
		color: var(--color-danger);
	}

	.countdown {
		font-size: 2.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-mistral-primary);
		letter-spacing: 0.02em;
		line-height: 1;
	}

	.btn-primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		min-height: 48px;
		padding-inline: 1.25rem;
		border: none;
		border-radius: 0;
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
		font-family: inherit;
		font-size: 0.9375rem;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.btn-primary:hover {
		background-color: var(--color-ink-hover);
	}

	.btn-primary:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	/* One swim row: a date-block + title header, then its lanes in a grid. */
	.swim-row {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		border-top: 1px solid var(--color-header-border);
		padding-top: 1.25rem;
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
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
	}

	.date-month {
		font-size: 0.625rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--color-mistral-primary);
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
		color: var(--color-nav-text);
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

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}
</style>
