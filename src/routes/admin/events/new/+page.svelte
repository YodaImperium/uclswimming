<!--
	Create a WEEK (Task 4, Req 1). Mobile-first single column (Req 9); colours/
	fonts from theme tokens only (Req 10.3).

	A week carries only the single release time that opens every swim in it at
	once. After creating the week the admin is taken to its management page to
	add swims, so this form asks only for the release date + time.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import FormField from '#lib/components/FormField.svelte';

	let { form }: { form: ActionData } = $props();

	const fieldErrors = $derived(form?.fieldErrors ?? {});
	const values = $derived(form?.values);
</script>

<svelte:head>
	<title>New week — Admin</title>
</svelte:head>

<main class="page">
	<PageHeader
		title="New sign-up week"
		subtitle="Set when sign-ups open. You'll add the week's swims next."
	/>

	<AdminActions label="Admin shortcuts">
		<Button variant="ghost" href="/admin">Back to weeks</Button>
	</AdminActions>

	<Card>
		<form method="POST" use:enhance class="form">
			<p class="field-hint">
				The whole week opens for claiming at this moment. Every swim you add must be at or
				after this time.
			</p>
			<div class="field-row">
				<FormField id="releaseDate" label="Release date" error={fieldErrors.releaseTime}>
					<input
						id="releaseDate"
						name="releaseDate"
						type="date"
						required
						value={values?.releaseDate ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
					/>
				</FormField>
				<FormField id="releaseTime" label="Release time" error={fieldErrors.releaseTime}>
					<input
						id="releaseTime"
						name="releaseTime"
						type="time"
						required
						value={values?.releaseTime ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
					/>
				</FormField>
			</div>
			<Button type="submit">Create week</Button>
		</form>
	</Card>
</main>

<style>
	.page {
		width: 100%;
		max-width: 40rem;
		margin-inline: auto;
		padding: 1.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.field-hint {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-nav-text);
	}

	.field-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.875rem;
	}

	.field-row > :global(.form-field) {
		flex: 1 1 10rem;
	}

	input {
		width: 100%;
		min-height: 44px;
		border: 1px solid var(--color-header-border);
		border-radius: 0;
		padding-inline: 0.75rem;
		background-color: var(--color-surface);
		color: var(--color-text);
		font-family: inherit;
		font-size: 0.9375rem;
	}

	input:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 1px;
	}
</style>
