<!--
	PageHeader — consistent page heading block used across admin pages: a bold
	display-size title plus an optional tagline/subtitle and an extra slot.
	Styled with theme-token utilities only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

	let { title, subtitle, children }: { title: string; subtitle?: string; children?: Snippet } =
		$props();
</script>

<header class="flex flex-col gap-1">
	<h1 class="text-[2rem] leading-[1.15] font-bold tracking-[-0.02em] text-ink">{title}</h1>
	{#if subtitle}
		<p class="text-[0.9375rem] text-muted">{subtitle}</p>
	{/if}
	{#if children}
		<div class="mt-1">{@render children()}</div>
	{/if}
</header>
