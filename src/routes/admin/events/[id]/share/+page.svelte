<!--
	Share link (Task 13, Req 3.1/3.2/3.5). Displays the full share URL with a
	copy affordance. Mobile-first (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';

	let { data }: { data: PageData } = $props();

	let copied = $state(false);

	async function copyUrl(url: string) {
		try {
			await navigator.clipboard.writeText(url);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}
</script>

<svelte:head>
	<title>Share link — Admin</title>
</svelte:head>

<main class="page">
	<PageHeader title="Share link" subtitle="Distribute this link so members can claim spots." />

	{#if data.ok}
		<AdminActions label="Event actions">
			<Button variant="ghost" href="/admin/events/{data.eventId}">Back to event</Button>
		</AdminActions>

		<Card>
			<label class="share-label" for="share-url">Share URL</label>
			<input id="share-url" type="text" readonly value={data.shareUrl} />

			<div class="actions-row">
				<Button onclick={() => copyUrl(data.shareUrl)}>
					{copied ? 'Copied!' : 'Copy link'}
				</Button>
				<Button variant="ghost" href="/e/{data.token}">Open link</Button>
			</div>
		</Card>
	{:else}
		<Card class="not-found">
			<h2 class="not-found-title">Event not found</h2>
			<p class="not-found-msg">{data.message}</p>
			<Button href="/admin">Back to events</Button>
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

	.share-label {
		display: block;
		font-size: 0.8125rem;
		font-weight: 600;
		color: var(--color-text);
		margin-bottom: 0.35rem;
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
		font-size: 0.875rem;
		overflow-wrap: anywhere;
	}

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
		margin-top: 0.75rem;
	}

	.not-found-title {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 700;
		color: var(--color-danger);
	}

	.not-found-msg {
		margin: 0;
		color: var(--color-nav-text);
		font-size: 0.9375rem;
	}
</style>
