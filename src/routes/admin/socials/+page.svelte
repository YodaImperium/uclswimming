<!--
	Manage social events (Task 13, Req 8). A create form (title, date,
	description) plus a delete button per social. Create validation errors
	re-render per field with the input retained (Req 8.2). Mobile-first single
	column (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import FormField from '#lib/components/FormField.svelte';
	import Input from '#lib/components/ui/input/input.svelte';
	import Textarea from '#lib/components/ui/textarea/textarea.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';
	import IconTrash from '@tabler/icons-svelte/icons/trash';
	import IconConfetti from '@tabler/icons-svelte/icons/confetti';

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

<main class="page">
	<PageHeader title="Club socials" subtitle="Add socials to show on the home page, or remove old ones." />

	<AdminActions label="Admin shortcuts">
		<Button variant="ghost" href="/admin">Back to events</Button>
	</AdminActions>

	<section aria-labelledby="create-heading" class="section">
		<SectionTitle id="create-heading">Add a social</SectionTitle>

		<Card>
			<form method="POST" action="?/create" use:enhance class="form">
				<FormField id="title" label="Title" error={createErrors.title}>
					<Input
						id="title"
						name="title"
						type="text"
						maxlength={120}
						required
						value={createValues?.title ?? ''}
						aria-invalid={createErrors.title ? 'true' : undefined}
						class="min-h-11 text-sm"
					/>
				</FormField>

				<FormField id="date" label="Date" error={createErrors.date}>
					<Input
						id="date"
						name="date"
						type="date"
						required
						value={createValues?.date ?? ''}
						aria-invalid={createErrors.date ? 'true' : undefined}
						class="min-h-11 text-sm"
					/>
				</FormField>

				<FormField id="description" label="Description" error={createErrors.description}>
					<Textarea
						id="description"
						name="description"
						rows={4}
						maxlength={1000}
						required
						value={createValues?.description ?? ''}
						aria-invalid={createErrors.description ? 'true' : undefined}
						class="min-h-11 text-sm"
					/>
				</FormField>

				<Button type="submit">Add social</Button>
			</form>
		</Card>
	</section>

	<section aria-labelledby="list-heading" class="section">
		<SectionTitle id="list-heading">Existing socials</SectionTitle>

		{#if deleteError}
			<Alert variant="destructive" class="text-sm font-semibold">
				<IconAlertTriangle aria-hidden="true" />
				<AlertTitle>Could not delete</AlertTitle>
				<AlertDescription>{deleteError}</AlertDescription>
			</Alert>
		{/if}

		{#if data.socials.length === 0}
			<EmptyState message="Add one above to announce it on the home page.">
				{#snippet icon()}
					<IconConfetti aria-hidden="true" />
				{/snippet}
			</EmptyState>
		{:else}
			<ul class="card-list" role="list">
				{#each data.socials as social (social.id)}
					<li>
						<Card class="social-card">
							<div class="social-head">
								<p class="social-title">{social.title}</p>
								<p class="social-date">{formatDate(social.date)}</p>
							</div>
							<p class="social-desc">{social.description}</p>
							<form method="POST" action="?/delete" use:enhance class="delete-form">
								<input type="hidden" name="id" value={social.id} />
								<Button variant="danger" type="submit">
									<IconTrash aria-hidden="true" /> Delete
								</Button>
							</form>
						</Card>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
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

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.card-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.social-head {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
	}

	.social-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 600;
		color: var(--color-ink);
	}

	.social-date {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 500;
		color: var(--color-muted);
	}

	.social-desc {
		margin: 0.5rem 0 0;
		font-size: 0.9375rem;
		color: var(--color-text);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
	}

	.delete-form {
		margin: 0.75rem 0 0;
		align-self: flex-start;
	}
</style>
