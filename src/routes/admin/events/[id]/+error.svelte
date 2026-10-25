<!--
	Not-found presentation for an unknown event id in the admin management
	subtree (Task 13, Req 6.5). `load` throws error(404, ...) when
	getEventForAdmin returns not_found; SvelteKit renders this for the subtree.
	Mobile-first (Req 9.1) and theme tokens only (Req 10.3 — no hex/font literals).
-->
<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Event not found — Admin</title>
</svelte:head>

<main class="app-container">
	<section class="not-found">
		<h1>Event not found</h1>
		<p class="message">
			{page.error?.message ?? 'This sign-up event could not be found.'}
		</p>
		<a class="control" href="/admin">Back to events</a>
	</section>
</main>

<style>
	.not-found {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1.5rem 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		align-items: flex-start;
	}

	.not-found h1 {
		margin: 0;
		font-size: 1.5rem;
		color: var(--color-accent-alt);
	}

	.message {
		margin: 0;
		color: var(--color-text);
	}
</style>
