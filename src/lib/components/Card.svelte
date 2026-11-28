<!--
	Card — shared admin panel: a thin wrapper around the shadcn-svelte Card
	root (bg-card / ring from the layout theme tokens), with the roomier
	padding and rounded corners the admin pages expect. Richer layouts can
	import the card sub-components (CardHeader, CardContent, …) directly.
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Card as CardRoot } from '#lib/components/ui/card/index.js';
	import { cn } from '#lib/utils.js';

	let { class: className = '', children }: { class?: string; children: Snippet } = $props();
</script>

<CardRoot class={cn('rounded-xl p-5 shadow-card', className)}>
	{@render children()}
</CardRoot>
