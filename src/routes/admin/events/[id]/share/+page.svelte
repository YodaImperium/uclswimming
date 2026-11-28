<!--
	Share link (Task 13, Req 3.1/3.2/3.5). Displays the full share URL in a
	shadcn input-group with a copy button (same pattern as the sign-up page's
	share bar). Mobile-first (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import { Label } from '#lib/components/ui/label/index.js';
	import InputGroup from '#lib/components/ui/input-group/input-group.svelte';
	import InputGroupInput from '#lib/components/ui/input-group/input-group-input.svelte';
	import InputGroupAddon from '#lib/components/ui/input-group/input-group-addon.svelte';
	import InputGroupButton from '#lib/components/ui/input-group/input-group-button.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import IconCopy from '@tabler/icons-svelte/icons/copy';
	import IconCheck from '@tabler/icons-svelte/icons/check';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';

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

		<Card class="flex flex-col gap-3">
			<Label for="share-url" class="text-sm font-semibold text-text">Share URL</Label>
			<InputGroup class="rounded-full border-border bg-surface h-11">
				<InputGroupInput
					id="share-url"
					readonly
					value={data.shareUrl}
					aria-label="Share URL"
					class="text-sm text-muted"
					onclick={(e) => e.currentTarget.select()}
				/>
				<InputGroupAddon align="inline-end">
					<InputGroupButton
						size="icon-sm"
						variant="ghost"
						class="rounded-full"
						onclick={() => copyUrl(data.shareUrl)}
						aria-label="Copy share link"
					>
						{#if copied}
							<IconCheck aria-hidden="true" />
						{:else}
							<IconCopy aria-hidden="true" />
						{/if}
					</InputGroupButton>
				</InputGroupAddon>
			</InputGroup>

			<div class="actions-row">
				<Button onclick={() => copyUrl(data.shareUrl)}>
					{#if copied}
						<IconCheck aria-hidden="true" /> Copied!
					{:else}
						<IconCopy aria-hidden="true" /> Copy link
					{/if}
				</Button>
				<Button variant="ghost" href="/e/{data.token}">
					<IconExternalLink aria-hidden="true" /> Open link
				</Button>
			</div>
		</Card>
	{:else}
		<Alert variant="destructive" class="text-sm">
			<IconAlertTriangle aria-hidden="true" />
			<AlertTitle>Event not found</AlertTitle>
			<AlertDescription>{data.message}</AlertDescription>
		</Alert>
		<Button href="/admin">Back to events</Button>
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

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.625rem;
	}
</style>
