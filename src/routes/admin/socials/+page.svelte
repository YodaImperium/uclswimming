<!--
	Manage social events (Task 13, Req 8). A create form (title, date,
	description) plus a delete button per social. Create validation errors
	re-render per field with the input retained (Req 8.2); delete reports
	not-found cleanly (Req 8.6). Mobile-first single column (Req 9); colours/fonts
	from theme tokens only (Req 10.3) — no hex/font literals in this markup.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const createErrors = $derived<Record<string, string>>(
		(form?.action === 'create' && form.error === 'validation' ? form.fieldErrors : {}) ?? {}
	);
	const createValues = $derived(form?.action === 'create' ? form.values : undefined);
	const deleteError = $derived(
		form?.action === 'delete' && form.error === 'not_found' ? form.message : null
	);

	function formatDate(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}
</script>

<svelte:head>
	<title>Socials — Admin</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>Club socials</h1>
		<p class="tagline">Add socials to show on the home page, or remove old ones.</p>
	</header>

	<nav class="admin-actions" aria-label="Admin shortcuts">
		<a class="control control-secondary" href="/admin">Back to events</a>
	</nav>

	<section aria-labelledby="create-heading" class="section">
		<h2 id="create-heading">Add a social</h2>

		<form method="POST" action="?/create" use:enhance class="form">
			<div class="field">
				<label for="title">Title</label>
				<input
					id="title"
					name="title"
					type="text"
					maxlength="120"
					required
					value={createValues?.title ?? ''}
					aria-invalid={createErrors.title ? 'true' : undefined}
				/>
				{#if createErrors.title}
					<p class="field-error">{createErrors.title}</p>
				{/if}
			</div>

			<div class="field">
				<label for="date">Date</label>
				<input
					id="date"
					name="date"
					type="date"
					required
					value={createValues?.date ?? ''}
					aria-invalid={createErrors.date ? 'true' : undefined}
				/>
				{#if createErrors.date}
					<p class="field-error">{createErrors.date}</p>
				{/if}
			</div>

			<div class="field">
				<label for="description">Description</label>
				<textarea
					id="description"
					name="description"
					rows="4"
					maxlength="1000"
					required
					aria-invalid={createErrors.description ? 'true' : undefined}
					>{createValues?.description ?? ''}</textarea
				>
				{#if createErrors.description}
					<p class="field-error">{createErrors.description}</p>
				{/if}
			</div>

			<button type="submit" class="control">Add social</button>
		</form>
	</section>

	<section aria-labelledby="list-heading" class="section">
		<h2 id="list-heading">Existing socials</h2>

		{#if deleteError}
			<p class="field-error form-error">{deleteError}</p>
		{/if}

		{#if data.socials.length === 0}
			<p class="empty-state">No socials yet. Add one above.</p>
		{:else}
			<ul class="card-list" role="list">
				{#each data.socials as social (social.id)}
					<li class="card">
						<div class="card-main">
							<p class="card-title">{social.title}</p>
							<p class="card-sub">{formatDate(social.date)}</p>
						</div>
						<p class="card-body">{social.description}</p>

						<form method="POST" action="?/delete" use:enhance class="delete-form">
							<input type="hidden" name="id" value={social.id} />
							<button type="submit" class="control control-danger">Delete</button>
						</form>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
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

	.control-danger {
		background-color: var(--color-danger);
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.section h2 {
		margin: 0;
		font-size: 1.25rem;
		color: var(--color-accent-alt);
		border-bottom: 2px solid var(--color-accent);
		padding-bottom: 0.25rem;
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

	.field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.field label {
		font-weight: 600;
		color: var(--color-text);
	}

	textarea {
		font-family: inherit;
		max-width: 100%;
		resize: vertical;
	}

	.card-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.card {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.card-main {
		display: flex;
		flex-direction: column;
		gap: 0.1rem;
	}

	.card-title {
		margin: 0;
		font-weight: 600;
		font-size: 1.05rem;
		color: var(--color-text);
	}

	.card-sub {
		margin: 0;
		color: var(--color-accent-alt);
	}

	.card-body {
		margin: 0;
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.delete-form {
		margin: 0;
		align-self: flex-start;
	}

	.field-error {
		margin: 0;
		color: var(--color-danger);
		font-size: 0.9rem;
	}

	.form-error {
		font-weight: 600;
	}

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}
</style>
