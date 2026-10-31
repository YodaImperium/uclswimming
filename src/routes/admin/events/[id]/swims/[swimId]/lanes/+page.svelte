<!--
	Edit the lane configuration for ONE SWIM (Task 4, Req 2.1–2.8). A dynamic
	add/remove-row editor: `rows` is a $state array of { name, spotCount },
	serialized to JSON into a hidden field on submit and parsed server-side; the
	whole config replaces the swim's previous one via replaceLaneConfiguration.

	On validation failure the action returns `fieldErrors` (keyed `lanes`,
	`lanes[i].name`, `lanes[i].spotCount`) and the submitted `rows`, which seed
	the editor so the user's input is retained (Req 2.4–2.7). Mobile-first single
	column (Req 9); colours/fonts from theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	interface LaneRow {
		name: string;
		spotCount: string;
	}

	const initialRows: LaneRow[] = untrack(() =>
		form?.rows && form.rows.length > 0
			? form.rows.map((r) => ({ name: r.name, spotCount: r.spotCount }))
			: data.lanes.map((l) => ({ name: l.name, spotCount: l.spotCount }))
	);

	let rows = $state<LaneRow[]>(
		initialRows.length > 0 ? initialRows : [{ name: '', spotCount: '10' }]
	);

	const serializedRows = $derived(JSON.stringify(rows));

	const fieldErrors = $derived(form?.fieldErrors ?? {});

	/** "YYYY-MM-DD" -> e.g. "Mon 3 Nov 2025" (UTC). */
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

	/** "HH:MM:SS" -> "HH:MM". */
	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

	function addRow() {
		rows.push({ name: '', spotCount: '10' });
	}

	function removeRow(index: number) {
		rows.splice(index, 1);
	}
</script>

<svelte:head>
	<title>Edit lanes — Admin</title>
</svelte:head>

<main class="app-container">
	<header class="admin-header">
		<h1>Edit lanes</h1>
		<p class="tagline">
			{formatDate(data.swimDate)} at {formatTime(data.swimTime)} · 1–20 lanes, each 1–50 spots.
			Names must be unique.
		</p>
	</header>

	<nav class="admin-actions" aria-label="Week actions">
		<a class="control control-secondary" href={`/admin/events/${data.eventId}`}>
			Back to week
		</a>
	</nav>

	{#if fieldErrors.lanes}
		<p class="field-error form-error">{fieldErrors.lanes}</p>
	{/if}

	<form method="POST" use:enhance class="form">
		<input type="hidden" name="rows" value={serializedRows} />

		<ul class="lane-rows" role="list">
			{#each rows as row, index (index)}
				<li class="lane-row">
					<div class="sub-field name-field">
						<label for={`lane-name-${index}`}>Lane name</label>
						<input
							id={`lane-name-${index}`}
							type="text"
							bind:value={row.name}
							maxlength="40"
							aria-invalid={fieldErrors[`lanes[${index}].name`] ? 'true' : undefined}
						/>
						{#if fieldErrors[`lanes[${index}].name`]}
							<p class="field-error">{fieldErrors[`lanes[${index}].name`]}</p>
						{/if}
					</div>

					<div class="sub-field count-field">
						<label for={`lane-spots-${index}`}>Spots</label>
						<input
							id={`lane-spots-${index}`}
							type="number"
							min="1"
							max="50"
							step="1"
							bind:value={row.spotCount}
							aria-invalid={fieldErrors[`lanes[${index}].spotCount`] ? 'true' : undefined}
						/>
						{#if fieldErrors[`lanes[${index}].spotCount`]}
							<p class="field-error">{fieldErrors[`lanes[${index}].spotCount`]}</p>
						{/if}
					</div>

					<button
						type="button"
						class="control control-danger remove-btn"
						onclick={() => removeRow(index)}
						disabled={rows.length <= 1}
						aria-label={`Remove lane ${index + 1}`}
					>
						Remove
					</button>
				</li>
			{/each}
		</ul>

		<div class="actions-row">
			<button type="button" class="control control-ghost" onclick={addRow}>Add lane</button>
			<button type="submit" class="control">Save lanes</button>
		</div>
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

	.control-ghost {
		background-color: var(--color-background);
		color: var(--color-accent-alt);
		border: 1px solid var(--color-accent-alt);
	}

	.control-danger {
		background-color: var(--color-danger);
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

	.lane-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	/* Mobile-first: rows wrap so nothing scrolls horizontally (Req 9.3). */
	.lane-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		border-bottom: 1px solid var(--color-background);
		padding-bottom: 0.75rem;
	}

	.sub-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		min-width: 0;
	}

	.name-field {
		flex: 2 1 12rem;
	}

	.count-field {
		flex: 1 1 6rem;
	}

	.sub-field label {
		font-weight: 600;
		color: var(--color-text);
	}

	.remove-btn {
		flex: 0 0 auto;
	}

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.field-error {
		margin: 0;
		color: var(--color-danger);
		font-size: 0.9rem;
	}

	.form-error {
		font-weight: 600;
	}
</style>
