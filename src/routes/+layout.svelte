<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/favicon.svg';
	import { enhance } from '$app/forms';
	import type { LayoutProps } from './$types';

	// `data.session` is provided by +layout.server.ts (Task 22, Req 12.5). It is
	// either `null` (signed out) or a minimal `{ displayName, role }` view — the
	// id/email are never sent to the client.
	let { data, children }: LayoutProps = $props();
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<!--
	Minimal app header (Req 12.5), Luma-event-page style: a slim, mostly
	transparent bar whose only content is a small account control on the right —
	"Sign in" when signed out; "Admin" (for administrators) + "Sign out" when
	signed in. No brand block, no stripe — it interferes as little as possible
	with the page content. Colours from theme tokens (Req 10.3); controls meet
	the 44x44px touch target (Req 9.2).

	Sign-out is a POST form (never a GET link); `use:enhance` submits without
	a full reload.
-->
<header class="app-header">
	<div class="app-header-inner">
		{#if data.session}
			<nav class="app-nav" aria-label="Account">
				{#if data.session.role === 'administrator'}
					<!-- Convenience link for admins; /admin routes are server-gated
					     (hooks.server.ts + requireAdmin), so this is UX, not the boundary. -->
					<a class="app-nav-link" href="/admin">Admin</a>
				{/if}
				<form method="POST" action="/auth/logout" use:enhance>
					<button class="app-cta" type="submit">Sign out</button>
				</form>
			</nav>
		{:else}
			<nav class="app-nav" aria-label="Account">
				<a class="app-cta" href="/auth/login">Sign in</a>
			</nav>
		{/if}
	</div>
</header>

{@render children()}

<style>
	/*
	 * Fully transparent header: literally only the account buttons, floating
	 * top-right over the page — no bar background, no blur, no border, no
	 * shadow. Theme tokens only (Req 10.3).
	 */
	.app-header {
		position: sticky;
		top: 0;
		z-index: 50;
		background-color: transparent;
	}

	.app-header-inner {
		width: 100%;
		max-width: 72rem;
		margin-inline: auto;
		height: 3rem; /* slim 48px bar */
		padding-inline: 1rem;
		display: flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.75rem;
	}

	/* Right-side nav / session controls. */
	.app-nav {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	.app-nav-link {
		color: var(--color-nav-text);
		font-size: 0.8125rem;
		font-weight: 500;
		text-decoration: none;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
		transition: color 0.15s ease;
	}

	.app-nav-link:hover {
		color: var(--color-nav-text-hover);
	}

	.app-nav-link:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	.app-nav form {
		margin: 0;
	}

	/*
	 * Translucent account CTA: mostly-transparent ink (color-mix on the token,
	 * Req 10.3) with white text, sharp 0px corners, 44px touch target (Req
	 * 9.2). Opaques up on hover so it stays discoverable without a solid bar.
	 */
	.app-cta {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		height: 2rem;
		padding-inline: 0.75rem;
		border: none;
		border-radius: 0;
		background-color: color-mix(in srgb, var(--color-ink) 78%, transparent);
		color: var(--color-header-cta-text);
		font-family: inherit;
		font-size: 0.75rem;
		font-weight: 500;
		line-height: 1;
		cursor: pointer;
		text-decoration: none;
		transition: background-color 0.15s ease;
	}

	.app-cta:hover {
		background-color: var(--color-ink);
	}

	.app-cta:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}
</style>
