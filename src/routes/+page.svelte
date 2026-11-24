<!--
	Public Home_Page (Task 10, Requirement 7), presented mobile-first (Req 9) and
	sourcing every colour/font from the centralized theme tokens (Req 10.1/10.3).

	Content comes from HomePageService via +page.server.ts (a thin adapter):
	  - upcomingWeeks: next 20 upcoming weeks, each a clickable card linking to its
	    sign-up page (/e/{shareToken}, which shows the whole week), with its release
	    time (7.2), its list of upcoming swims, and an open / not-yet-open label
	    (7.3/7.4);
	  - noUpcomingSwims + message: the "no scheduled swims" state (7.6);
	  - socialEvents: upcoming socials, title/date/description (7.5).

	Styling note (Req 10.3): all colours use Tailwind token utilities mapped from
	the `@theme` block (bg-surface, text-accent-alt, border-accent-alt, …) or CSS
	custom properties (var(--color-*)). No hex literals or font literals appear in
	this markup.
-->
<script lang="ts">
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	// --- Human-friendly formatting (dependency-free) ------------------------

	/** "YYYY-MM-DD" -> e.g. "Mon 3 Nov 2025" (UTC, matching the service's convention). */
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

	/** A Date (release time) -> readable date + time in UTC (the stored zone). */
	function formatDateTime(d: Date): string {
		if (isNaN(d.getTime())) return '';
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			timeZone: 'UTC'
		});
	}

	/** A short label for a week's date range (single date when first === last). */
	function weekRange(first: string, last: string): string {
		if (!last || first === last) return formatDate(first);
		return `${formatDate(first)} – ${formatDate(last)}`;
	}

	/** "N swims this week" / "1 swim this week" for the card subtitle. */
	function swimSummary(swims: { swimId: string }[]): string {
		return `${swims.length} ${swims.length === 1 ? 'swim' : 'swims'} this week`;
	}

	/**
	 * A week's swim days, always chronological (earliest first) for display,
	 * regardless of the order they arrived in. YYYY-MM-DD + HH:MM:SS sorts
	 * lexicographically = chronologically.
	 */
	function sortedSwims<T extends { swimDate: string; swimTime: string }>(swims: T[]): T[] {
		return [...swims].sort((a, b) =>
			`${a.swimDate}T${a.swimTime}`.localeCompare(`${b.swimDate}T${b.swimTime}`)
		);
	}

	/**
	 * Week cards always displayed chronologically by their earliest swim day,
	 * regardless of the order the load returned them in.
	 */
	const sortedWeeks = $derived(
		[...data.upcomingWeeks].sort((a, b) =>
			a.firstSwimDate.localeCompare(b.firstSwimDate) ||
			a.swims[0].swimTime.localeCompare(b.swims[0].swimTime)
		)
	);
</script>

<svelte:head>
	<title>UCL Swimming — Lane Signups</title>
</svelte:head>

