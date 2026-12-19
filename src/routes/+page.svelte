<!--
	Public Home_Page (Task 10, Requirement 7), presented in the same design as
	the other pages: only the shared components (PageHeader, SectionTitle,
	EventCard, EmptyState, Button, Badge) and theme-token utility classes are
	used, so the whole page is re-skinned by swapping layout.css
	(Req 10.1–10.4) — there is no scoped <style> block and no hardcoded
	colour/font literal here.

	Content comes from HomePageService via +page.server.ts (a thin adapter):
	  - upcomingWeeks: the next 20 upcoming weeks, each an EventCard linking to
	    its sign-up page (/e/{shareToken}, which shows the whole week) when
	    sign-ups are open and a share link exists, with its release time (7.2),
	    its list of upcoming swims, and an open / not-yet-open badge (7.3/7.4);
	  - noUpcomingSwims + message: the "no scheduled swims" state (7.6), shown
	    to SIGNED-IN members only.

	Privacy (home-page LIST only): signed-out visitors ALWAYS see the same
	locked view — one blurred card with a compact "Log in to view" pill
	centred on it — whether or not any weeks exist, so an outsider cannot
	tell that nothing is scheduled. The blurred card is the real earliest week
	when one exists (the load sends at most one week, share tokens stripped —
	see homePageViewForSession), otherwise a generic placeholder with the same
	shape. The week / sign-up pages themselves (/e/{token}) stay public for
	anyone holding the link — only the home-page list is gated.

	The club socials section (Req 7.5) is removed for now.
