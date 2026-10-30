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
	Decorative water shimmer layer (styled globally in layout.css). It is a
	fixed, non-interactive overlay (pointer-events: none) that sits above the
	background grid but below all content, so it never blocks clicks or focus.
	aria-hidden + role="presentation" keep it out of the accessibility tree, and
	its animation is disabled under prefers-reduced-motion. Colours come from the
	theme tokens only (Req 10.3).
-->
<div class="water-overlay" aria-hidden="true" role="presentation"></div>

<!--
	App-wide header (Req 12.5). When signed in, it surfaces the member identity
	and a sign-out control; when signed out it offers a subtle sign-in link. The
	page content still renders below via {@render children()} so adding the nav
	does not disturb existing page layouts.

	Sign-out is a POST form (never a GET link) so prefetching or a cross-site link
	cannot log the member out; `use:enhance` submits it without a full reload and
	falls back to a normal POST when JS is unavailable. Colours/fonts come from
	the theme tokens only (Req 10.3) — no hardcoded hex — and the control meets
	the 44x44px touch target (Req 9.2).
-->
<header class="app-header">
	<div class="app-header-inner">
		<a class="app-brand" href="/">UCL Swimming</a>
		{#if data.session}
			<div class="app-session">
				<span class="app-session-name">Signed in as {data.session.displayName}</span>
				{#if data.session.role === 'administrator'}
					<!-- Convenience link for admins; the /admin routes are server-gated
					     (hooks.server.ts + requireAdmin), so this is UX, not the boundary. -->
					<a class="app-admin-link" href="/admin">Admin</a>
				{/if}
				<form method="POST" action="/auth/logout" use:enhance>
					<button class="control app-signout" type="submit">Sign out</button>
				</form>
			</div>
		{:else}
			<a class="app-signin" href="/auth/login">Sign in</a>
		{/if}
	</div>
</header>

{@render children()}

<style>
	/*
	 * Mobile-first app header. Single row that wraps on narrow viewports; every
	 * colour/font comes from the centralized theme tokens (Req 10.3) — no hex or
	 * font literals here. rem spacing so nothing forces horizontal overflow.
	 */
	.app-header {
		background-color: var(--color-surface);
		border-bottom: 1px solid var(--color-accent);
	}

	.app-header-inner {
		width: 100%;
		max-width: 48rem;
		margin-inline: auto;
		padding: 0.5rem 1rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	.app-brand {
		font-weight: 700;
		color: var(--color-accent-alt);
		text-decoration: none;
	}

	.app-session {
		display: flex;
		align-items: center;
		gap: 0.5rem 0.75rem;
		flex-wrap: wrap;
	}

	.app-session-name {
		color: var(--color-text);
		opacity: 0.85;
		font-size: 0.95rem;
	}

	.app-session form {
		margin: 0;
	}

	.app-signout {
		/* Slimmer than a primary control but still a 44px touch target. */
		font-size: 0.95rem;
	}

	.app-signin {
		color: var(--color-accent);
		font-weight: 600;
		text-decoration: none;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
	}

	.app-admin-link {
		color: var(--color-accent);
		font-weight: 600;
		text-decoration: none;
		min-height: 44px;
		display: inline-flex;
		align-items: center;
	}

	.app-admin-link:focus-visible {
		outline: 2px solid var(--color-accent-alt);
		outline-offset: 2px;
	}
</style>
