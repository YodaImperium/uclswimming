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
		onsubmit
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
	} = $props();

	const full = $derived(lane.available === 0);
	const taken = $derived(lane.spotCount - lane.available);
	const isMyLane = $derived(signedUpLaneId !== null && signedUpLaneId === lane.laneId);
	const signedUpElsewhere = $derived(signedUpLaneId !== null && !isMyLane);
</script>

<article class="lane-card" class:lane-full={full}>
	<header class="lane-head">
		<div class="lane-title-row">
			<h3 class="lane-name">{lane.name}</h3>
			{#if isMyLane}
				<span class="lane-pill your-spot">Your spot</span>
			{:else}
				<span class="lane-pill" class:full>
					{full ? 'Full' : `${lane.available} left`}
				</span>
			{/if}
		</div>
		<p class="lane-capacity">
			{taken} of {lane.spotCount} signed up
		</p>
	</header>

	{#if lane.occupants.length > 0}
		<ul class="attendee-list" role="list" aria-label="Signed up for {lane.name}">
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
	{:else}
		<p class="attendee-empty">No one signed up yet — be the first.</p>
	{/if}

	{#if isMyLane}
		<!-- The member's own lane: offer a cancel (release) instead of claiming. -->
		<form method="POST" action="?/release" use:enhance class="claim-form">
			{#if swimId}
				<input type="hidden" name="swimId" value={swimId} />
			{/if}
			<button class="claim-btn cancel-btn" type="submit">
				Cancel my spot in {lane.name}
			</button>
		</form>
	{:else}
		<form
			method="POST"
			action="?/claim"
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
				disabled={full || disabled || signedUpElsewhere}
			>
				{#if full}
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

	/* The lane the signed-in member is on: highlighted border + a small pill. */
	.my-lane {
		border-color: var(--color-mistral-primary);
		box-shadow: 0 0 0 1px var(--color-mistral-primary);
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
	}

	.lane-capacity {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-nav-text);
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
