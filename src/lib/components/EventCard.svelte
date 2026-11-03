<!--
	EventCard — one sign-up week in the admin index list. Shows the date range,
	swim count, release time, and a Manage link. Clicking the card navigates to
	the management page. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	let {
		title,
		subtitle,
		meta,
		href
	}: {
		title: string;
		subtitle: string;
		meta: string;
		href: string;
	} = $props();
</script>

<a class="event-card" {href}>
	<div class="event-card-main">
		<p class="event-card-title">{title}</p>
		<p class="event-card-sub">{subtitle}</p>
		<p class="event-card-meta">{meta}</p>
	</div>
	<span class="event-card-cta" aria-hidden="true">Manage →</span>
</a>

<style>
	.event-card {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-radius: 0.75rem;
		padding: 1.125rem 1.25rem;
		text-decoration: none;
		color: inherit;
		box-shadow: 0 1px 2px rgb(0 0 0 / 0.04);
		transition: box-shadow 0.15s ease, border-color 0.15s ease;
		min-height: 44px;
	}

	.event-card:hover {
		border-color: var(--color-mistral-primary);
		box-shadow: 0 2px 8px rgb(0 0 0 / 0.08);
	}

	.event-card:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 2px;
	}

	.event-card-main {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
	}

	.event-card-title {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 600;
		color: var(--color-ink);
		letter-spacing: -0.01em;
	}

	.event-card-sub {
		margin: 0;
		font-size: 0.8125rem;
		font-weight: 500;
		color: var(--color-accent-alt);
	}

	.event-card-meta {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-nav-text);
	}

	.event-card-cta {
		flex-shrink: 0;
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-mistral-primary);
		white-space: nowrap;
	}
</style>
