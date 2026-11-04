<!--
	LaneCard — one lane on the claim page: name, availability pill, the list of
	members who already signed up (avatars + names), and a full-width claim
	button. Mobile-first, theme tokens only (Req 10.3). Reusable across the
	claim page.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import Avatar from './Avatar.svelte';

	let {
		lane,
		swimId = null as string | null,
		disabled = false,
		errorMessage = null as string | null,
		signedUpLaneId = null as string | null,
		onsubmit,
		onbusy
	}: {
		lane: {
			laneId: string;
			name: string;
			spotCount: number;
			available: number;
			occupants: { display: string; adminAdded: boolean }[];
		};
		/** The swim this lane belongs to; posted so the server targets the right swim. */
		swimId?: string | null;
		disabled?: boolean;
		errorMessage?: string | null;
		/**
		 * When the signed-in member already holds a spot in THIS swim, the lane id
		 * they are on. Their own lane shows a cancel button; every other lane's
		 * sign-up button is greyed out with "You're signed up".
		 */
		signedUpLaneId?: string | null;
		onsubmit?: (laneId: string) => void;
		/**
		 * Notified whenever a submit on this card starts/finishes, so the page can
		 * disable every lane's button while one request is in flight (the action
		 * can take seconds on a cold serverless/DB connection, and without this a
		 * second click would fire a duplicate claim).
		 */
		onbusy?: (busy: boolean) => void;
	} = $props();

	const full = $derived(lane.available === 0);
	const taken = $derived(lane.spotCount - lane.available);
	const isMyLane = $derived(signedUpLaneId !== null && signedUpLaneId === lane.laneId);
	const signedUpElsewhere = $derived(signedUpLaneId !== null && !isMyLane);

	/** Avatars shown in the overlapping stack; overflow becomes a "+N" bubble. */
	const AVATAR_STACK_MAX = 5;

	let allDialog: HTMLDialogElement | undefined = $state();

	/**
	 * True while this card's form action is in flight. The button is disabled
	 * for that window — the default `use:enhance` leaves it clickable, which is
	 * how one slow action turned into N duplicate reservations.
	 */
	let pending = $state(false);

	function enhanceClaim() {
		pending = true;
		onbusy?.(true);
		return async ({ update }: { update: () => Promise<void> }) => {
			pending = false;
			onbusy?.(false);
			await update();
		};
	}
</script>

