<!--
	Share-link claim interface (Task 11, Requirements 3.3, 4.1–4.3, 4.5, 4.7,
	5.2, 6.2), redesigned Luma-style: a single centered column (max 640px) with
	a calendar-style date block in the header, status panels, and one LaneCard
	per lane showing who has already signed up. Mobile-first (Req 9); all
	colours/fonts come from theme tokens (Req 10.1/10.3 — no hex literals).

	Content comes from +page.server.ts:
	  - event:  the swim this link is for (date/time);
	  - lanes:  each lane with name, availability, and the occupant list;
	  - form:   the result of the `claim` action — on success it carries the
	            claimId + expiresAt driving the live 3-minute countdown (Req 4.3)
	            and the authenticate prompt; on failure a per-lane error message.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import LaneCard from '#lib/components/LaneCard.svelte';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const EXPIRY_MESSAGE =
		'Your reservation expired because authentication was not completed in time.';

	const signedIn = $derived(data.signedIn);
	const confirmed = $derived(form && 'confirmed' in form && form.confirmed === true);
	const claimed = $derived(form && 'claimed' in form && form.claimed === true);
	const alreadyClaimed = $derived(
		form && 'error' in form && form.error === 'already_claimed'
	);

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

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for the date block. */
	const dateBlock = $derived.by(() => {
		const d = new Date(`${data.event.swimDate}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
	});

	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

	/** Total signed up across all lanes. */
	const totalSignedUp = $derived(
		data.lanes.reduce((sum, l) => sum + (l.spotCount - l.available), 0)
	);
	const totalSpots = $derived(data.lanes.reduce((sum, l) => sum + l.spotCount, 0));
</script>

<svelte:head>
	<title>Sign up — UCL Swimming</title>
</svelte:head>

<main class="page">
	<!-- Event hero: date block + title + meta, Luma-style -->
	<header class="event-hero">
		<div class="date-block" aria-hidden="true">
			<span class="date-month">{dateBlock.month}</span>
			<span class="date-day">{dateBlock.day}</span>
		</div>
		<div class="event-info">
			<h1 class="event-title">UCL Swimming</h1>
			<p class="event-meta">{formatDate(data.event.swimDate)} · Swim at {formatTime(data.event.swimTime)}</p>
			<p class="event-count">
				{totalSignedUp} of {totalSpots} spots taken
			</p>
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

	<!-- Lanes -->
	<section aria-labelledby="lanes-heading" class="lanes-section">
		<h2 id="lanes-heading" class="section-title">Choose a lane</h2>

		<div class="lane-list">
			{#each data.lanes as lane (lane.laneId)}
				<LaneCard
					{lane}
					disabled={Boolean(claimed || confirmed)}
					errorMessage={erroredLaneId === lane.laneId && form && 'message' in form
						? String(form.message)
						: null}
				/>
			{/each}
		</div>
	</section>
</main>

<style>
	/*
	 * Luma-style mobile-first single column. Centered card column max 640px,
	 * generous padding, theme tokens only (Req 10.3). No fixed widths — no
	 * horizontal scroll on phones (Req 9.3/9.4).
	 */
	.page {
		width: 100%;
		max-width: 40rem; /* 640px */
		margin-inline: auto;
		padding: 1.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Event hero: date block + info side by side (Luma's calendar-icon pattern) */
	.event-hero {
		display: flex;
		gap: 1rem;
		align-items: flex-start;
	}

	.date-block {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 4.5rem;
		height: 4.5rem;
		flex-shrink: 0;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
	}

	.date-month {
		font-size: 0.6875rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--color-mistral-primary);
		line-height: 1;
	}

	.date-day {
		font-size: 1.5rem;
		font-weight: 700;
		color: var(--color-ink);
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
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

	/* Lanes section */
	.lanes-section {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.section-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		color: var(--color-ink);
		letter-spacing: -0.01em;
	}

	.lane-list {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}
</style>
