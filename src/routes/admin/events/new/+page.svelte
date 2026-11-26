<!--
	Create a WEEK (Task 4, Req 1). Mobile-first single column (Req 9); colours/
	fonts from theme tokens only (Req 10.3).

	A week carries only the single release time that opens every swim in it at
	once. After creating the week the admin is taken to its management page to
	add swims, so this form asks only for the release date + time.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import FormField from '#lib/components/FormField.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';
	import IconCalendarPlus from '@tabler/icons-svelte/icons/calendar-plus';

	let { data, form }: { data: PageData; form: ActionData } = $props();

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

	{#if plan}
		<Card>
			<form method="POST" action="?/createDefault" use:enhance class="form">
				<h2 class="card-title">Next week (from defaults)</h2>
				<p class="field-hint">
					One click creates the next week from
					<code>src/lib/server/config/week-defaults.ts</code>:
				</p>
				<ul class="plan-list">
					<li>Sign-ups open: <strong>{formatUtc(plan.releaseTime)}</strong></li>
					{#each plan.swims as swim (swim.swimDate + swim.swimTime)}
						<li>Swim: <strong>{swim.swimDate} {swim.swimTime} UTC</strong> (default lanes)</li>
					{/each}
					{#if plan.swims.length === 0}
						<li>No default swims configured.</li>
					{/if}
				</ul>
				{#if defaultsMessage}
					<Alert variant="destructive" class="text-sm">
						<IconAlertTriangle aria-hidden="true" />
						<AlertTitle>Could not create</AlertTitle>
						<AlertDescription>{defaultsMessage}</AlertDescription>
					</Alert>
				{/if}
				<Button type="submit"><IconCalendarPlus aria-hidden="true" /> Create next week with defaults</Button>
			</form>
		</Card>
	{:else if defaultsError}
		<Card>
			<h2 class="card-title">Next week (from defaults)</h2>
			<Alert variant="destructive" class="mt-3 text-sm">
				<IconAlertTriangle aria-hidden="true" />
				<AlertTitle>Defaults invalid</AlertTitle>
				<AlertDescription>The defaults file is invalid: {defaultsError}</AlertDescription>
			</Alert>
		</Card>
	{/if}

	<Card>
		<form method="POST" action="?/createManual" use:enhance class="form">
			<p class="field-hint">
				The whole week opens for claiming at this moment. Every swim you add must be at or
				after this time.
			</p>
			<div class="field-row">
				<FormField id="releaseDate" label="Release date" error={fieldErrors.releaseTime}>
					<Input
						id="releaseDate"
						name="releaseDate"
						type="date"
						required
						value={values?.releaseDate ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
						class="min-h-11 text-sm"
					/>
				</FormField>
				<FormField id="releaseTime" label="Release time" error={fieldErrors.releaseTime}>
					<Input
						id="releaseTime"
						name="releaseTime"
						type="time"
						required
						value={values?.releaseTime ?? ''}
						aria-invalid={fieldErrors.releaseTime ? 'true' : undefined}
						class="min-h-11 text-sm"
					/>
				</FormField>
			</div>
			<Button type="submit"><IconCalendarPlus aria-hidden="true" /> Create week</Button>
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
		color: var(--color-muted);
	}

	.card-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 700;
		color: var(--color-ink);
	}

	.plan-list {
		margin: 0;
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

	.field-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.875rem;
	}

	.field-row > :global(.form-field) {
		flex: 1 1 10rem;
	}
</style>
