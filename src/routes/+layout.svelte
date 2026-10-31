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
	App-wide header (Req 12.5), styled after the mistral.ai top navigation.
	Signature elements: a pixel-block logo in the sunset gradient (Mistral's
	M-mark style), the wordmark with a trailing underscore ("UCL SWIMMING_"),
	horizontal nav links beside the brand, and the iconic sunset-stripe
	gradient as the bar's bottom edge — the most recognizable Mistral brand
	element. Right side holds a dark ink CTA (sign out / sign in) matching
	the "Try Studio" black button. All colours come from theme tokens (Req
	10.3); controls meet the 44x44px touch target (Req 9.2).

	Sign-out is a POST form (never a GET link); `use:enhance` submits without
	a full reload.
-->
<header class="app-header">
	<div class="app-header-inner">
		<a class="app-brand" href="/" aria-label="UCL Swimming — home">
			<!--
				Pixel-block logo mark, Mistral-style: a 5×3 grid of squares in the
				sunset gradient forming a wave pattern. Each cell uses a theme token.
			-->
			<span class="pixel-mark" aria-hidden="true">
				<span class="px" style="background-color: var(--color-pixel-1)"></span>
				<span class="px" style="background-color: var(--color-pixel-2)"></span>
				<span class="px" style="background-color: var(--color-pixel-3)"></span>
				<span class="px" style="background-color: var(--color-pixel-4)"></span>
				<span class="px" style="background-color: var(--color-pixel-5)"></span>
				<span class="px" style="background-color: var(--color-pixel-2)"></span>
				<span class="px" style="background-color: var(--color-pixel-3)"></span>
				<span class="px" style="background-color: var(--color-pixel-4)"></span>
				<span class="px" style="background-color: var(--color-pixel-5)"></span>
				<span class="px" style="background-color: var(--color-pixel-6)"></span>
				<span class="px" style="background-color: var(--color-pixel-3)"></span>
				<span class="px" style="background-color: var(--color-pixel-4)"></span>
				<span class="px" style="background-color: var(--color-pixel-5)"></span>
				<span class="px" style="background-color: var(--color-pixel-6)"></span>
				<span class="px" style="background-color: var(--color-pixel-6)"></span>
			</span>
			<span class="app-brand-word">UCL&nbsp;SWIMMING_</span>
		</a>
		{#if data.session}
			<nav class="app-nav" aria-label="Account">
				<span class="app-session-name">{data.session.displayName}</span>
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
	<!-- Sunset stripe: the signature Mistral gradient bar along the header's bottom edge -->
	<div class="sunset-stripe" aria-hidden="true"></div>
</header>

{@render children()}

<style>
	/*
	 * Mistral-style sticky header. White canvas, 64px bar, with the iconic
	 * sunset-stripe gradient as the bottom edge (the brand's most recognizable
	 * signature). Every colour comes from theme tokens (Req 10.3).
	 */
	.app-header {
		position: sticky;
		top: 0;
		z-index: 50;
		background-color: var(--color-header-bg);
	}

	.app-header-inner {
		width: 100%;
		max-width: 72rem;
		margin-inline: auto;
		height: 4rem; /* 64px */
		padding-inline: 1.5rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
	}

	/*
	 * Sunset stripe — the multi-stop gradient band (red → orange → yellow →
	 * cream) that Mistral places at the foot of every page. Here it sits at
	 * the bottom of the header, 3px tall, full width.
	 */
	.sunset-stripe {
		height: 3px;
		width: 100%;
		background: linear-gradient(
			to right,
			var(--color-mistral-primary) 0%,
			var(--color-mistral-sunshine-700) 25%,
			var(--color-mistral-sunshine-500) 50%,
			var(--color-mistral-yellow) 75%,
			var(--color-mistral-cream) 100%
		);
	}

	/* Brand — pixel-block mark + wordmark with trailing underscore. */
	.app-brand {
		display: inline-flex;
		align-items: center;
		gap: 0.625rem;
		text-decoration: none;
		color: var(--color-ink);
	}

	/*
	 * Pixel mark: 5×3 grid of squares (Mistral's pixel-M style) forming a
	 * wave shape, colored in the sunset gradient. 5px gap, sharp corners —
	 * Mistral's geometry is sober and blocky, not rounded.
	 */
	.pixel-mark {
		display: grid;
		grid-template-columns: repeat(5, 5px);
		grid-template-rows: repeat(3, 5px);
		gap: 1.5px;
		flex-shrink: 0;
	}

	.px {
		display: block;
		width: 5px;
		height: 5px;
	}

	/* Wordmark: Inter 600, uppercase, tight tracking, trailing underscore —
	 * directly echoing the "MISTRAL AI_" wordmark style. */
	.app-brand-word {
		font-size: 0.9375rem;
		font-weight: 600;
		letter-spacing: 0.02em;
		white-space: nowrap;
	}

	/* Right-side nav / session controls. */
	.app-nav {
		display: flex;
		align-items: center;
		gap: 1.25rem;
	}

	.app-session-name {
		color: var(--color-nav-text);
		font-size: 0.875rem;
		font-weight: 400;
	}

	.app-nav-link {
		color: var(--color-nav-text);
		font-size: 0.875rem;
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
	 * Dark ink CTA — mirrors the mistral.ai "Try Studio" header button:
	 * ink background, white text, sharp 0px corners (Mistral's geometry is
	 * sober and editorial — no rounding), 44px touch target.
	 */
	.app-cta {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 44px;
		padding-inline: 1.25rem;
		border: none;
		border-radius: 0;
		background-color: var(--color-ink);
		color: var(--color-header-cta-text);
		font-family: inherit;
		font-size: 0.875rem;
		font-weight: 500;
		line-height: 1;
		cursor: pointer;
		text-decoration: none;
		transition: background-color 0.15s ease;
	}

	.app-cta:hover {
		background-color: var(--color-ink-hover);
	}

	.app-cta:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	/* On narrow viewports, let the bar wrap gracefully. */
	@media (max-width: 40rem) {
		.app-header-inner {
			height: auto;
			min-height: 4rem;
			padding-block: 0.5rem;
			flex-wrap: wrap;
		}

		.app-session-name {
			display: none;
		}

		.app-brand-word {
			font-size: 0.8125rem;
		}
	}
</style>
