<!--
	WeekSection — visual grouping for one sign-up week: a surface card with a
	header (date-range title + subtitle) that wraps the week's swim rows, so it
	is clear at a glance that everything inside belongs to the same week.
	Generic container: pass any label and the rows as children. Theme tokens
	only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let {
		title,
		subtitle = null as string | null,
		children
	}: {
		/** Week label, e.g. "3 – 5 Nov 2025". Also used as the section's accessible name. */
		title: string;
		subtitle?: string | null;
		children: Snippet;
	} = $props();
</script>

<section class="week-section" aria-label={title}>
	<header class="week-header">
		<h2 class="week-title">{title}</h2>
		{#if subtitle}
			<p class="week-subtitle">{subtitle}</p>
		{/if}
	</header>
	<div class="week-body">
		{@render children()}
	</div>
</section>

<style>
	.week-section {
		background-color: var(--color-surface);
		border: 1px solid var(--color-border);
		border-radius: 0.75rem;
		box-shadow: var(--shadow-card);
		padding: 1.25rem;
		display: flex;
		flex-direction: column;
	}

	.week-header {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.125rem 0.75rem;
		padding-bottom: 0.875rem;
		border-bottom: 1px solid var(--color-border);
	}

	.week-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.week-subtitle {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.week-body {
		display: flex;
		flex-direction: column;
	}
</style>
