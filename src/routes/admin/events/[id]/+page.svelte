<!--
	Event management page (Task 13, Req 6.5). Shows the event details and each
	lane with its spots; occupied spots show the claimant's display identity,
	unoccupied spots are marked available. Links out to edit the lane config and
	to get/show the share link.

	Mobile-first (Req 9): lanes stack in a single column and spots render as a
	wrapping grid so there is no horizontal scrolling. Colours/fonts come from
	theme tokens only (Req 10.3) — no hex/font literals in this markup.
-->
<script lang="ts">
	import type { PageData } from './$types';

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

	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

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
	<title>Manage event — Admin</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>{formatDate(data.event.swimDate)}</h1>
		<p class="tagline">Swim at {formatTime(data.event.swimTime)}</p>
		<p class="card-meta">Sign-ups release: {formatDateTime(data.event.releaseTime)}</p>
	</header>

	<nav class="admin-actions" aria-label="Event actions">
		<a class="control" href={`/admin/events/${data.event.id}/lanes`}>Edit lanes</a>
		<a class="control control-secondary" href={`/admin/events/${data.event.id}/share`}>
			Share link
		</a>
		<a class="control control-ghost" href="/admin">Back to events</a>
	</nav>

	<section aria-labelledby="lanes-heading" class="section">
		<h2 id="lanes-heading">Lanes</h2>

		{#if data.lanes.length === 0}
			<p class="empty-state">No lanes configured yet. Use “Edit lanes” to add some.</p>
		{:else}
			<ul class="lane-list" role="list">
				{#each data.lanes as lane (lane.laneId)}
					<li class="lane-card">
						<div class="lane-head">
							<h3 class="lane-name">{lane.name}</h3>
							<span class="lane-count">{lane.spotCount} spots</span>
						</div>

						<ul class="spot-grid" role="list">
							{#each lane.spots as spot (spot.spotId)}
								<li
									class="spot"
									class:spot-occupied={spot.occupantDisplay}
									class:spot-available={!spot.occupantDisplay}
								>
									<span class="spot-pos">#{spot.position}</span>
									<span class="spot-occupant">
										{spot.occupantDisplay ?? 'Available'}
									</span>
								</li>
							{/each}
						</ul>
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

	.card-meta {
		margin: 0.25rem 0 0;
		font-size: 0.9rem;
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

	.control-ghost {
		background-color: var(--color-background);
		color: var(--color-accent-alt);
		border: 1px solid var(--color-accent-alt);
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

	.lane-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.lane-card {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.lane-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.lane-name {
		margin: 0;
		font-size: 1.1rem;
		color: var(--color-text);
	}

	.lane-count {
		color: var(--color-accent-alt);
		font-size: 0.9rem;
	}

	/* Wrapping grid so spots never force horizontal scroll (Req 9.3). */
	.spot-grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(8rem, 1fr));
		gap: 0.5rem;
	}

	.spot {
		display: flex;
		flex-direction: column;
		gap: 0.15rem;
		border-radius: 0.5rem;
		padding: 0.5rem;
		font-size: 0.9rem;
		min-width: 0;
	}

	.spot-pos {
		font-weight: 600;
		color: var(--color-accent-alt);
	}

	.spot-occupant {
		overflow-wrap: anywhere;
	}

	.spot-available {
		background-color: var(--color-background);
		color: var(--color-text);
		border: 1px dashed var(--color-accent-alt);
	}

	.spot-occupied {
		background-color: var(--color-accent);
		color: var(--color-surface);
	}

	.spot-occupied .spot-pos {
		color: var(--color-surface);
	}

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}
</style>
