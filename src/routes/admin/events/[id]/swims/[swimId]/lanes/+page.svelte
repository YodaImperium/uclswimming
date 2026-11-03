<!--
	Edit the lane configuration for ONE SWIM (Task 4, Req 2.1–2.8). A dynamic
	add/remove-row editor: `rows` is a $state array of { name, spotCount },
	serialized to JSON into a hidden field on submit and parsed server-side; the
	whole config replaces the swim's previous one via replaceLaneConfiguration.

	On validation failure the action returns `fieldErrors` and the submitted
	`rows`, which seed the editor so the user's input is retained (Req 2.4–2.7).
	Mobile-first single column (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import FormField from '#lib/components/FormField.svelte';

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

<main class="page">
	<PageHeader
		title="Edit lanes"
		subtitle="{formatDate(data.swimDate)} at {formatTime(data.swimTime)} · 1–20 lanes, each 1–50 spots. Names must be unique."
	/>

	<AdminActions label="Week actions">
		<Button variant="ghost" href="/admin/events/{data.eventId}">Back to week</Button>
	</AdminActions>

	{#if fieldErrors.lanes}
		<p class="banner-error" role="alert">{fieldErrors.lanes}</p>
	{/if}

	<Card>
		<form method="POST" use:enhance class="form">
			<input type="hidden" name="rows" value={serializedRows} />

			<ul class="lane-rows" role="list">
				{#each rows as row, index (index)}
					<li class="lane-row">
						<div class="name-field">
							<FormField id="lane-name-{index}" label="Lane name" error={fieldErrors[`lanes[${index}].name`]}>
								<input
									id="lane-name-{index}"
									type="text"
									bind:value={row.name}
									maxlength="40"
									aria-invalid={fieldErrors[`lanes[${index}].name`] ? 'true' : undefined}
								/>
							</FormField>
						</div>

						<div class="count-field">
							<FormField id="lane-spots-{index}" label="Spots" error={fieldErrors[`lanes[${index}].spotCount`]}>
								<input
									id="lane-spots-{index}"
									type="number"
									min="1"
									max="50"
									step="1"
									bind:value={row.spotCount}
									aria-invalid={fieldErrors[`lanes[${index}].spotCount`] ? 'true' : undefined}
								/>
							</FormField>
						</div>

						<Button
							variant="danger"
							onclick={() => removeRow(index)}
							disabled={rows.length <= 1}
						>
							Remove
						</Button>
					</li>
				{/each}
			</ul>

			<div class="actions-row">
				<Button variant="ghost" onclick={addRow}>Add lane</Button>
				<Button type="submit">Save lanes</Button>
			</div>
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

	.banner-error {
		margin: 0;
		padding: 0.75rem 1rem;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-danger);
		border-radius: 0.5rem;
		color: var(--color-danger);
		font-weight: 600;
		font-size: 0.9375rem;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.lane-rows {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.lane-row {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		border-bottom: 1px solid var(--color-header-border);
		padding-bottom: 0.875rem;
	}

	.name-field {
		flex: 2 1 12rem;
		min-width: 0;
	}

	.count-field {
		flex: 1 1 6rem;
		min-width: 0;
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

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}
</style>
