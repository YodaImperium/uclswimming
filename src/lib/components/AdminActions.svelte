<!--
	AdminActions — a row of action buttons/links at the top of an admin page
	(e.g. "Back to weeks", "Share link"). Wraps children in a flex row.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { label = 'Actions', children }: { label?: string; children: Snippet } = $props();
</script>

<nav class="admin-actions" aria-label={label}>
	{@render children()}
</nav>

<style>
	.admin-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}
</style>