<article class="lane-card {full ? 'lane-full' : ''}">
	<header class="lane-head">
		<div class="lane-title-row">
			<h3 class="lane-name">{lane.name}{#if isMyLane}<span class="lane-pill your-spot">You</span>{/if}</h3>
			<span class="lane-pill" class:full>
				{full ? 'Full' : `${lane.spotCount - lane.available} / ${lane.spotCount}`}
			</span>
		</div>
	</header>

	{#if lane.occupants.length > 0}
		{@const stackAvatars = lane.occupants.slice(0, AVATAR_STACK_MAX)}
		{@const overflowCount = lane.occupants.length - stackAvatars.length}
		{@const firstNames = lane.occupants.slice(0, 2).map((o) => o.display)}
		<!-- Overlapping avatar stack; clicking the names line opens the full list. -->
		<button type="button" class="avatar-stack" onclick={() => allDialog?.showModal()}>
    		{#each stackAvatars as occupant, i (i)}
    			<span class="stack-avatar" title={occupant.display}>
    				<Avatar name={occupant.display} size={28} />
    			</span>
    		{/each}
    		{#if overflowCount > 0}
    			<span class="stack-avatar stack-more" title="{overflowCount} more">+{overflowCount}</span>
    		{/if}
		</button>

		<!-- Pop-up listing everyone signed up for this lane. -->
		<dialog
			class="all-dialog"
			bind:this={allDialog}
			onclick={(e) => {
				if (e.target === allDialog) allDialog.close();
			}}
			aria-label="Everyone signed up for {lane.name}"
		>
			<header class="all-dialog-head">
				<h4 class="all-dialog-title">{lane.name} — {lane.occupants.length} signed up</h4>
				<button type="button" class="all-dialog-close" onclick={() => allDialog?.close()} aria-label="Close">
					×
				</button>
			</header>
			<ul class="attendee-list" role="list">
				{#each lane.occupants as occupant, i (i)}
					<li class="attendee">
						<Avatar name={occupant.display} size={28} />
						<span class="attendee-name">{occupant.display}</span>
						{#if occupant.adminAdded}
							<span class="attendee-badge">admin</span>
						{/if}
					</li>
				{/each}
			</ul>
		</dialog>
	{:else}
		<p class="attendee-empty">No one signed up yet — be the first.</p>
	{/if}

	{#if isMyLane}
		<!-- The member's own lane: offer a cancel (release) instead of claiming. -->
		<form method="POST" action="?/release" use:enhance={enhanceClaim} class="claim-form">
			{#if swimId}
				<input type="hidden" name="swimId" value={swimId} />
			{/if}
			<button class="claim-btn cancel-btn" type="submit" disabled={pending}>
				{#if pending}
					Releasing…
				{:else}
					Release my spot in {lane.name}
				{/if}
			</button>
		</form>
	{:else}
		<form
			method="POST"
			action="?/claim"
			use:enhance={enhanceClaim}
			class="claim-form"
			onsubmit={(e) => {
				if (onsubmit) {
					e.preventDefault();
					onsubmit(lane.laneId);
				}
			}}
		>
			<input type="hidden" name="laneId" value={lane.laneId} />
			{#if swimId}
				<input type="hidden" name="swimId" value={swimId} />
			{/if}
			<button
				class="claim-btn"
				type="submit"
				disabled={full || disabled || signedUpElsewhere || pending}
			>
				{#if pending}
					Signing up…
				{:else if full}
					Lane full
				{:else if signedUpElsewhere}
					You're signed up
				{:else}
					Sign up for this lane
				{/if}
			</button>
		</form>
	{/if}

	{#if errorMessage}
		<p class="lane-error" role="alert">{errorMessage}</p>
	{/if}
</article>

<style>
	.lane-card {
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
	}

	.lane-full {
		opacity: 0.75;
	}

	.lane-head {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.lane-title-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
	}

	.lane-name {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 600;
		color: var(--color-text);
		letter-spacing: -0.01em;
	}

	.lane-pill {
		font-size: 0.75rem;
		font-weight: 600;
		padding: 0.2rem 0.6rem;
		border-radius: 999px;
		background-color: var(--color-mistral-cream);
		color: var(--color-ink);
		white-space: nowrap;
	}

	.lane-pill.full {
		background-color: var(--color-header-border);
		color: var(--color-nav-text);
	}

	.lane-pill.your-spot {
		background-color: var(--color-mistral-primary);
		color: var(--color-surface);
		margin-left: 5px;
	}

	.attendee-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.attendee {
		display: flex;
		align-items: center;
		gap: 0.625rem;
	}

	.attendee-name {
		font-size: 0.875rem;
		color: var(--color-text);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.attendee-badge {
		font-size: 0.6875rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--color-nav-text);
		background-color: var(--color-header-border);
		padding: 0.1rem 0.4rem;
		border-radius: 0.25rem;
	}

	.attendee-empty {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-nav-text);
		font-style: italic;
	}

	/* Overlapping avatar stack (Luma-style). */
	.avatar-stack {
		display: flex;
		align-items: center;
	}

	.stack-avatar {
		display: inline-flex;
		border-radius: 50%;
		border: 2px solid var(--color-surface);
		margin-left: -0.7rem;
	}

	.stack-avatar:first-child {
		margin-left: 0;
	}

	.stack-more {
		width: 28px;
		height: 28px;
		align-items: center;
		justify-content: center;
		background-color: var(--color-header-border);
		color: var(--color-nav-text);
		font-size: 0.6875rem;
		font-weight: 700;
	}

	/*
	 * Pop-up dialog listing everyone. Native <dialog> is centered by the UA;
	 * we pin it explicitly with margin:auto so custom padding never offsets it.
	 * IMPORTANT: display:flex here would override the UA's `dialog:not([open])
	 * { display:none }`, so we re-assert it — otherwise the pop-up is always
	 * visible and cannot be closed.
	 */
	.all-dialog {
		margin: auto;
		border: 1px solid var(--color-header-border);
		border-radius: 0.5rem;
		padding: 0;
		width: min(92vw, 26rem);
		max-height: min(70vh, 32rem);
		overflow: hidden;
		display: flex;
		flex-direction: column;
		background-color: var(--color-surface);
		color: var(--color-text);
		box-shadow: 0 16px 48px rgb(0 0 0 / 0.18);
		animation: dialog-in 0.18s ease-out both;
	}

	.all-dialog:not([open]) {
		display: none;
	}

	@keyframes dialog-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem) scale(0.98);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.all-dialog {
			animation: none;
		}
	}

	.all-dialog::backdrop {
		background-color: rgb(0 0 0 / 0.45);
		backdrop-filter: blur(3px);
	}

	.all-dialog-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.875rem 1.25rem;
		background-color: var(--color-surface);
		border-bottom: 1px solid var(--color-header-border);
	}

	.all-dialog-title {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.all-dialog-close {
		border: none;
		background: none;
		font-size: 1.25rem;
		line-height: 1;
		cursor: pointer;
		color: var(--color-nav-text);
		min-height: 44px;
		min-width: 44px;
		margin: -0.5rem -0.5rem -0.5rem 0;
	}

	.all-dialog-close:hover {
		color: var(--color-ink);
	}

	/* Scrollable body; names in two columns on wider screens. */
	.all-dialog .attendee-list {
		overflow-y: auto;
		padding: 1rem 1.25rem 1.25rem;
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.625rem;
	}

	@media (min-width: 26rem) {
		.all-dialog .attendee-list {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.claim-form {
		margin: 0;
	}

	.claim-btn {
		width: 100%;
		min-height: 48px;
		border: none;
		border-radius: 0;
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
		font-family: inherit;
		font-size: 0.9375rem;
		font-weight: 500;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.claim-btn:hover:not(:disabled) {
		background-color: var(--color-ink-hover);
	}

	.claim-btn:disabled {
		background-color: var(--color-header-border);
		color: var(--color-nav-text);
		cursor: not-allowed;
	}

	/* Cancel (release) button: outlined danger, not filled. */
	.cancel-btn {
		background-color: transparent;
		color: var(--color-danger);
		border: 1px solid var(--color-danger);
	}

	.cancel-btn:hover:not(:disabled) {
		background-color: var(--color-danger);
		color: var(--color-surface);
	}

	.claim-btn:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	.lane-error {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-danger);
	}
</style>
