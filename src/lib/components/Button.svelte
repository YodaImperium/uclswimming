<!--
	Button — shared admin button: a thin wrapper around the shadcn-svelte
	Button, so every admin action picks up the brand theme automatically
	(`primary` aliases --color-brand in layout.css). The old variants map to
	shadcn variants: primary→default, secondary→secondary, ghost→ghost,
	danger→destructive. The 44px touch target (Req 9.2) is kept via min-h-11.
	Renders as <button> or <a> depending on href. Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import { Button as UiButton, type ButtonVariant } from '#lib/components/ui/button/index.js';
	import { cn } from '#lib/utils.js';

	const variantMap: Record<string, ButtonVariant> = {
		primary: 'default',
		secondary: 'secondary',
		ghost: 'ghost',
		outline: 'outline',
		danger: 'destructive'
	};

	// The shadcn `default` variant hovers at bg-primary/80; the brand theme
	// defines --color-brand-hover as the hover/pressed state (both layout
	// themes set it), so primary buttons hover on that token instead.
	// ghost/outline would hover at bg-muted, but in this theme --color-muted
	// is the muted TEXT token, not a surface — hover them on the brand tint
	// instead. cn() is tailwind-merge based, so these override the variant's
	// hover classes.
	const variantClass: Record<string, string> = {
		primary: 'hover:bg-brand-hover',
		secondary: '',
		ghost: 'hover:bg-brand-soft hover:text-ink',
		outline: 'hover:bg-brand-soft hover:text-ink',
		danger: ''
	};

	let {
		variant = 'primary',
		href,
		type = 'button',
		disabled = false,
		onclick,
		class: className = '',
		children
	}: {
		variant?: 'primary' | 'secondary' | 'ghost' | 'outline' | 'danger';
		href?: string;
		type?: 'button' | 'submit';
		disabled?: boolean;
		onclick?: (e: MouseEvent) => void;
		class?: string;
		children: Snippet;
	} = $props();
</script>

<UiButton
	variant={variantMap[variant]}
	{href}
	{type}
	{disabled}
	{onclick}
	class={cn('min-h-11 px-4 text-sm', variantClass[variant], className)}
>
	{@render children()}
</UiButton>
