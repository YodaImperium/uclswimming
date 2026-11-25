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
	import { toast } from 'svelte-sonner';
	import LaneCard from '#lib/components/LaneCard.svelte';
	import WeekSection from '#lib/components/WeekSection.svelte';
	import Toast from '#lib/components/Toast.svelte';
	import Toaster from '#lib/components/ui/sonner/sonner.svelte';
	import ToggleGroup from '#lib/components/ui/toggle-group/toggle-group.svelte';
	import ToggleGroupItem from '#lib/components/ui/toggle-group/toggle-group-item.svelte';
	import HalftoneReveal from '#lib/components/HalftoneReveal.svelte';
	import coverSrc from '#lib/assets/fblogo.png?url';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const EXPIRY_MESSAGE =
		'Your reservation expired because authentication was not completed in time.';

	// True while ANY lane's claim/release action is in flight. Passed down as
	// `disabled` so no other lane can be clicked during the (potentially slow)
	// round trip — without this, impatient repeated clicks each inserted a
	// duplicate pending reservation.
	let anyPending = $state(false);

	const signedIn = $derived(data.signedIn);
	const confirmed = $derived(form && 'confirmed' in form && form.confirmed === true);
	const claimed = $derived(form && 'claimed' in form && form.claimed === true);
	const released = $derived(form && 'released' in form && form.released === true);
	const alreadyClaimed = $derived(form && 'error' in form && form.error === 'already_claimed');

	/**
	 * The swim a just-completed claim/confirm action applied to. While set, every
	 * lane IN THAT SWIM is disabled (a spot is already held there) — lanes in
	 * OTHER swims stay claimable, because one claim per swim is allowed (Req 13)
	 * and only the claimed swim may grey out.
	 */
	const claimedSwimId = $derived(
		claimed || confirmed
			? form && 'swimId' in form && typeof form.swimId === 'string'
				? form.swimId
				: null
			: null
	);

	/**
	 * The member's own lane per swim, from the loaded session claims merged with
	 * a just-CONFIRMED action result — so the claimed swim greys out immediately
	 * when the action returns, without waiting for a refresh. A provisional
	 * no-session claim (`claimed`) is deliberately NOT merged: the member is not
	 * signed in yet, so their lane must not offer the release button.
	 */
	const effectiveMyClaims = $derived.by(() => {
		const merged = [...data.myClaims];
		if (
			confirmed &&
			form &&
			'swimId' in form &&
			'laneId' in form &&
			typeof form.swimId === 'string' &&
			typeof form.laneId === 'string' &&
			!merged.some((c) => c.swimId === form.swimId)
		) {
			merged.push({ swimId: form.swimId, laneId: form.laneId });
		}
		return merged;
	});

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

	// --- Informational toasts (shadcn-svelte sonner) -------------------------
	//
	// Only the purely informational outcomes go through the sonner Toaster
	// mounted below (bottom-left on desktop, full-width bottom on mobile).
	// The login-flow toasts ("Spot reserved!" / "Reservation expired") keep the
	// custom Toast component — they are sticky and carry the countdown and the
	// sign-in link. Each action response replaces `form`, so comparing object
	// identity fires exactly one toast per response.

	let handledForm: ActionData | null = null;

	$effect(() => {
		if (!form || form === handledForm) return;
		handledForm = form;

		if (alreadyClaimed && 'message' in form) toast.error(String(form.message));
		if (released) {
			toast.success('Spot cancelled', {
				description: 'Your spot has been released and is now available again.'
			});
		}
		if (confirmed) {
			toast.success("You're in!", {
				description: 'Your spot is confirmed under your account.'
			});
		}
		if ('message' in form && !claimed && form.error === 'not_open') {
			toast.error(String(form.message));
		}
	});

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

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for a swim's date block. */
	function dateBlock(ymd: string): { month: string; day: string } {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
	}

	/** "YYYY-MM-DD" -> "3 Nov 2025" (UTC, matching the date-block convention). */
	function formatDayMonthYear(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString('en', {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	/**
	 * Compact label for a week's date range (first..last swim day): a single day
	 * stays "3 Nov 2025"; days in the same month collapse to "3 – 5 Nov 2025";
	 * otherwise "30 Nov 2025 – 2 Dec 2025". Used as the WeekSection title so the
	 * grouped swim rows read as one week.
	 */
	function weekLabel(first: string, last: string): string {
		if (!last || first === last) return formatDayMonthYear(first);
		const d1 = new Date(`${first}T00:00:00Z`);
		const d2 = new Date(`${last}T00:00:00Z`);
		if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return `${first} – ${last}`;
		const sameMonth =
			d1.getUTCFullYear() === d2.getUTCFullYear() && d1.getUTCMonth() === d2.getUTCMonth();
		if (sameMonth) {
			const month = d1.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' });
			return `${d1.getUTCDate()} – ${d2.getUTCDate()} ${month} ${d1.getUTCFullYear()}`;
		}
		return `${formatDayMonthYear(first)} – ${formatDayMonthYear(last)}`;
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

	// --- Lane filter (mobile: lanes of a swim stack, not side by side) ------

	/**
	 * Distinct lane names across the whole week, sorted naturally so "Lane 2"
	 * comes before "Lane 10". The filter offers one radio per lane type
	 * automatically — whatever lanes this week has, they all appear.
	 */
	const laneNames = $derived(
		[...new Set(data.swims.flatMap((s) => s.lanes.map((l) => l.name)))].sort((a, b) =>
			a.localeCompare(b, undefined, { numeric: true })
		)
	);

	/** Selected lane filter; 'all' (the default) shows every lane. */
	let laneFilter = $state('all');

	/**
	 * Pill styling for one lane-filter option: brand-filled when selected
	 * (bits-ui single-select sets data-state="on" / aria-checked), soft brand
	 * tint on hover otherwise, and a 44px touch target (Req 9.2).
	 */
	const laneFilterItemClass =
		'rounded-full min-h-11 px-4 text-sm hover:bg-brand-soft data-[state=on]:bg-brand data-[state=on]:hover:bg-brand-hover data-[state=on]:text-on-brand data-[state=on]:hover:text-on-brand data-[state=on]:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand aria-pressed:border-brand';

	/**
	 * The swims as displayed under the current lane filter. With a specific
	 * lane selected, each swim keeps only its lanes of that name and swims
	 * without one drop out, so on mobile the member scrolls only the lane
	 * type they are interested in. 'all' leaves the week untouched.
	 */
	const visibleSwims = $derived(
		laneFilter === 'all'
			? sortedSwims
			: sortedSwims
					.map((s) => ({ ...s, lanes: s.lanes.filter((l) => l.name === laneFilter) }))
					.filter((s) => s.lanes.length > 0)
	);

	/**
	 * Week card header: the week's date range (first..last swim day) and swim
	 * count — computed over the WHOLE week, not the lane-filtered view, so the
	 * grouping label always describes everything inside the card.
	 */
	const weekTitle = $derived(
		sortedSwims.length === 0
			? ''
			: weekLabel(sortedSwims[0].swimDate, sortedSwims[sortedSwims.length - 1].swimDate)
	);
	const weekSubtitle = $derived(
		`${sortedSwims.length} ${sortedSwims.length === 1 ? 'swim' : 'swims'} this week`
	);
</script>

<svelte:head>
	<title>Sign up — UCL Swimming</title>
</svelte:head>

<main class="page">
	<!-- Split hero: on wide screens the event info sits on the left and the
	     square cover thumbnail on the right (Luma-style); on mobile the cover
	     stays on top and the info below it. -->
	<div class="top-split">
		<div class="cover">
			<!-- Halftone-printed cover: dots swell into the real photo around the
			     pointer; ink/paper come from the theme tokens. Square at all sizes. -->
			<HalftoneReveal
				src={coverSrc}
				mode="mono"
				shape="dot"
				cellSize={5}
				angle={45}
				inkColor="var(--color-brand-hover)"
				paperColor="var(--color-surface)"
				revealRadius={80}
				softness={0.6}
				linger={1.2}
				wander={false}
				clickBurst
				intro
				reverse
				role="img"
				aria-label="UCL Swimming club logo printed as a halftone dot screen"
			/>
		</div>

		<header class="event-hero">
			<div class="event-info">
			<h1 class="event-title">Fitness Squad Sessions</h1>
			<p class="event-meta">
				Sign up for this week’s swims · {totalSignedUp} of {totalSpots} spots taken
			</p>
			{#if signedIn}
				<p class="signed-in" aria-live="polite">
					Signed in as <strong>{signedIn.displayName}</strong>
				</p>
			{/if}
			</div>
		</header>
	</div>

	<!-- Informational outcomes (cancelled / confirmed / plain errors) surface as
	     sonner toasts — bottom-left on desktop, full-width bottom on mobile.
	     Fired from the action result via the effect above. -->
	<Toaster position="bottom-left" />

	<!-- Login-flow toasts stay on the custom Toast component: sticky, with the
	     countdown and the sign-in link (the reserved one stays until acted on). -->
	{#if claimed && !confirmed}
		{#if expired}
			<Toast variant="error" title="Reservation expired" role="alert" duration={0}>
				{EXPIRY_MESSAGE}
				<a class="btn-primary" href="/e/{data.token}">Try again</a>
			</Toast>
		{:else}
			<Toast variant="warning" title="Spot reserved!" duration={0}>
				Authenticate with UCL to keep your spot.
				<div class="countdown" role="timer" aria-label="Time remaining to authenticate">
					{countdown}
				</div>
				<a class="btn-primary" href="/auth/login?returnTo=/e/{data.token}">
					Sign in with UCL
				</a>
			</Toast>
		{/if}
	{/if}

	<!-- Lane filter: on mobile the lanes of each swim stack in a single column
	     instead of sitting side by side, so a single-select pill menu lets the
	     member focus on the one lane type they are interested in (items expose
	     role="radio" + aria-checked, so it stays a real radio group for AT).
	     Options are derived from the lane names present in this week — every
	     lane type is offered automatically — and the default is "All lanes".
	     Hidden when the week has only a single lane type, where filtering would
	     be a no-op. -->
	{#if laneNames.length > 1}
		<div class="lane-filter">
			<ToggleGroup
				type="single"
				variant="outline"
				spacing={2}
				value={laneFilter}
				onValueChange={(v) => {
					// bits-ui single-select emits "" when the active pill is clicked
					// again; treat that as "back to all lanes", never as no selection.
					laneFilter = v === '' ? 'all' : v;
				}}
				class="w-full flex-wrap"
				aria-labelledby="lane-filter-label"
			>
				<ToggleGroupItem value="all" class={laneFilterItemClass}>All lanes</ToggleGroupItem>
				{#each laneNames as name (name)}
					<ToggleGroupItem value={name} class={laneFilterItemClass}>{name}</ToggleGroupItem>
				{/each}
			</ToggleGroup>
		</div>
	{/if}

	<!-- The week as one grouped card (WeekSection), one row per swim
	     (chronological) inside it, under the lane filter -->
	{#if visibleSwims.length === 0}
		<p class="empty-state">No swims have been scheduled for this week yet.</p>
	{:else}
		<WeekSection title={weekTitle} subtitle={weekSubtitle}>
			{#each visibleSwims as swim (swim.swimId)}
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
							{@const myLaneId =
								effectiveMyClaims.find((c) => c.swimId === swim.swimId)?.laneId ?? null}
							<LaneCard
								{lane}
								swimId={swim.swimId}
								disabled={anyPending || claimedSwimId === swim.swimId}
								onbusy={(busy) => {
									anyPending = busy;
								}}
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
		</WeekSection>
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
		padding: 0.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Top of the page: stacked on mobile (cover above the event info). */
	.top-split {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Luma-style cover at the top of the sign-up page. The halftone canvas fills
	 * it; the box itself stays square at every size. */
	.cover {
		width: 100%;
		aspect-ratio: 1 / 1;
		border-radius: 0.5rem;
		overflow: hidden;
		border: 1px solid var(--color-border);
		box-shadow: var(--shadow-card);
		background-color: var(--color-surface);
	}

	/* The cover stays square at every size; on medium screens cap its width
	 * (centered) so the square never becomes huge while still stacked. */
	@media (min-width: 42rem) and (max-width: 47.99rem) {
		.cover {
			max-width: 26rem;
			margin-inline: auto;
		}
	}

	/*
	 * Wide screens: split view — the event info (title, meta, counts) on the
	 * left, the square cover as a thumbnail on the right, vertically centered
	 * like a Luma event page. The swim rows below span the full width.
	 */
	@media (min-width: 48rem) {
		.page {
			max-width: 68rem;
		}

		.top-split {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(14rem, 20rem);
			gap: 2.5rem;
			align-items: center;
		}

		.event-hero {
			order: 1;
		}

		.cover {
			order: 2;
			max-width: none;
			margin-inline: 0;
		}

		.event-title {
			font-size: 2rem;
		}

		.event-meta {
			font-size: 1rem;
		}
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
		font-size: 2rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--color-ink);
		line-height: 1.15;
	}

	.event-meta {
		margin: 0;
		font-size: 0.9375rem;
		color: var(--color-muted);
	}

	/* Signed-in state as a small brand-tinted chip, not a text line. */
	.signed-in {
		margin: 0.5rem 0 0;
		align-self: flex-start;
		font-size: 0.8125rem;
		color: var(--color-brand);
		background-color: var(--color-brand-soft);
		padding: 0.25rem 0.75rem;
		border-radius: 999px;
	}

	/* Countdown inside the "spot reserved" toast. */
	.countdown {
		font-size: 2.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-brand);
		letter-spacing: 0.02em;
		line-height: 1;
		text-align: center;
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
		background-color: var(--color-brand);
		color: var(--color-on-brand);
		font-family: inherit;
		font-size: 0.9375rem;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.btn-primary:hover {
		background-color: var(--color-brand-hover);
	}

	.btn-primary:focus-visible {
		outline: 2px solid var(--color-brand);
		outline-offset: 2px;
	}

	/* Lane filter above the week: label + wrapping pill options. The pills
	 * themselves clear the 44px touch target (Req 9.2) via min-h-11. */
	.lane-filter {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		align-self: center;
	}

	/* One swim row inside the week card: a date-block + title header, then its
	 * lanes in a grid. The hairline divider only sits BETWEEN rows — the week
	 * card's own header provides the top edge. */
	.swim-row {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		padding-top: 1.25rem;
	}

	.swim-row + .swim-row {
		border-top: 1px solid var(--color-border);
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

	.empty-state {
		margin: 0;
		color: var(--color-muted);
		font-style: italic;
	}
</style>
