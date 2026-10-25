<!--
	Share-link claim interface (Task 11, Requirements 3.3, 4.1–4.3, 4.5, 4.7,
	5.2, 6.2), presented mobile-first (Req 9) and sourcing every colour/font from
	the centralized theme tokens (Req 10.1/10.3 — no hex or font literals here).

	Content comes from +page.server.ts (a thin adapter over EventService /
	ClaimService):
	  - event:  the swim this link is for (date/time);
	  - lanes:  each lane with its name and available-spot count (Req 3.3);
	  - form:   the result of the `claim` action — on success it carries the
	            claimId + expiresAt driving the live 3-minute countdown (Req 4.3)
	            and the authenticate prompt; on failure it carries a per-lane
	            error message (not_open 6.2 / lane_full 4.7 / spot_taken 5.2).

	Layout (Req 9.1/9.2/9.3/9.4): a single column inside `.app-container`, one
	claim button per lane using the shared `.control` class (>= 44x44px), disabled
	when the lane has no spots. No fixed widths, so there is no horizontal scroll.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// Req 4.5 wording, mirrored here for the client. ClaimService exports the same
	// text as EXPIRY_MESSAGE on the server; this module is client-reachable so we
	// cannot import the server service, and the string is theme-neutral.
	const EXPIRY_MESSAGE =
		'Your reservation expired because authentication was not completed in time.';

	/**
	 * Req 12.1: a valid session was detected server-side. When signed in we show
	 * the member's name and a direct "claim & confirm" flow (no countdown); when
	 * not, we show the reserve-then-authenticate flow.
	 */
	const signedIn = $derived(data.signedIn);

	/**
	 * Req 12.2: the SESSION-FIRST claim succeeded and was confirmed in one action.
	 * The member is done — no countdown, no authenticate prompt.
	 */
	const confirmed = $derived(form && 'confirmed' in form && form.confirmed === true);

	/** True when the last PROVISIONAL claim action reserved a spot (no-session path). */
	const claimed = $derived(form && 'claimed' in form && form.claimed === true);

	/** True when the member already holds a spot in this swim (Req 13.2). */
	const alreadyClaimed = $derived(
		form && 'error' in form && form.error === 'already_claimed'
	);

	/**
	 * The lane that errored on the last claim attempt (for inline messaging).
	 * `already_claimed` is shown as a top-level banner (it applies to the whole
	 * swim, not one lane), so it is excluded here.
	 */
	const erroredLaneId = $derived.by((): string | null => {
		if (!form || claimed || confirmed || alreadyClaimed) return null;
		if ('laneId' in form && typeof form.laneId === 'string') return form.laneId;
		return null;
	});

	// --- Live countdown (Req 4.3) ------------------------------------------
	//
	// Target expiry comes from the successful claim's `expiresAt` (ISO string).
	// A $state tick, advanced by a setInterval registered in $effect (and cleaned
	// up when the effect re-runs or the component unmounts), recomputes the
	// remaining milliseconds each second. When it reaches zero we show the expiry
	// message and offer to try again (Req 4.5).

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

	/** "m:ss" formatting of the remaining window. */
	const countdown = $derived.by(() => {
		const totalSeconds = Math.ceil(remainingMs / 1000);
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	});

	// --- Human-friendly formatting (dependency-free) ------------------------

	/** "YYYY-MM-DD" -> e.g. "Mon 3 Nov 2025" (UTC, matching the service convention). */
	function formatDate(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	/** "HH:MM:SS" -> "HH:MM". */
	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}
</script>

<svelte:head>
	<title>Claim a lane spot — UCL Swimming</title>
</svelte:head>

