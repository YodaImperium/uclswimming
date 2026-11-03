<!--
	Toast — a fixed "fly-in" notification pinned to the top centre, overlaying
	the page instead of shifting layout. Sharp 0px corners, dark ink surface
	with a coloured accent edge, matching the app's Mistral-style design.
	Auto-dismisses after `duration` ms (pass 0 to keep it sticky); the exit is
	a fade. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { fly, fade } from 'svelte/transition';
	import type { Snippet } from 'svelte';

	let {
		variant = 'info',
		title,
		duration = 5000,
		role = 'status',
		children
	}: {
		variant?: 'success' | 'info' | 'error' | 'warning';
		title: string;
		/** Auto-dismiss after this many ms; 0 = sticky. */
		duration?: number;
		role?: 'status' | 'alert';
		children?: Snippet;
	} = $props();

	let show = $state(true);

	$effect(() => {
		if (duration <= 0) return;
		const t = setTimeout(() => (show = false), duration);
		return () => clearTimeout(t);
	});
</script>

{#if show}
	<div
		class="toast toast-{variant}"
		{role}
		aria-live={role === 'alert' ? 'assertive' : 'polite'}
		in:fly={{ y: -12, duration: 220 }}
		out:fade={{ duration: 200 }}
	>
		<p class="toast-title">{title}</p>
		{#if children}
			<div class="toast-body">{@render children()}</div>
		{/if}
	</div>
{/if}

<style>
	.toast {
		position: fixed;
		top: 4.25rem;
		left: 50%;
		transform: translateX(-50%);
		z-index: 100;
		width: min(92vw, 26rem);
		border-radius: 0; /* sharp, on-brand */
		padding: 0.875rem 1.125rem 0.875rem 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
		border-left: 4px solid var(--color-nav-text);
		box-shadow: 0 8px 24px rgb(0 0 0 / 0.28);
	}

	.toast-success {
		border-left-color: var(--color-accent);
	}

	.toast-warning {
		border-left-color: var(--color-mistral-primary);
	}

	.toast-error {
		border-left-color: var(--color-danger);
	}

	.toast-title {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		letter-spacing: -0.01em;
	}

	.toast-body {
		font-size: 0.8125rem;
		opacity: 0.85;
	}

	.toast-body :global(a),
	.toast-body :global(button) {
		margin-top: 0.375rem;
	}

	/* Action buttons inside the dark toast: invert to white-on-ink. */
	.toast-body :global(.btn-primary) {
		background-color: var(--color-header-cta-text);
		color: var(--color-ink);
	}

	.toast-body :global(.btn-primary:hover) {
		background-color: var(--color-mistral-cream);
	}
</style>
