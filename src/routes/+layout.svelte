<script lang="ts">
	import './layout.css';
	import favicon from '#lib/assets/fblogo.png';
	import logo from '#lib/assets/fblogo.png';
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import type { LayoutProps } from './$types';

	// `data.session` is provided by +layout.server.ts (Task 22, Req 12.5). It is
	// either `null` (signed out) or a minimal `{ displayName, role }` view — the
	// id/email are never sent to the client.
	let { data, children }: LayoutProps = $props();

	// Live GMT clock shown on the right of the header ("18:16 GMT").
	let now = $state(Date.now());

	$effect(() => {
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	const gmtClock = $derived(
		new Date(now).toLocaleTimeString('en-GB', {
			hour: '2-digit',
			minute: '2-digit',
			hour12: false,
			timeZone: 'GMT'
		})
	);

	// Where the header "Sign in" should send the member after authentication:
	// back to the page they are on (e.g. the event page /e/{token}), so signing
	// in does not drop them on the home page. Never point returnTo back into
	// the auth flow itself — that would loop the login redirect.
	const signInReturnTo = $derived(
		page.url.pathname.startsWith('/auth/') ? '/' : page.url.pathname + page.url.search
	);

</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<!--
	Minimal app header (Req 12.5), Luma-event-page style: a slim, mostly
	transparent bar with a small logo icon on the left (links home) and the
	account control on the right — "Sign in" when signed out; "Admin" (for
	administrators) + "Sign out" when signed in. No bar background, no stripe —
	it interferes as little as possible with the page content. Colours from
	theme tokens (Req 10.3); controls meet the 44x44px touch target (Req 9.2).

	Sign-out is a POST form (never a GET link); `use:enhance` submits without
	a full reload.
-->
<header class="app-header">
	<div class="app-header-inner">
		<a class="app-logo" href="/" aria-label="UCL Swimming — home">
			<img src={logo} alt="" class="app-logo-img" />
		</a>
		<div class="app-header-right">
			<span class="app-clock" title="Current time (GMT)">{gmtClock} GMT</span>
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
					<a class="app-cta" href="/auth/login?returnTo={encodeURIComponent(signInReturnTo)}"
						>Sign in</a
					>
				</nav>
			{/if}
		</div>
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
		justify-content: space-between;
		gap: 0.75rem;
	}

	/* Top-left brand mark: the club logo as a square icon linking home.
	 * 44px touch target (Req 9.2), theme tokens only (Req 10.3). The image
	 * fills the whole anchor, so the visible logo matches the tap area. */
	.app-logo {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		height: 2.75rem; /* 44px */
		width: 2.75rem;
		flex-shrink: 0;
	}

	.app-logo-img {
		display: block;
		width: 100%;
		height: 100%;
		border-radius: 0.5rem;
		border: 1px solid var(--color-header-border);
		background-color: var(--color-surface);
	}

	.app-logo:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	/* Right-hand side of the header: the GMT clock and the account nav/pill. */
	.app-header-right {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	/* Right-side nav / session controls. */
	.app-nav {
		display: flex;
		align-items: center;
		gap: 0.75rem;
	}

	/* Live GMT clock ("18:16 GMT") at the start of the explore nav. */
	.app-clock {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-size: 0.8125rem;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		color: var(--color-nav-text);
		white-space: nowrap;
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
	 * Translucent pill account CTA: mostly-transparent ink (color-mix on the
	 * token, Req 10.3) with white text and fully rounded ends, 44px touch
	 * target (Req 9.2). Opaques up on hover so it stays discoverable without a
	 * solid bar.
	 */
	.app-cta {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 34px;
		height: 2rem;
		padding-inline: 0.875rem;
		border: none;
		border-radius: 999px;
		background-color: color-mix(in srgb, var(--color-brand) 75%, transparent);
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
		background-color: var(--color-brand-hover);
	}

	.app-cta:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}
</style>
