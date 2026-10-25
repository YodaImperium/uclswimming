<!--
	Not-found presentation for an unknown share token (Task 11, Requirement 3.4).

	`load` in +page.server.ts throws `error(404, ...)` when a token does not
	resolve to a signup event; SvelteKit renders this component for that subtree.
	Mobile-first single column (Req 9.1) and theme tokens only (Req 10.1/10.3 —
	no hex or font literals).
-->
<script lang="ts">
	import { page } from '$app/state';
</script>

<svelte:head>
	<title>Sign-up not found — UCL Swimming</title>
</svelte:head>

<main class="app-container">
	<section class="not-found">
		<h1>Sign-up not found</h1>
		<p class="message">
			{page.error?.message ?? 'This sign-up link could not be found.'}
		</p>
		<a class="control" href="/">Back to home</a>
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
