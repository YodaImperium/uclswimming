<script lang="ts">
	import { mode } from "mode-watcher";
	import { Toaster as Sonner, type ToasterProps as SonnerProps } from "svelte-sonner";
	import IconLoader from '@tabler/icons-svelte/icons/loader';
	import IconCircleCheck from '@tabler/icons-svelte/icons/circle-check';
	import IconAlertOctagon from '@tabler/icons-svelte/icons/alert-octagon';
	import IconInfoCircle from '@tabler/icons-svelte/icons/info-circle';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';

	let { ...restProps }: SonnerProps = $props();
</script>

<Sonner
	theme={mode.current}
	class="toaster group"
	style="--normal-bg: var(--color-surface); --normal-text: var(--color-text); --normal-border: var(--color-border); --border-radius: var(--radius);"
	toastOptions={{
		classes: {
			toast: "cn-toast",
		},
	}}
	{...restProps}
>
	{#snippet loadingIcon()}
		<IconLoader class="size-4 animate-spin" />
	{/snippet}
	{#snippet successIcon()}
		<IconCircleCheck class="size-4" />
	{/snippet}
	{#snippet errorIcon()}
		<IconAlertOctagon class="size-4" />
	{/snippet}
	{#snippet infoIcon()}
		<IconInfoCircle class="size-4" />
	{/snippet}
	{#snippet warningIcon()}
		<IconAlertTriangle class="size-4" />
	{/snippet}
</Sonner>

<style>
	/*
	 * Club colours only, straight from the @theme tokens in layout.css
	 * (Req 10.3 / design.md): surface fill and hairline border arrive via the
	 * --normal-* vars above; pin the toast shadow and the title/description
	 * text to the app's ink/muted tokens. svelte-sonner hardcodes its own
	 * grays (and a near-white description in dark mode, unreadable on the
	 * light surface), so override them here. Selectors carry extra attributes
	 * to beat the library's dark-theme rules regardless of stylesheet order.
	 * No per-type accent colours — the shadcn component's own look is kept.
	 */
	:global([data-sonner-toaster] [data-sonner-toast][data-styled='true']) {
		box-shadow: var(--shadow-toast);
	}

	:global([data-sonner-toaster] [data-sonner-toast][data-styled='true'] [data-title]) {
		color: var(--color-ink);
		font-weight: 600;
	}

	:global([data-sonner-toaster] [data-sonner-toast][data-styled='true'] [data-description]) {
		color: var(--color-muted);
	}
</style>
