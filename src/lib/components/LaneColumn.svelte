<!--
	LaneColumn — one lane as a drop zone in the admin week view. Header shows
	the lane name and taken/total count; the body is a list of AttendeeRow
	(draggable) plus available-spot placeholders; the footer has the add-person
	form. Dropping a dragged attendee onto this column fires `onDrop` with the
	claimId so the parent can submit the moveClaim action. Theme tokens only.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import AttendeeRow from './AttendeeRow.svelte';
	import Button from './Button.svelte';

	let {
		lane,
		swimId,
		availableCount,
		occupants,
		retainedName = '',
		displayNameError,
		onDragStart,
		onDropClaim
	}: {
		lane: { laneId: string; name: string; spotCount: number };
		swimId: string;
		availableCount: number;
		occupants: { claimId: string; display: string; adminAdded: boolean }[];
		retainedName?: string;
		displayNameError?: string;
		onDragStart: (e: DragEvent, claimId: string) => void;
		onDropClaim: (claimId: string, targetLaneId: string) => void;
	} = $props();

	let dragOver = $state(false);

	function handleDragOver(e: DragEvent) {
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		dragOver = true;
	}

	function handleDragLeave() {
		dragOver = false;
	}

	function handleDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		const claimId = e.dataTransfer?.getData('text/plain');
		if (claimId) onDropClaim(claimId, lane.laneId);
	}
</script>

<div
	class="lane-column"
	class:drag-over={dragOver}
	role="region"
	aria-label="{lane.name} lane — drop zone for moving attendees here"
	ondragover={handleDragOver}
	ondragleave={handleDragLeave}
	ondrop={handleDrop}
>
	<header class="lane-col-head">
		<h3 class="lane-col-name">{lane.name}</h3>
		<span class="lane-col-count">
			{occupants.length}/{lane.spotCount}
		</span>
	</header>

	{#if occupants.length > 0}
		<ul class="attendee-list" role="list" aria-label="Signed up for {lane.name}">
			{#each occupants as occ (occ.claimId)}
				<AttendeeRow occupant={occ} {swimId} laneName={lane.name} {onDragStart} />
			{/each}
		</ul>
	{:else}
		<p class="lane-empty">Drop someone here, or add below.</p>
	{/if}

	{#if availableCount > 0}
		<p class="lane-available">{availableCount} spot{availableCount === 1 ? '' : 's'} available</p>
	{:else}
		<p class="lane-full-label">Lane full</p>
	{/if}

	<form method="POST" action="?/addManualClaim" use:enhance class="add-form">
		<input type="hidden" name="swimId" value={swimId} />
		<input type="hidden" name="laneId" value={lane.laneId} />
		<div class="add-row">
			<input
				type="text"
				name="displayName"
				maxlength="80"
				placeholder="Add a person…"
				value={retainedName}
				aria-invalid={displayNameError ? 'true' : undefined}
				aria-label="Display name to add to {lane.name}"
			/>
			<Button type="submit">Add</Button>
		</div>
		{#if displayNameError}
			<p class="field-error" role="alert">{displayNameError}</p>
		{/if}
	</form>
</div>

<style>
	.lane-column {
		display: flex;
		flex-direction: column;
		gap: 0.625rem;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		padding: 1rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
		transition: border-color 0.15s ease, box-shadow 0.15s ease;
		min-height: 8rem;
	}

	.lane-column.drag-over {
		border-color: var(--color-mistral-primary);
		border-style: dashed;
		box-shadow: 0 0 0 3px rgb(250 82 15 / 0.12);
	}

	.lane-col-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.lane-col-name {
		margin: 0;
		font-size: 1rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.lane-col-count {
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-nav-text);
		background-color: var(--color-header-border);
		padding: 0.15rem 0.5rem;
		border-radius: 999px;
		font-variant-numeric: tabular-nums;
	}

	.attendee-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.375rem;
	}

	/* On wide enough screens, split the attendee list into two columns so a
	 * lane with many sign-ups does not stretch the page vertically. */
	@media (min-width: 42rem) {
		.attendee-list {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.lane-empty {
		margin: 0;
		padding: 0.75rem;
		border: 1px dashed var(--color-header-border);
		border-radius: 0.5rem;
		font-size: 0.8125rem;
		color: var(--color-nav-text);
		text-align: center;
	}

	.lane-available {
		margin: 0;
		font-size: 0.75rem;
		color: var(--color-nav-text);
	}

	.lane-full-label {
		margin: 0;
		font-size: 0.75rem;
		font-weight: 600;
		color: var(--color-danger);
	}

	.add-form {
		margin-top: auto;
		padding-top: 0.625rem;
		border-top: 1px solid var(--color-header-border);
	}

	.add-row {
		display: flex;
		gap: 0.5rem;
	}

	.add-row input {
		flex: 1 1 auto;
		min-width: 0;
		min-height: 40px;
		border: 1px solid var(--color-header-border);
		border-radius: 0;
		padding-inline: 0.625rem;
		background-color: var(--color-surface);
		color: var(--color-text);
		font-family: inherit;
		font-size: 0.875rem;
	}

	.add-row input:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 1px;
	}

	.field-error {
		margin: 0.35rem 0 0;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-danger);
	}
</style>
