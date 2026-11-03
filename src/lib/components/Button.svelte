<!--
	Button — shared admin button with variants matching the Mistral-style
	sharp-corner aesthetic. Variants: primary (ink), secondary, ghost, danger.
	Renders as <button> or <a> depending on href. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		variant = 'primary',
		href,
		type = 'button',
		disabled = false,
		onclick,
		class: className = '',
		children
	}: {
		variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
		href?: string;
		type?: 'button' | 'submit';
		disabled?: boolean;
		onclick?: (e: MouseEvent) => void;
		class?: string;
		children: Snippet;
	} = $props();
</script>

{#if href}
	<a class="btn btn-{variant} {className}" {href} aria-disabled={disabled}>
		{@render children()}
	</a>
{:else}
	<button class="btn btn-{variant} {className}" {type} {disabled} {onclick}>
		{@render children()}
	</button>
{/if}

<style>
	.btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		min-width: 44px;
		padding-inline: 1rem;
		border: none;
		border-radius: 0;
		font-family: inherit;
		font-size: 0.875rem;
		font-weight: 500;
		line-height: 1;
		cursor: pointer;
		text-decoration: none;
		transition: background-color 0.15s ease, color 0.15s ease, border-color 0.15s ease;
	}

	.btn:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	.btn:disabled,
	.btn[aria-disabled='true'] {
		opacity: 0.55;
		cursor: not-allowed;
	}

	.btn-primary {
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
	}
	.btn-primary:hover:not(:disabled) {
		background-color: var(--color-ink-hover);
	}

	.btn-secondary {
		background-color: var(--color-accent-alt);
		color: var(--color-surface);
	}
	.btn-secondary:hover:not(:disabled) {
		opacity: 0.9;
	}

	.btn-ghost {
		background-color: transparent;
		color: var(--color-nav-text);
		border: 1px solid var(--color-header-border);
	}
	.btn-ghost:hover:not(:disabled) {
		color: var(--color-ink);
		border-color: var(--color-ink);
	}

	.btn-danger {
		background-color: var(--color-danger);
		color: var(--color-surface);
	}
	.btn-danger:hover:not(:disabled) {
		opacity: 0.9;
	}
</style>
