<!--
	AttendeeRow — one signed-up person in the admin lane list. A draggable row:
	avatar + name on the left, action buttons (remove) on the right. Dragging
	the row onto another lane column triggers a move. Theme tokens only.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from './Avatar.svelte';

	let {
		occupant,
		swimId,
		laneName,
		onDragStart
	}: {
		occupant: {
			claimId: string;
			display: string;
			adminAdded: boolean;
		};
		swimId: string;
		laneName: string;
		onDragStart: (e: DragEvent, claimId: string) => void;
	} = $props();
</script>

<li
	class="attendee-row"
	draggable="true"
	ondragstart={(e) => onDragStart(e, occupant.claimId)}
	aria-label="{occupant.display} in {laneName} — drag to move to another lane"
>
	<div class="attendee-left">
		<Avatar name={occupant.display} size={28} />
		<span class="attendee-name">{occupant.display}</span>
		{#if occupant.adminAdded}
			<span class="attendee-badge">admin</span>
		{/if}
	</div>

	<div class="attendee-actions">
		<span class="drag-hint" aria-hidden="true">⠿</span>
		<form method="POST" action="?/removeClaim" use:enhance class="remove-form">
			<input type="hidden" name="swimId" value={swimId} />
			<input type="hidden" name="claimId" value={occupant.claimId} />
			<button
				type="submit"
				class="row-btn row-btn-danger"
				aria-label="Remove {occupant.display} from {laneName}"
			>
				Remove
			</button>
		</form>
	</div>
</li>

<style>
	.attendee-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		padding: 0.5rem 0.625rem;
		background-color: var(--color-mistral-cream);
		border: 1px solid var(--color-header-border);
		border-radius: 0.5rem;
		cursor: grab;
		transition: box-shadow 0.15s ease, border-color 0.15s ease;
		min-height: 44px;
	}

	.attendee-row:active {
		cursor: grabbing;
	}

	.attendee-row:hover {
		border-color: var(--color-mistral-primary);
		box-shadow: 0 1px 4px rgb(0 0 0 / 0.08);
	}

	.attendee-left {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
	}

	.attendee-name {
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-ink);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.attendee-badge {
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--color-nav-text);
		background-color: var(--color-header-border);
		padding: 0.1rem 0.375rem;
		border-radius: 0.25rem;
		flex-shrink: 0;
	}

	.attendee-actions {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		flex-shrink: 0;
	}

	.drag-hint {
		color: var(--color-nav-text);
		font-size: 0.875rem;
		line-height: 1;
		user-select: none;
	}

	.remove-form {
		margin: 0;
	}

	.row-btn {
		min-height: 36px;
		padding-inline: 0.625rem;
		border: none;
		border-radius: 0;
		font-family: inherit;
		font-size: 0.75rem;
		font-weight: 600;
		cursor: pointer;
		transition: opacity 0.15s ease;
	}

	.row-btn:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 1px;
	}

	.row-btn-danger {
		background-color: transparent;
		color: var(--color-danger);
		border: 1px solid var(--color-danger);
	}

	.row-btn-danger:hover {
		background-color: var(--color-danger);
		color: var(--color-surface);
	}
</style>
