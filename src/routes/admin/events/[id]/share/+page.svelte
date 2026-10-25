<!--
	Share link (Task 13, Req 3.1/3.2/3.5). Displays the full share URL (request
	origin + /e/{token}) with a copy affordance. If the event does not exist the
	not-found message from the service is shown (Req 3.5). Mobile-first (Req 9);
	colours/fonts from theme tokens only (Req 10.3) — no hex/font literals.
-->
<script lang="ts">
	import type { PageData } from './$types';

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

<main class="app-container">
	<header class="admin-header">
		<h1>Share link</h1>
		<p class="tagline">Distribute this link so members can claim spots.</p>
	</header>

	{#if data.ok}
		<nav class="admin-actions" aria-label="Event actions">
			<a class="control control-secondary" href={`/admin/events/${data.eventId}`}>
				Back to event
			</a>
		</nav>

		<section class="share-card">
			<label for="share-url">Share URL</label>
			<input id="share-url" type="text" readonly value={data.shareUrl} />

			<div class="actions-row">
				<button type="button" class="control" onclick={() => copyUrl(data.shareUrl)}>
					{copied ? 'Copied!' : 'Copy link'}
				</button>
				<a class="control control-ghost" href={`/e/${data.token}`}>Open link</a>
			</div>
		</section>
	{:else}
		<section class="not-found">
			<h2>Event not found</h2>
			<p class="message">{data.message}</p>
			<a class="control" href="/admin">Back to events</a>
		</section>
	{/if}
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

	.share-card {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.share-card label {
		font-weight: 600;
		color: var(--color-text);
	}

	.share-card input {
		width: 100%;
		overflow-wrap: anywhere;
	}

	.actions-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.not-found {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-danger);
		border-radius: 0.5rem;
		padding: 1.5rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		align-items: flex-start;
	}

	.not-found h2 {
		margin: 0;
		font-size: 1.25rem;
		color: var(--color-accent-alt);
	}

	.message {
		margin: 0;
		color: var(--color-text);
	}
</style>