<main class="app-container">
	<header class="claim-header">
		<h1>Claim a lane spot</h1>
		<p class="swim-meta">
			{formatDate(data.event.swimDate)} · {formatTime(data.event.swimTime)}
		</p>
		<!-- Req 12.1: show the signed-in member so they know they can claim directly. -->
		{#if signedIn}
			<p class="signed-in" aria-live="polite">
				Signed in as <strong>{signedIn.displayName}</strong>
			</p>
		{/if}
	</header>

	<!-- Req 13.2: the member already holds a spot in this swim (either path). -->
	{#if alreadyClaimed && form && 'message' in form}
		<p class="form-error already-claimed" role="alert">{form.message}</p>
	{/if}

	{#if confirmed}
		<!-- Req 12.2: session-first claim bound + confirmed in one action. The
		     authenticated member is done — no countdown, no authenticate prompt. -->
		<section class="reserved-panel confirmed-panel" aria-live="polite">
			<h2 class="reserved-title">You're in! Spot confirmed.</h2>
			<p class="reserved-sub">Your spot is reserved under your account.</p>
		</section>
	{:else if claimed}
		<!-- Successful fast-claim: reservation panel with the live countdown and the
		     authenticate prompt (Req 4.2/4.3), or the expiry state (Req 4.5). -->
		<section class="reserved-panel" aria-live="polite">
			{#if expired}
				<h2 class="reserved-title expired-title">Reservation expired</h2>
				<p class="expired-message">{EXPIRY_MESSAGE}</p>
				<a class="control" href="/e/{data.token}">Try again</a>
			{:else}
				<h2 class="reserved-title">Spot reserved!</h2>
				<p class="reserved-sub">
					Authenticate within the next <strong>{countdown}</strong> to keep your spot.
				</p>
				<div class="countdown" role="timer" aria-label="Time remaining to authenticate">
					{countdown}
				</div>
				<!-- Authenticate prompt. Task 12 wires /auth/callback, which will read
				     the pending_claim cookie set by the claim action and confirm it. -->
				<a class="control authenticate" href="/auth/login?returnTo=/e/{data.token}">
					Authenticate to keep my spot
				</a>
			{/if}
		</section>
	{/if}

	<!-- Top-level error (e.g. not_open applies to the whole event) -->
	{#if form && 'message' in form && !claimed && form.error === 'not_open'}
		<p class="form-error" role="alert">{form.message}</p>
	{/if}

	<!-- Lanes with per-lane availability + one claim button each (Req 3.3/4.1) -->
	<section aria-labelledby="lanes-heading" class="section">
		<h2 id="lanes-heading">Lanes</h2>

		<ul class="card-list" role="list">
			{#each data.lanes as lane (lane.laneId)}
				{@const full = lane.available === 0}
				<li class="card">
					<div class="card-main">
						<p class="card-title">{lane.name}</p>
						<p class="card-sub">
							{lane.available} of {lane.spotCount} spot{lane.spotCount === 1 ? '' : 's'} available
						</p>
					</div>

					<form method="POST" action="?/claim" use:enhance class="claim-form">
						<input type="hidden" name="laneId" value={lane.laneId} />
						<button class="control" type="submit" disabled={full || claimed || confirmed}>
							{full ? 'Lane full' : 'Claim a spot'}
						</button>
					</form>

					<!-- Inline error for this lane (lane_full 4.7 / spot_taken 5.2) -->
					{#if erroredLaneId === lane.laneId && form && 'message' in form}
						<p class="form-error" role="alert">{form.message}</p>
					{/if}
				</li>
			{/each}
		</ul>
	</section>
</main>

<style>
	/*
	 * Mobile-first single-column presentation (Req 9.1). All colours/fonts come
	 * from the centralized theme CSS custom properties (Req 10.1/10.3) — no hex or
	 * font literals. Spacing uses rem so nothing forces horizontal overflow
	 * (Req 9.3/9.4).
	 */
	.claim-header {
		padding-block: 0.5rem 0.25rem;
	}

	.claim-header h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.15;
		color: var(--color-accent-alt);
	}

	.swim-meta {
		margin: 0.25rem 0 0;
		color: var(--color-text);
		opacity: 0.8;
	}

	/* Req 12.1: signed-in indicator. Theme tokens only. */
	.signed-in {
		margin: 0.5rem 0 0;
		color: var(--color-accent-alt);
		font-size: 0.95rem;
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.section h2 {
		margin: 0;
		font-size: 1.25rem;
		color: var(--color-accent-alt);
		border-bottom: 2px solid var(--color-accent);
		padding-bottom: 0.25rem;
	}

	.card-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.card {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.card-main {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}

	.card-title {
		margin: 0;
		font-weight: 600;
		font-size: 1.05rem;
		color: var(--color-text);
	}

	.card-sub {
		margin: 0;
		color: var(--color-accent-alt);
	}

	.claim-form {
		margin: 0;
	}

	/* The claim button fills the card width on mobile but still clears 44x44px
	   via the shared `.control` class. */
	.claim-form .control {
		width: 100%;
	}

	/* Reserved / countdown panel (Req 4.2/4.3/4.5). */
	.reserved-panel {
		background-color: var(--color-surface);
		border: 2px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		align-items: flex-start;
	}

	.reserved-title {
		margin: 0;
		font-size: 1.3rem;
		color: var(--color-accent);
	}

	/* Req 12.2: confirmed-in-one-step panel for the session-first path. */
	.confirmed-panel {
		border-color: var(--color-accent-alt);
	}

	/* Req 13.2: already-holds-a-spot banner. */
	.already-claimed {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-danger);
		border-radius: 0.5rem;
		padding: 0.75rem 1rem;
	}

	.expired-title {
		color: var(--color-danger);
	}

	.reserved-sub {
		margin: 0;
		color: var(--color-text);
	}

	.countdown {
		align-self: stretch;
		text-align: center;
		font-size: 2.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-accent-alt);
		letter-spacing: 0.05em;
	}

	.authenticate {
		align-self: stretch;
		width: 100%;
	}

	.expired-message {
		margin: 0;
		color: var(--color-danger);
	}

	/* Error messages (not_open / lane_full / spot_taken). */
	.form-error {
		margin: 0;
		color: var(--color-danger);
		font-weight: 600;
	}
</style>
