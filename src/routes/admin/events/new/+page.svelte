<!--
	Create a WEEK (Task 4, Req 1). Mobile-first single column (Req 9); colours/
	fonts from theme tokens only (Req 10.3) — no hex/font literals.

	A week carries only the single release time that opens every swim in it at
	once. After creating the week the admin is taken to its management page to add
	swims (each day/session), so this form asks only for the release date + time.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();

	const fieldErrors = $derived(form?.fieldErrors ?? {});
	const values = $derived(form?.values);
</script>

<svelte:head>
	<title>New week — Admin</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>New sign-up week</h1>
		<p class="tagline">Set when sign-ups open. You’ll add the week’s swims next.</p>
	</header>

	<nav class="admin-actions" aria-label="Admin shortcuts">
		<a class="control control-secondary" href="/admin">Back to weeks</a>
	</nav>

	<form method="POST" use:enhance class="form">
		<fieldset class="field">
			<legend>Sign-ups release</legend>
			<p class="field-hint">
				The whole week opens for claiming at this moment. Every swim you add must be
				at or after this time.
			</p>
			<div class="field-row">
				<div class="sub-field">
					<label for="releaseDate">Release date</label>
					<input
						id="releaseDate"
						name="releaseDate"
						type="date"
						required
						value={values?.releaseDate ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
					/>
				</div>
				<div class="sub-field">
					<label for="releaseTime">Release time</label>
					<input
						id="releaseTime"
						name="releaseTime"
						type="time"
						required
						value={values?.releaseTime ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
					/>
				</div>
			</div>
			{#if fieldErrors.releaseTime}
				<p class="field-error">{fieldErrors.releaseTime}</p>
			{/if}
		</fieldset>

		<button class="control" type="submit">Create week</button>
	</form>
</main>

<style>
	.admin-header {
		padding-block: 0.5rem 0.25rem;
	}

	.admin-header h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.15;
		color: var(--color-accent-alt);
	}

	.tagline {
		margin: 0.25rem 0 0;
		color: var(--color-text);
		opacity: 0.8;
	}

	.admin-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.control-secondary {
		background-color: var(--color-accent-alt);
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		background-color: var(--color-surface);
		border-radius: 0.5rem;
		padding: 1rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.field,
	.sub-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		border: none;
		margin: 0;
		padding: 0;
		min-width: 0;
	}

	.field legend,
	.field label,
	.sub-field label {
		font-weight: 600;
		color: var(--color-text);
		padding: 0;
	}

	.field-hint {
		margin: 0;
		font-size: 0.9rem;
		color: var(--color-text);
		opacity: 0.75;
	}

	.field-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.field-row .sub-field {
		flex: 1 1 10rem;
	}

	.field-error {
		margin: 0;
		color: var(--color-danger);
		font-size: 0.9rem;
	}
</style>
