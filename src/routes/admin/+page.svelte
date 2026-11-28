<!--
	Admin index (Task 5) — a small dashboard over the sign-up weeks:
	stat tiles (weeks / swims / next release), quick actions, and a
	status filter (All / Open now / Upcoming, the same shadcn ToggleGroup
	pill pattern as the sign-up page's lane filter). Weeks render as
	EventCards (shadcn Item rows with date block + badges).

	Mobile-first single column (Req 9); colours/fonts from theme tokens only
	(Req 10.3) — shadcn primitives pick up the brand palette because
	--color-primary aliases --color-brand in layout.css.
-->
<script lang="ts">
	import type { PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import EventCard from '#lib/components/EventCard.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import { Separator } from '#lib/components/ui/separator/index.js';
	import ToggleGroup from '#lib/components/ui/toggle-group/toggle-group.svelte';
	import ToggleGroupItem from '#lib/components/ui/toggle-group/toggle-group-item.svelte';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconUsers from '@tabler/icons-svelte/icons/users';
	import IconCalendarWeek from '@tabler/icons-svelte/icons/calendar-week';
	import IconCalendarOff from '@tabler/icons-svelte/icons/calendar-off';
	import IconPool from '@tabler/icons-svelte/icons/pool';
	import IconClock from '@tabler/icons-svelte/icons/clock';
	import IconCircleCheck from '@tabler/icons-svelte/icons/circle-check';

	let { data }: { data: PageData } = $props();

	type WeekFilter = 'all' | 'open' | 'upcoming';

	// Ticking clock for the open/upcoming status. Starts null so the SSR
	// markup and the first client render are identical (no hydration
	// mismatch); the effect below sets it once mounted.
	let now = $state<number | null>(null);

	$effect(() => {
		now = Date.now();
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	const totalSwims = $derived(data.weeks.reduce((sum, w) => sum + w.swimCount, 0));

	function isOpen(releaseTime: Date): boolean {
		return now !== null && releaseTime.getTime() <= now;
	}

	const openCount = $derived(data.weeks.filter((w) => isOpen(w.releaseTime)).length);
	const upcomingCount = $derived(data.weeks.length - openCount);

	/** The earliest week whose release time is still in the future (client-only). */
	const nextUpcoming = $derived.by(() => {
		if (now === null) return null;
		const t = now;
		return data.weeks.find((w) => w.releaseTime.getTime() > t) ?? null;
	});

	// --- Status filter (same pill pattern as the sign-up page's lane filter) --

	let weekFilter = $state<WeekFilter>('all');

	const visibleWeeks = $derived(
		weekFilter === 'all'
			? data.weeks
			: data.weeks.filter((w) => (weekFilter === 'open' ? isOpen(w.releaseTime) : !isOpen(w.releaseTime)))
	);

	/** Pill styling for one filter option: brand-filled when selected
	 *  (bits-ui sets data-state="on"), soft brand tint on hover, 44px target. */
	const filterItemClass =
		'rounded-full min-h-11 px-4 text-sm hover:bg-brand-soft data-[state=on]:bg-brand data-[state=on]:hover:bg-brand-hover data-[state=on]:text-on-brand data-[state=on]:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand aria-pressed:border-brand';

	// Badge pill overrides (the lyra badge base is small and square): roomier
	// pills, like on the sign-up page. `default` variant is brand-filled.
	const metaBadgeClass = 'rounded-full h-auto px-2.5 py-1 gap-1.5 text-muted';
	const statusBadgeClass = 'rounded-full h-auto px-3 py-1 font-semibold gap-1.5 tabular-nums';
	const openBadgeClass =
		'bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-surface))] text-success';
	const upcomingBadgeClass = 'bg-brand-soft text-brand';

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

	/** Compact "5 Jan, 18:00" (UTC) for badges and stat tiles. */
	function formatShort(d: Date): string {
		if (isNaN(d.getTime())) return '';
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit',
			timeZone: 'UTC'
		});
	}

	function weekRange(first: string | null, last: string | null): string {
		if (!first) return 'No swims yet';
		if (!last || first === last) return formatDate(first);
		return `${formatDate(first)} – ${formatDate(last)}`;
	}

	/** "Mon 5 Jan" style (UTC). */
	function formatWeekDay(d: Date): string {
		return d.toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	}

	/** "5 Jan" (UTC) for compact swim ranges. */
	function formatDayShort(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });
	}

	/**
	 * The calendar week (Monday..Sunday, UTC) the week covers, anchored on the
	 * earliest swim day (release time when there are no swims yet) — the whole
	 * week, not just the days with swims, same as the sign-up page's label.
	 */
	function weekLabel(week: (typeof data.weeks)[number]): string {
		const anchor = week.firstSwimDate
			? new Date(`${week.firstSwimDate}T00:00:00Z`)
			: new Date(week.releaseTime);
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
			? `${formatWeekDay(monday)} – ${formatWeekDay(sunday)} ${sunday.getUTCFullYear()}`
			: `${formatWeekDay(monday)} ${monday.getUTCFullYear()} – ${formatWeekDay(sunday)} ${sunday.getUTCFullYear()}`;
	}

	/** "3 swims · 30 Nov – 3 Dec" (swim range only when swims exist). */
	function swimSummary(week: (typeof data.weeks)[number]): string {
		const count = `${week.swimCount} ${week.swimCount === 1 ? 'swim' : 'swims'}`;
		if (!week.firstSwimDate) return count;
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
</script>

<svelte:head>
	<title>Admin — Lane Signups</title>
</svelte:head>

<main class="mx-auto flex w-full max-w-[44rem] flex-col gap-6 px-4 pt-6 pb-12">
	<PageHeader title="Admin" subtitle="Manage sign-up weeks and club socials." />

	<!-- Stat tiles: how many weeks/swims, and when the next one opens. -->
	<div class="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Overview">
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconCalendarWeek />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				<span class="text-2xl leading-none font-bold text-ink tabular-nums"
					>{data.weeks.length}</span
				>
				<span class="text-xs font-medium text-muted">sign-up weeks</span>
			</span>
		</Card>
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconPool />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				<span class="text-2xl leading-none font-bold text-ink tabular-nums">{totalSwims}</span>
				<span class="text-xs font-medium text-muted">swims scheduled</span>
			</span>
		</Card>
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconClock />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				{#if nextUpcoming}
					<span class="truncate text-base leading-tight font-bold text-ink tabular-nums"
						>{formatShort(nextUpcoming.releaseTime)}</span
					>
				{:else if now !== null && data.weeks.length > 0}
					<span class="flex items-center gap-1 text-base leading-tight font-bold text-success">
						<IconCircleCheck class="size-4" aria-hidden="true" />All open
					</span>
				{:else}
					<span class="text-base leading-tight font-bold text-ink">—</span>
				{/if}
				<span class="text-xs font-medium text-muted">next release</span>
			</span>
		</Card>
	</div>

	<!-- Admin shortcuts. -->
	<div class="flex flex-wrap gap-2.5">
		<Button href="/admin/events/new"><IconPlus aria-hidden="true" /> New week</Button>
		<Button variant="outline" href="/admin/socials" disabled>
			<IconUsers aria-hidden="true" /> Manage socials
		</Button>
	</div>

	<Separator />

	<section aria-labelledby="weeks-heading" class="flex flex-col gap-3.5">
		<SectionTitle id="weeks-heading">Sign-up weeks</SectionTitle>

		<!-- Status filter; hidden when there is nothing to filter. -->
		{#if data.weeks.length > 0}
			<ToggleGroup
				type="single"
				variant="outline"
				spacing={2}
				value={weekFilter}
				onValueChange={(v) => {
					// bits-ui single-select emits "" when the active pill is clicked
					// again; treat that as "back to all", never as no selection.
					weekFilter = (v === '' ? 'all' : v) as WeekFilter;
				}}
				class="flex-wrap"
				aria-label="Filter weeks by sign-up status"
			>
				<ToggleGroupItem value="all" class={filterItemClass}>
					All ({data.weeks.length})
				</ToggleGroupItem>
				<ToggleGroupItem value="open" class={filterItemClass}>
					Open now ({openCount})
				</ToggleGroupItem>
				<ToggleGroupItem value="upcoming" class={filterItemClass}>
					Upcoming ({upcomingCount})
				</ToggleGroupItem>
			</ToggleGroup>
		{/if}

		{#if data.weeks.length === 0}
			<EmptyState
				title="No sign-up weeks yet"
				message="Create one to get started — you'll add the week's swims and lanes next."
			>
				{#snippet icon()}
					<IconCalendarOff aria-hidden="true" />
				{/snippet}
				{#snippet action()}
					<Button href="/admin/events/new"><IconPlus aria-hidden="true" /> New week</Button>
				{/snippet}
			</EmptyState>
		{:else if visibleWeeks.length === 0}
			<EmptyState message="No weeks in this state right now." />
		{:else}
			<ul class="m-0 flex list-none flex-col gap-3 p-0" role="list">
				{#each visibleWeeks as week (week.id)}
					<li>
						<EventCard
							title={weekLabel(week)}
							description={swimSummary(week)}
							href="/admin/events/{week.id}"
							date={week.firstSwimDate ? dateBlock(week.firstSwimDate) : null}
						>
							{#snippet badges()}
								<Badge
									variant="outline"
									class={metaBadgeClass}
									aria-label="Sign-ups release {formatDateTime(week.releaseTime)}"
								>
									<IconClock aria-hidden="true" />{formatDateTime(week.releaseTime)}
								</Badge>
								{#if isOpen(week.releaseTime)}
									<Badge class="{statusBadgeClass} {openBadgeClass}">
										<IconCircleCheck aria-hidden="true" />Sign-ups open now
									</Badge>
								{:else}
									<Badge class="{statusBadgeClass} {upcomingBadgeClass}">
										<IconClock aria-hidden="true" />Upcoming
									</Badge>
								{/if}
							{/snippet}
						</EventCard>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>
