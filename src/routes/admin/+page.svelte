<!--
	Admin index (Task 13). Lists signup events with links to each event's
	management page, plus links to create a new event and manage socials.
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

	/** "HH:MM:SS" -> "HH:MM". */
	function formatTime(hms: string): string {
		return hms.slice(0, 5);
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
</script>

<svelte:head>
	<title>Admin — Lane Signups</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>Admin</h1>
		<p class="tagline">Manage sign-up events and club socials.</p>
	</header>

	<nav class="admin-actions" aria-label="Admin shortcuts">
		<a class="control" href="/admin/events/new">New event</a>
		<a class="control control-secondary" href="/admin/socials">Manage socials</a>
	</nav>

	<section aria-labelledby="events-heading" class="section">
		<h2 id="events-heading">Sign-up events</h2>

		{#if data.events.length === 0}
			<p class="empty-state">No sign-up events yet. Create one to get started.</p>
		{:else}
			<ul class="card-list" role="list">
				{#each data.events as event (event.id)}
					<li class="card">
						<div class="card-main">
							<p class="card-title">{formatDate(event.swimDate)}</p>
							<p class="card-sub">Swim at {formatTime(event.swimTime)}</p>
						</div>
						<p class="card-meta">Sign-ups release: {formatDateTime(event.releaseTime)}</p>
						<a class="control card-link" href={`/admin/events/${event.id}`}>Manage</a>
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