<main class="app-container">
	<header class="home-header">
		<h1>UCL Swimming</h1>
		<p class="tagline">Lane sign-ups, upcoming swims, and club socials.</p>
	</header>

	<!-- Upcoming weeks (Req 7.1–7.4, 7.6) -->
	<section aria-labelledby="swims-heading" class="section">
		<h2 id="swims-heading">Upcoming swims</h2>

		{#if data.noUpcomingSwims}
			<p class="empty-state">{data.noUpcomingSwimsMessage}</p>
		{:else}
			<ul class="card-list" role="list">
				{#each sortedWeeks as week (week.weekId)}
					<li>
						{#if week.signupStatus === 'open' && week.shareToken}
							<!--
								An open week with a share link is navigable: the whole card is a
								real anchor to its claim page (/e/{token}), which shows the whole
								week. Keyboard-focusable and meeting the 44px touch target.
								Not-yet-open weeks, and open weeks with no share link, stay as
								static cards so a tap never leads somewhere broken.
							-->
							<a class="card card-link" href="/e/{week.shareToken}">
								<div class="card-main">
									<p class="card-title">{weekRange(week.firstSwimDate, week.lastSwimDate)}</p>
									<p class="card-sub">{swimSummary(week.swims)}</p>
								</div>

								<ul class="swim-lines" role="list">
									{#each sortedSwims(week.swims) as swim (swim.swimId)}
										<li class="swim-line">
											{formatDate(swim.swimDate)} · {formatTime(swim.swimTime)}
										</li>
									{/each}
								</ul>

								<span class="status status-open">Sign-ups open — tap to sign up for the week</span>
							</a>
						{:else}
							<div class="card">
								<div class="card-main">
									<p class="card-title">{weekRange(week.firstSwimDate, week.lastSwimDate)}</p>
									<p class="card-sub">{swimSummary(week.swims)}</p>
								</div>

								<ul class="swim-lines" role="list">
									{#each sortedSwims(week.swims) as swim (swim.swimId)}
										<li class="swim-line">
											{formatDate(swim.swimDate)} · {formatTime(swim.swimTime)}
										</li>
									{/each}
								</ul>

								{#if week.signupStatus === 'open'}
									<p class="status status-open">Sign-ups open</p>
								{:else}
									<p class="status status-pending">
										Sign-ups not yet open — opens {formatDateTime(week.releaseTime)}
									</p>
								{/if}
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<!-- Socials (Req 7.5) -->
	<section aria-labelledby="socials-heading" class="section">
		<h2 id="socials-heading">Club socials</h2>

		{#if data.socialEvents.length === 0}
			<p class="empty-state">No socials coming up right now. Check back soon.</p>
		{:else}
			<ul class="card-list" role="list">
				{#each data.socialEvents as social (social.id)}
					<li class="card">
						<div class="card-main">
							<p class="card-title">{social.title}</p>
							<p class="card-sub">{formatDate(social.date)}</p>
						</div>
						<p class="card-body">{social.description}</p>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>

<style>
	/*
	 * Mobile-first single-column presentation (Req 9.1). All colours/fonts are
	 * sourced from the centralized theme CSS custom properties (Req 10.1/10.3) —
	 * no hex or font literals here. Spacing uses rem so it scales with the base
	 * font and never forces horizontal overflow (Req 9.3).
	 */
	.home-header {
		padding-block: 0.5rem 0.25rem;
	}

	.home-header h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.15;
		color: var(--color-accent-alt);
	}

	.tagline {
		margin: 0.25rem 0 0;
		color: var(--color-text);
		opacity: 0.8;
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

	/*
	 * Navigable swim card (open swim with a share link). It reuses `.card` for
	 * layout and adds anchor affordances: no underline, inherited colour, a clear
	 * focus ring, a subtle hover/active lift, and a comfortable minimum height so
	 * the whole card stays a >= 44px touch target. Colours come from theme tokens.
	 */
	.card-link {
		text-decoration: none;
		color: inherit;
		min-height: 44px;
		cursor: pointer;
		transition:
			box-shadow 0.15s ease,
			transform 0.15s ease;
	}

	.card-link:hover {
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.14);
	}

	.card-link:active {
		transform: translateY(1px);
	}

	.card-link:focus-visible {
		outline: 3px solid var(--color-accent-alt);
		outline-offset: 2px;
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

	/* The per-day list inside a week card. */
	.swim-lines {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
	}

	.swim-line {
		margin: 0;
		font-size: 0.9rem;
		color: var(--color-text);
		opacity: 0.85;
	}

	.card-body {
		margin: 0;
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	/* Sign-up status pills (Req 7.3/7.4) — colours from theme tokens only. */
	.status {
		margin: 0;
		align-self: flex-start;
		border-radius: 999px;
		padding: 0.25rem 0.75rem;
		font-size: 0.85rem;
		font-weight: 600;
		line-height: 1.3;
	}

	.status-open {
		background-color: var(--color-accent);
		color: var(--color-surface);
	}

	.status-pending {
		background-color: var(--color-background);
		color: var(--color-accent-alt);
		border: 1px solid var(--color-accent-alt);
		align-self: stretch;
	}

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}
</style>