-->
<script lang="ts">
	import type { PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import EventCard from '#lib/components/EventCard.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Button from '#lib/components/Button.svelte';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import IconPool from '@tabler/icons-svelte/icons/pool';
	import IconClock from '@tabler/icons-svelte/icons/clock';
	import IconCircleCheck from '@tabler/icons-svelte/icons/circle-check';
	import IconCalendarOff from '@tabler/icons-svelte/icons/calendar-off';
	import IconLock from '@tabler/icons-svelte/icons/lock';

	let { data }: { data: PageData } = $props();

	// --- Signed-out privacy gate (home-page LIST only) -----------------------
	// `data.session` comes from the root layout load (null when signed out).
	// The page load truncates the payload to a one-week teaser with share
	// tokens stripped (homePageViewForSession in +page.server.ts). Signed-out
	// visitors ALWAYS get the same locked view — a blurred card (the real
	// earliest week, or a same-shape placeholder when none exists) with a
	// compact log-in pill on it — so an outsider cannot tell whether any
	// weeks exist at all. Week pages (/e/{token}) stay public for link holders.
	const signedOut = $derived(!data.session);

	// --- Badge pill overrides (same as the admin pages: the lyra badge base
	// --- is small and square, these turn it into a roomier pill) ------------
	const metaBadgeClass = 'rounded-full h-auto px-2.5 py-1 gap-1.5 text-muted';
	const statusBadgeClass = 'rounded-full h-auto px-3 py-1 font-semibold gap-1.5 tabular-nums';
	const openBadgeClass =
		'bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-surface))] text-success';
	const upcomingBadgeClass = 'bg-brand-soft text-brand';

	// --- Human-friendly formatting (dependency-free) ------------------------

	/** A Date -> "Mon 5 Jan" (UTC). */
	function formatDay(d: Date): string {
		return d.toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	}

	/** "YYYY-MM-DD" -> "Mon 5 Jan" (UTC). */
	function formatWeekDay(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return formatDay(d);
	}

	/** "YYYY-MM-DD" -> "5 Jan" (UTC). */
	function formatDayShort(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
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

	/** A short label for a range of swim days (single date when first === last). */
	function weekRange(first: string, last: string): string {
		if (!last || first === last) return formatWeekDay(first);
		return `${formatWeekDay(first)} – ${formatWeekDay(last)}`;
	}

	/**
	 * The calendar week (Monday..Sunday, UTC) the week covers, anchored on the
	 * earliest swim day — the whole week, not just the days with swims, same as
	 * the sign-up page's label.
	 */
	function weekLabel(week: (typeof data.upcomingWeeks)[number]): string {
		const anchor = new Date(`${week.firstSwimDate}T00:00:00Z`);
		if (isNaN(anchor.getTime())) return weekRange(week.firstSwimDate, week.lastSwimDate);
		const day = new Date(
			Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate())
		);
		day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7)); // back to Monday
		const monday = day;
		const sunday = new Date(monday);
		sunday.setUTCDate(sunday.getUTCDate() + 6);
		const sameYear = monday.getUTCFullYear() === sunday.getUTCFullYear();
		return sameYear
			? `${formatDay(monday)} – ${formatDay(sunday)} ${sunday.getUTCFullYear()}`
			: `${formatDay(monday)} ${monday.getUTCFullYear()} – ${formatDay(sunday)} ${sunday.getUTCFullYear()}`;
	}

	/** "3 swims · 30 Nov – 3 Dec" (swim range only spans the actual swim days). */
	function swimSummary(week: (typeof data.upcomingWeeks)[number]): string {
		const count = `${week.swims.length} ${week.swims.length === 1 ? 'swim' : 'swims'}`;
		if (!week.lastSwimDate || week.firstSwimDate === week.lastSwimDate) {
			return `${count} · ${formatDayShort(week.firstSwimDate)}`;
		}
		return `${count} · ${formatDayShort(week.firstSwimDate)} – ${formatDayShort(week.lastSwimDate)}`;
	}

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for the card's date block. */
	function dateBlock(ymd: string): { month: string; day: string } {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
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

<!-- Same page column as the sign-up page (/e/[token] .page): 64rem wide,
     68rem from 48rem screens up, 0.5rem/1rem/3rem padding, 1.5rem gaps. -->
<main class="mx-auto flex w-full max-w-[64rem] flex-col gap-6 px-4 pt-2 pb-12 md:max-w-[68rem]">
	<PageHeader title="UCL Swimming" subtitle="Lane sign-ups for the upcoming weeks." />

	<!-- Upcoming sign-up weeks (Req 7.1–7.4, 7.6) -->
	<section aria-labelledby="signups-heading" class="flex flex-col gap-3.5">
		<SectionTitle id="signups-heading">Upcoming sign-ups</SectionTitle>

		<!-- Swim-day + status badges for a week card, shared by the signed-in
		     list and the signed-out blurred teaser. -->
		{#snippet weekBadges(week: (typeof data.upcomingWeeks)[number])}
			{#each sortedSwims(week.swims) as swim (swim.swimId)}
				<Badge variant="outline" class={metaBadgeClass}>
					<IconPool aria-hidden="true" />{formatWeekDay(swim.swimDate)} · {formatTime(
						swim.swimTime
					)}
				</Badge>
			{/each}
			{#if week.signupStatus === 'open'}
				<Badge class="{statusBadgeClass} {openBadgeClass}">
					<IconCircleCheck aria-hidden="true" />Sign-ups open now
				</Badge>
			{:else}
				<Badge class="{statusBadgeClass} {upcomingBadgeClass}">
					<IconClock aria-hidden="true" />Opens {formatDateTime(week.releaseTime)}
				</Badge>
			{/if}
		{/snippet}

		{#if signedOut}
			<!--
				Locked outside view — identical whether or not any weeks exist, so
				a visitor cannot tell that nothing is scheduled: one blurred card
				plus the same compact log-in pill. The blurred card is the real
				earliest week when one exists, otherwise a generic placeholder
				with the same shape. No links and no tokens (the load strips them
				as well); the whole blurred area is non-interactive and hidden
				from assistive tech.
			-->
			<div class="relative">
				<div class="pointer-events-none select-none blur-md" aria-hidden="true">
					{#if sortedWeeks.length > 0}
						<ul class="m-0 flex list-none flex-col gap-3 p-0" role="list">
							{#each sortedWeeks as week (week.weekId)}
								<li>
									<EventCard
										title={weekLabel(week)}
										description={swimSummary(week)}
										date={dateBlock(week.firstSwimDate)}
									>
										{#snippet badges()}
											{@render weekBadges(week)}
										{/snippet}
									</EventCard>
								</li>
							{/each}
						</ul>
					{:else}
						<!-- Placeholder with the same shape as a real week card. -->
						<EventCard
							title="Weekly lane sign-ups"
							description="Dates and times for the upcoming weeks"
							date={null}
						>
							{#snippet badges()}
								<Badge variant="outline" class={metaBadgeClass}>
									<IconPool aria-hidden="true" />Mon · 18:00
								</Badge>
								<Badge variant="outline" class={metaBadgeClass}>
									<IconPool aria-hidden="true" />Thu · 18:00
								</Badge>
								<Badge class="{statusBadgeClass} {upcomingBadgeClass}">
									<IconClock aria-hidden="true" />Opens soon
								</Badge>
							{/snippet}
						</EventCard>
					{/if}
				</div>

				<!-- Compact log-in pill centred on the card itself. -->
				<div class="absolute inset-0 z-10 flex items-center justify-center p-3">
					<Button href="/auth/login?returnTo=%2F" class="gap-2 rounded-full shadow-lg">
						<IconLock class="size-4" aria-hidden="true" />
						Log in to view
					</Button>
				</div>
			</div>
		{:else if data.noUpcomingSwims}
			<!-- Signed-in members only: outsiders never see this state. -->
			<EmptyState
				title="No upcoming swims"
				message={data.noUpcomingSwimsMessage ?? 'Check back soon.'}
			>
				{#snippet icon()}
					<IconCalendarOff aria-hidden="true" />
				{/snippet}
			</EmptyState>
		{:else}
			<ul class="m-0 flex list-none flex-col gap-3 p-0" role="list">
				{#each sortedWeeks as week (week.weekId)}
					<li>
						<!--
							An open week with a share link is navigable: the whole card is a
							real anchor to its sign-up page (/e/{token}), which shows the whole
							week. Not-yet-open weeks, and open weeks with no share link, stay as
							static cards so a tap never leads somewhere broken.
						-->
						<EventCard
							title={weekLabel(week)}
							description={swimSummary(week)}
							href={week.signupStatus === 'open' && week.shareToken
								? `/e/${week.shareToken}`
								: undefined}
							date={dateBlock(week.firstSwimDate)}
						>
							{#snippet badges()}
								{@render weekBadges(week)}
							{/snippet}
						</EventCard>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>
