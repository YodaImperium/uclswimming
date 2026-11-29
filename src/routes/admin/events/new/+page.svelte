<!--
	Create a WEEK (Task 4, Req 1) — a guided two-step flow instead of two dense
	forms at once:
	  1. choose:   "Next week (preset)" (from the club defaults) or "Custom
	               release time";
	  2. the chosen step: the preset shows a ONE-LINE summary (the full preview
	               sits behind a <details>), the custom step shows just the
	               date & time pickers.
	After creating, the admin lands on the week page to add swims.
	Mobile-first single column (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import DateTimeFields from '#lib/components/DateTimeFields.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';
	import IconArrowLeft from '@tabler/icons-svelte/icons/arrow-left';
	import IconCalendarPlus from '@tabler/icons-svelte/icons/calendar-plus';
	import IconPencil from '@tabler/icons-svelte/icons/pencil';
	import IconListDetails from '@tabler/icons-svelte/icons/list-details';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	type Mode = 'choose' | 'preset' | 'custom';
	let mode = $state<Mode>('choose');

	const fieldErrors = $derived(form?.fieldErrors ?? {});
	const values = $derived(form?.values);
	const plan = $derived(data.plan);
	const defaultsError = $derived(data.defaultsError);
	const defaultsMessage = $derived(
		form && 'message' in form && typeof form.message === 'string' ? form.message : null
	);

	/** "2026-06-14T18:00:00.000Z" -> "2026-06-14 18:00 UTC". */
	function formatUtc(d: Date): string {
		return `${d.toISOString().slice(0, 10)} ${d.toISOString().slice(11, 16)} UTC`;
	}

	/** "2026-06-16" / "18:00:00" + location -> "Tue 16 Jun, 18:00 UTC · UCL Pool". */
	function formatSwim(swim: { swimDate: string; swimTime: string; location: { name: string } }): string {
		const d = new Date(`${swim.swimDate}T00:00:00Z`);
		const day = isNaN(d.getTime())
			? swim.swimDate
			: d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
		return `${day}, ${swim.swimTime.slice(0, 5)} UTC · ${swim.location.name}`;
	}

	const subtitle = $derived(
		mode === 'preset'
			? 'One click creates the next week from the club defaults.'
			: mode === 'custom'
				? 'Pick when sign-ups open. You’ll add the week’s swims next.'
				: 'Pick how to start. You’ll add the week’s swims next.'
	);
</script>

<svelte:head>
	<title>New week — Admin</title>
</svelte:head>

<main class="page">
	<PageHeader title="New sign-up week" subtitle={subtitle} />

	<AdminActions label="Admin shortcuts">
		<Button variant="ghost" href="/admin"><IconArrowLeft aria-hidden="true" /> Back to weeks</Button>
	</AdminActions>

	{#if mode === 'choose'}
		<!-- Step 1: pick a starting point. -->
		<div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
			{#if plan}
				<Card class="option-card">
					<span class="option-icon" aria-hidden="true"><IconCalendarPlus /></span>
					<h2 class="card-title">Next week (preset)</h2>
					<p class="field-hint">
						Sign-ups open <strong>{formatUtc(plan.releaseTime)}</strong> · {plan.swims.length}
						{plan.swims.length === 1 ? 'swim' : 'swims'} with the default lanes.
					</p>
					<Button variant="outline" onclick={() => (mode = 'preset')}>
						Use this preset
					</Button>
				</Card>
			{/if}
			<Card class="option-card">
				<span class="option-icon" aria-hidden="true"><IconPencil /></span>
				<h2 class="card-title">Custom release time</h2>
				<p class="field-hint">Choose the exact moment sign-ups open for the whole week.</p>
				<Button variant="outline" onclick={() => (mode = 'custom')}>Set a custom time</Button>
			</Card>
		</div>

		{#if defaultsError}
			<Alert variant="destructive" class="text-sm">
				<IconAlertTriangle aria-hidden="true" />
				<AlertTitle>Defaults invalid</AlertTitle>
				<AlertDescription>
					The defaults file is invalid, so the preset is unavailable: {defaultsError}
				</AlertDescription>
			</Alert>
		{/if}
	{:else if mode === 'preset' && plan}
		<!-- Step 2 (preset): one-line summary; full preview behind a details toggle. -->
		<Card>
			<form method="POST" action="?/createDefault" use:enhance class="form">
				<h2 class="card-title">Next week (preset)</h2>
				<p class="field-hint">
					Creates the week from <code>src/lib/server/config/week-defaults.ts</code>: sign-ups open
					<strong>{formatUtc(plan.releaseTime)}</strong>
					{#if plan.swims.length > 0}
						with {plan.swims.length}
						{plan.swims.length === 1 ? 'swim' : 'swims'} and the default lanes
					{/if}.
				</p>
				{#if plan.swims.length > 0}
					<details class="preview">
						<summary><IconListDetails aria-hidden="true" /> Show the full preview</summary>
						<ul class="plan-list">
							{#each plan.swims as swim (swim.swimDate + swim.swimTime + swim.location.name)}
								<li>Swim: <strong>{formatSwim(swim)}</strong> (default lanes)</li>
							{/each}
						</ul>
					</details>
				{/if}
				{#if defaultsMessage}
					<Alert variant="destructive" class="text-sm">
						<IconAlertTriangle aria-hidden="true" />
						<AlertTitle>Could not create</AlertTitle>
						<AlertDescription>{defaultsMessage}</AlertDescription>
					</Alert>
				{/if}
				<div class="actions-row">
					<Button variant="ghost" onclick={() => (mode = 'choose')}>
						<IconArrowLeft aria-hidden="true" /> Back
					</Button>
					<Button type="submit">
						<IconCalendarPlus aria-hidden="true" /> Create next week with defaults
					</Button>
				</div>
			</form>
		</Card>
	{:else if mode === 'custom'}
		<!-- Step 2 (custom): just the release date & time pickers. -->
		<Card>
			<form method="POST" action="?/createManual" use:enhance class="form">
				<p class="field-hint">
					The whole week opens for claiming at this moment. Every swim you add must be at or after
					this time.
				</p>
				<DateTimeFields
					idPrefix="release"
					dateName="releaseDate"
					timeName="releaseTime"
					dateValue={values?.releaseDate ?? ''}
					timeValue={values?.releaseTime ?? ''}
					dateLabel="Release date"
					timeLabel="Release time"
					dateError={fieldErrors.releaseTime}
					timeError={fieldErrors.releaseTime}
				/>
				<div class="actions-row">
					<Button variant="ghost" onclick={() => (mode = 'choose')}>
						<IconArrowLeft aria-hidden="true" /> Back
					</Button>
					<Button type="submit"><IconPencil aria-hidden="true" /> Create week</Button>
				</div>
			</form>
		</Card>
	{/if}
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

	/* :global because the class is passed into the Card component. */
	:global(.option-card) {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 0.625rem;
	}

	.option-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.5rem;
		height: 2.5rem;
		border-radius: 0.5rem;
		background-color: var(--color-brand-soft);
		color: var(--color-brand);
	}

	.option-icon :global(svg) {
		width: 1.25rem;
		height: 1.25rem;
	}

	.field-hint {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-muted);
	}

	.card-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		color: var(--color-ink);
	}

	.preview summary {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		cursor: pointer;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-brand);
		min-height: 44px;
	}

	.plan-list {
		margin: 0.25rem 0 0;
		padding-left: 1.25rem;
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		font-size: 0.9375rem;
		color: var(--color-text);
	}

	code {
		font-size: 0.8125rem;
		background-color: var(--color-border);
		color: var(--color-muted);
		padding: 0.1rem 0.3rem;
		border-radius: 0.25rem;
	}

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}
</style>
