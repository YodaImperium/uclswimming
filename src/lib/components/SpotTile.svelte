<!--
	SpotTile — one spot in the admin week-management view. Occupied spots show
	the claimant (avatar + name) with remove / move controls; available spots
	show a dashed "Available" tile. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from './Avatar.svelte';

	let {
		spot,
		swimId,
		laneName,
		otherLanes
	}: {
		spot: {
			spotId: string;
			position: number;
			occupantDisplay: string | null;
			claimId: string | null;
			adminAdded: boolean;
		};
		swimId: string;
		laneName: string;
		otherLanes: { laneId: string; name: string }[];
	} = $props();

	const occupied = $derived(spot.occupantDisplay !== null);
</script>

<li class="spot" class:occupied class:available={!occupied}>
	<span class="spot-pos">#{spot.position}</span>

	{#if occupied}
		<span class="spot-occupant">
			<Avatar name={spot.occupantDisplay ?? ''} size={24} />
			<span class="spot-name">{spot.occupantDisplay}</span>
		</span>
		{#if spot.adminAdded}
			<span class="spot-badge">admin</span>
		{/if}

		{#if spot.claimId}
			<div class="spot-controls">
				<form method="POST" action="?/removeClaim" use:enhance>
					<input type="hidden" name="swimId" value={swimId} />
					<input type="hidden" name="claimId" value={spot.claimId} />
					<button
						type="submit"
						class="spot-btn spot-btn-danger"
						aria-label="Remove {spot.occupantDisplay} from {laneName}"
					>
						Remove
					</button>
				</form>

				{#if otherLanes.length > 0}
					<form method="POST" action="?/moveClaim" use:enhance class="move-form">
						<input type="hidden" name="swimId" value={swimId} />
						<input type="hidden" name="claimId" value={spot.claimId} />
						<label class="visually-hidden" for="move-{spot.claimId}">
							Move {spot.occupantDisplay} to lane
						</label>
						<select id="move-{spot.claimId}" name="targetLaneId" class="move-select">
							{#each otherLanes as target (target.laneId)}
								<option value={target.laneId}>{target.name}</option>
							{/each}
						</select>
						<button type="submit" class="spot-btn spot-btn-secondary">Move</button>
					</form>
				{/if}
			</div>
		{/if}
	{:else}
		<span class="spot-available-label">Available</span>
	{/if}
</li>

<style>
	.spot {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		border-radius: 0.5rem;
		padding: 0.625rem 0.75rem;
		font-size: 0.875rem;
		min-width: 0;
	}

	.spot-pos {
		font-size: 0.75rem;
		font-weight: 700;
		color: var(--color-nav-text);
		font-variant-numeric: tabular-nums;
	}

	.occupied {
		background-color: var(--color-mistral-cream);
		border: 1px solid var(--color-header-border);
	}

	.occupied .spot-pos {
		color: var(--color-mistral-primary);
	}

	.available {
		background-color: transparent;
		border: 1px dashed var(--color-header-border);
		color: var(--color-nav-text);
	}

	.spot-occupant {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}

	.spot-name {
		font-weight: 600;
		color: var(--color-ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.spot-available-label {
		font-style: italic;
		font-size: 0.8125rem;
	}

	.spot-badge {
		align-self: flex-start;
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--color-nav-text);
		background-color: var(--color-header-border);
		padding: 0.1rem 0.375rem;
		border-radius: 0.25rem;
	}

	.spot-controls {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		margin-top: 0.25rem;
	}

	.spot-controls form {
		margin: 0;
	}

	.move-form {
		display: flex;
		gap: 0.375rem;
	}

	.move-select {
		flex: 1 1 auto;
		min-width: 0;
		min-height: 36px;
		border: 1px solid var(--color-header-border);
		border-radius: 0;
		padding-inline: 0.5rem;
		background-color: var(--color-surface);
		color: var(--color-text);
		font-family: inherit;
		font-size: 0.8125rem;
	}

	.spot-btn {
		min-height: 36px;
		padding-inline: 0.75rem;
		border: none;
		border-radius: 0;
		font-family: inherit;
		font-size: 0.8125rem;
		font-weight: 500;
		cursor: pointer;
		transition: opacity 0.15s ease;
	}

	.spot-btn:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 1px;
	}

	.spot-btn-danger {
		background-color: var(--color-danger);
		color: var(--color-surface);
	}

	.spot-btn-secondary {
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
		flex-shrink: 0;
	}

	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>
