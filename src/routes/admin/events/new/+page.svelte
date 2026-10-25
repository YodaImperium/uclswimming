<!--
	Create a signup event (Task 13, Req 1). Mobile-first single column (Req 9);
	colours/fonts from theme tokens only (Req 10.3) — no hex/font literals.

	The form posts swim date, swim time, and a release date + time. On validation
	failure the action returns `fieldErrors` (per field) and `values` (to repopulate
	the inputs); progressive enhancement keeps the inputs filled without a reload.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData } from './$types';

	let { form }: { form: ActionData } = $props();

	const fieldErrors = $derived(form?.fieldErrors ?? {});
	const values = $derived(form?.values);
</script>

<svelte:head>
	<title>New event — Admin</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>New sign-up event</h1>
		<p class="tagline">Set the swim date, time, and when sign-ups open.</p>
	</header>

	<nav class="admin-actions" aria-label="Admin shortcuts">
		<a class="control control-secondary" href="/admin">Back to events</a>
	</nav>

	<form method="POST" use:enhance class="form">
		<div class="field">
			<label for="swimDate">Swim date</label>
			<input
				id="swimDate"
				name="swimDate"
				type="date"
				required
				value={values?.swimDate ?? ''}
				aria-invalid={fieldErrors.swimDate ? 'true' : undefined}
			/>
			{#if fieldErrors.swimDate}
				<p class="field-error">{fieldErrors.swimDate}</p>
			{/if}
		</div>

		<div class="field">
			<label for="swimTime">Swim time</label>
			<input
				id="swimTime"
				name="swimTime"
				type="time"
				required
				value={values?.swimTime ?? ''}
				aria-invalid={fieldErrors.swimTime ? 'true' : undefined}
			/>
			{#if fieldErrors.swimTime}
				<p class="field-error">{fieldErrors.swimTime}</p>
			{/if}
		</div>

		<fieldset class="field">
			<legend>Sign-ups release</legend>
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

		<button class="control" type="submit">Create event</button>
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
