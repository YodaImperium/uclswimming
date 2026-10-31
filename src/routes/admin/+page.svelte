<!--
	Admin index (Task 5). Lists sign-up WEEKS with links to each week's
	management page, plus links to create a new week and manage socials.
	Mobile-first single column (Req 9); colours/fonts from theme tokens only
	(Req 10.3) — no hex or font literals in this markup.
-->
<script lang="ts">
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	/** "YYYY-MM-DD" -> e.g. "Mon 3 Nov 2025" (UTC). */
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

	/** A Date (release time) -> readable local date + time. */
	function formatDateTime(d: Date): string {
		if (isNaN(d.getTime())) return '';
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
	}

	/** A short label for the week's date range (or a note when it has no swims). */
	function weekRange(first: string | null, last: string | null): string {
		if (!first) return 'No swims yet';
		if (!last || first === last) return formatDate(first);
		return `${formatDate(first)} – ${formatDate(last)}`;
	}
</script>

<svelte:head>
	<title>Admin — Lane Signups</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>Admin</h1>
		<p class="tagline">Manage sign-up weeks and club socials.</p>
	</header>

	<nav class="admin-actions" aria-label="Admin shortcuts">
		<a class="control" href="/admin/events/new">New week</a>
		<a class="control control-secondary" href="/admin/socials">Manage socials</a>
	</nav>

	<section aria-labelledby="weeks-heading" class="section">
		<h2 id="weeks-heading">Sign-up weeks</h2>

		{#if data.weeks.length === 0}
			<p class="empty-state">No sign-up weeks yet. Create one to get started.</p>
		{:else}
			<ul class="card-list" role="list">
				{#each data.weeks as week (week.id)}
					<li class="card">
						<div class="card-main">
							<p class="card-title">{weekRange(week.firstSwimDate, week.lastSwimDate)}</p>
							<p class="card-sub">
								{week.swimCount}
								{week.swimCount === 1 ? 'swim' : 'swims'}
							</p>
						</div>
						<p class="card-meta">Sign-ups release: {formatDateTime(week.releaseTime)}</p>
						<a class="control card-link" href={`/admin/events/${week.id}`}>Manage</a>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</main>

<style>
	.admin-header {
		padding-block: 0.5rem 0.25rem;
	}

	.admin-header h1 {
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

	.admin-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.control-secondary {
		background-color: var(--color-accent-alt);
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

	.card-meta {
		margin: 0;
		font-size: 0.9rem;
		color: var(--color-text);
		opacity: 0.8;
	}

	.card-link {
		align-self: flex-start;
	}

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}
</style>
