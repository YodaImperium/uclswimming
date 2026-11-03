<!--
	FormField — a labelled form control with optional error message.
	Wraps any input via the `children` snippet. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';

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

<div class="form-field">
	<label for={id}>{label}</label>
	{@render children()}
	{#if hint && !error}
		<p class="field-hint">{hint}</p>
	{/if}
	{#if error}
		<p class="field-error" role="alert">{error}</p>
	{/if}
</div>

<style>
	.form-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.form-field label {
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-text);
	}

	.field-hint {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-nav-text);
	}

	.field-error {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-danger);
	}
</style>
