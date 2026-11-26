<!--
	LaneEditor — dynamic add/remove editor for ONE swim's lane configuration.
	`rows` is a $state array of { name, spotCount }, serialized to JSON into a
	hidden field on submit and parsed server-side. On validation failure the
	parent passes `errorRows` + `fieldErrors` so the submitted input is
	retained (Req 2.4–2.7). Used inside the edit-lanes Dialog on the week page
	(posting to that page's ?/replaceLanes action) and on the standalone lanes
	page. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import Button from './Button.svelte';
	import FormField from './FormField.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconTrash from '@tabler/icons-svelte/icons/trash';

	interface LaneRow {
		name: string;
		spotCount: string;
	}

	let {
		action,
		swimId,
		lanes,
		errorRows,
		fieldErrors = {}
	}: {
		/** Form action URL, e.g. "?/replaceLanes". */
		action: string;
		swimId: string;
		/** The swim's current lane configuration (initial rows). */
		lanes: { name: string; spotCount: number }[];
		/** Rows retained after a validation error (take precedence over lanes). */
		errorRows?: LaneRow[];
		/** Per-field errors keyed "lanes[i].name" / "lanes[i].spotCount" / "lanes". */
		fieldErrors?: Record<string, string>;
	} = $props();

	const initialRows: LaneRow[] = untrack(() =>
		errorRows && errorRows.length > 0
			? errorRows
			: lanes.map((l) => ({ name: l.name, spotCount: String(l.spotCount) }))
	);

	let rows = $state<LaneRow[]>(initialRows.length > 0 ? initialRows : [{ name: '', spotCount: '10' }]);

	const serializedRows = $derived(JSON.stringify(rows));

	function addRow() {
		rows.push({ name: '', spotCount: '10' });
	}

	function removeRow(index: number) {
		rows.splice(index, 1);
	}
</script>

<form method="POST" {action} use:enhance class="lane-editor">
	<input type="hidden" name="swimId" value={swimId} />
	<input type="hidden" name="rows" value={serializedRows} />

	{#if fieldErrors.lanes}
		<p class="text-xs font-semibold text-danger" role="alert">{fieldErrors.lanes}</p>
	{/if}

	<ul class="lane-rows" role="list">
		{#each rows as row, index (index)}
			<li class="lane-row">
				<div class="name-field">
					<FormField
						id="lane-name-{index}"
						label="Lane name"
						error={fieldErrors[`lanes[${index}].name`]}
					>
						<Input
							id="lane-name-{index}"
							type="text"
							bind:value={row.name}
							maxlength={40}
							aria-invalid={fieldErrors[`lanes[${index}].name`] ? 'true' : undefined}
							class="min-h-11 text-sm"
						/>
					</FormField>
				</div>

				<div class="count-field">
					<FormField
						id="lane-spots-{index}"
						label="Spots"
						error={fieldErrors[`lanes[${index}].spotCount`]}
					>
						<Input
							id="lane-spots-{index}"
							type="number"
							min="1"
							max="50"
							step="1"
							bind:value={row.spotCount}
							aria-invalid={fieldErrors[`lanes[${index}].spotCount`] ? 'true' : undefined}
							class="min-h-11 text-sm"
						/>
					</FormField>
				</div>

				<Button
					variant="danger"
					onclick={() => removeRow(index)}
					disabled={rows.length <= 1}
				>
					<IconTrash aria-hidden="true" /> Remove
				</Button>
			</li>
		{/each}
	</ul>

	<div class="actions-row">
		<Button variant="ghost" onclick={addRow}><IconPlus aria-hidden="true" /> Add lane</Button>
		<Button type="submit">Save lanes</Button>
	</div>
</form>

<style>
	.lane-editor {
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
		border-bottom: 1px solid var(--color-border);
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

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}
</style>
