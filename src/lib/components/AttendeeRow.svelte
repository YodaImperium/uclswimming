<!--
	AttendeeRow — one signed-up person in the admin lane list. A draggable row:
	avatar + name on the left, action buttons (remove) on the right. Dragging
	the row onto another lane column triggers a move. Theme tokens only.
-->
<script lang="ts">
	import Avatar from './Avatar.svelte';
	import ConfirmSubmit from './ConfirmSubmit.svelte';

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
		<ConfirmSubmit
			id="remove-claim-{occupant.claimId}"
			action="?/removeClaim"
			hidden={{ swimId, claimId: occupant.claimId }}
			title="Remove {occupant.display}?"
			description="This frees their spot in {laneName}. This cannot be undone."
			confirmLabel="Remove"
			triggerClass="min-h-9 px-2.5 text-xs"
		>
			Remove
		</ConfirmSubmit>
	</div>
</li>

<style>
	.attendee-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 0.5rem;
		padding: 0.5rem 0.625rem;
		background-color: var(--color-brand-soft);
		border: 1px solid var(--color-border);
		border-radius: 0.5rem;
		cursor: grab;
		transition: box-shadow 0.15s ease, border-color 0.15s ease;
		min-height: 44px;
	}

	.attendee-row:active {
		cursor: grabbing;
	}

	.attendee-row:hover {
		border-color: var(--color-brand);
		box-shadow: var(--shadow-card);
	}

	.attendee-left {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;
		flex: 1 1 10rem;
	}

	/* The full name always stays readable: it wraps instead of truncating,
	 * even in narrow lane columns. */
	.attendee-name {
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-ink);
		overflow-wrap: anywhere;
	}

	.attendee-badge {
		font-size: 0.625rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.05em;
		color: var(--color-on-brand);
		background-color: var(--color-brand);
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
		color: var(--color-muted);
		font-size: 0.875rem;
		line-height: 1;
		user-select: none;
	}

</style>
