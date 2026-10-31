<!--
	Card — a clean surface card with subtle border + shadow, sharp-ish corners.
	Reusable container for list items, forms, and panels. Theme tokens only.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { class: className = '', children }: { class?: string; children: Snippet } = $props();
</script>

<div class="card {className}">
	{@render children()}
</div>

<style>
	.card {
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		padding: 1.25rem;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
	}
</style>
