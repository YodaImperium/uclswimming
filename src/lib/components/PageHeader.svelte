<!--
	PageHeader — consistent page heading block used across admin and public
	pages: a bold title plus an optional tagline/subtitle. Theme tokens only.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, subtitle, children }: { title: string; subtitle?: string; children?: Snippet } =
		$props();
</script>

<header class="page-header">
	<h1 class="page-title">{title}</h1>
	{#if subtitle}
		<p class="page-subtitle">{subtitle}</p>
	{/if}
	{#if children}
		<div class="page-extra">{@render children()}</div>
	{/if}
</header>

<style>
	.page-header {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
	}

	.page-title {
		margin: 0;
		font-size: 1.5rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--color-ink);
		line-height: 1.15;
	}

	.page-subtitle {
		margin: 0;
		font-size: 0.9375rem;
		color: var(--color-nav-text);
	}

	.page-extra {
		margin-top: 0.25rem;
	}
</style>
