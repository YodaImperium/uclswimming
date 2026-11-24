<!--
	Admin index (Task 5). Lists sign-up weeks as EventCards, plus actions to
	create a new week and manage socials. Mobile-first single column (Req 9);
	colours/fonts from theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import EventCard from '#lib/components/EventCard.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';

	let { data }: { data: PageData } = $props();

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

	function weekRange(first: string | null, last: string | null): string {
		if (!first) return 'No swims yet';
		if (!last || first === last) return formatDate(first);
		return `${formatDate(first)} – ${formatDate(last)}`;
	}
</script>

<svelte:head>
	<title>Admin — Lane Signups</title>
</svelte:head>

<main class="page">
	<PageHeader title="Admin" subtitle="Manage sign-up weeks and club socials." />

	<AdminActions label="Admin shortcuts">
		<Button href="/admin/events/new">New week</Button>
		<Button variant="ghost" href="/admin/socials">Manage socials</Button>
	</AdminActions>

	<section aria-labelledby="weeks-heading" class="section">
		<SectionTitle id="weeks-heading">Sign-up weeks</SectionTitle>

		{#if data.weeks.length === 0}
			<EmptyState message="No sign-up weeks yet. Create one to get started." />
		{:else}
			<ul class="card-list" role="list">
				{#each data.weeks as week (week.id)}
					<li>
						<EventCard
							title={weekRange(week.firstSwimDate, week.lastSwimDate)}
							subtitle="{week.swimCount} {week.swimCount === 1 ? 'swim' : 'swims'}"
							meta="Sign-ups release: {formatDateTime(week.releaseTime)}"
							href="/admin/events/{week.id}"
						/>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>

<style>
	.page {
		width: 100%;
		max-width: 40rem;
		margin-inline: auto;
		padding: 1.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.card-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}
</style>
