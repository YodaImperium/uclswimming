<!--
	FormField — a labelled form control with optional hint/error message.
	The label is the shadcn-svelte Label; wraps any input via the `children`
	snippet. The `.form-field` wrapper class is kept because admin pages target
	it from their own scoped CSS. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Label } from '#lib/components/ui/label/index.js';

	let {
		id,
		label,
		error,
		hint,
		children
	}: {
		id: string;
		label: string;
		error?: string;
		hint?: string;
		children: Snippet;
	} = $props();
</script>

<div class="form-field flex min-w-0 flex-col gap-1.5">
	<Label for={id} class="text-sm font-semibold text-text">{label}</Label>
	{@render children()}
	{#if hint && !error}
		<p class="text-xs text-muted">{hint}</p>
	{/if}
	{#if error}
		<p class="text-xs font-semibold text-danger" role="alert">{error}</p>
	{/if}
</div>
