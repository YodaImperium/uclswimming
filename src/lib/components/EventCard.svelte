<!--
	EventCard — one sign-up week in a week list, built on the shadcn-svelte
	Item. With `href` the whole row is a link (the `child` snippet puts the
	item classes on the <a>); without it the row renders as a static <div>.
	Left: a brand-soft date block for the first swim day (or a calendar icon
	when the week has no swims yet). Middle: title, optional description,
	optional badges. Right: a chevron on links only. Theme tokens only
	(Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		Item,
		ItemActions,
		ItemContent,
		ItemDescription,
		ItemMedia,
		ItemTitle
	} from '#lib/components/ui/item/index.js';
	import IconChevronRight from '@tabler/icons-svelte/icons/chevron-right';
	import IconCalendarOff from '@tabler/icons-svelte/icons/calendar-off';
	import { cn } from '#lib/utils.js';

	let {
		title,
		href,
		date = null,
		description,
		badges,
		class: className = ''
	}: {
		title: string;
		/** Whole-row link target; omitted renders a static (non-link) card. */
		href?: string;
		/** First swim day as a { month, day } block, or null for no swims yet. */
		date?: { month: string; day: string } | null;
		description?: string;
		badges?: Snippet;
		class?: string;
	} = $props();
</script>

<Item
	variant="outline"
	class={cn('rounded-xl gap-3.5 px-4 py-3.5 [a]:hover:bg-brand-soft', className)}
>
	{#snippet child({ props })}
		<svelte:element this={href ? 'a' : 'div'} {...props} {href}>
			<ItemMedia>
				{#if date}
					<span
						class="flex size-14 shrink-0 flex-col items-center justify-center rounded-lg bg-brand-soft"
						aria-hidden="true"
					>
						<span class="text-[0.625rem] leading-none font-bold tracking-[0.08em] text-brand"
							>{date.month}</span
						>
						<span class="text-xl leading-[1.2] font-bold text-ink tabular-nums">{date.day}</span>
					</span>
				{:else}
					<span
						class="flex size-14 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-6"
						aria-hidden="true"
					>
						<IconCalendarOff />
					</span>
				{/if}
			</ItemMedia>
			<ItemContent class="gap-0.5">
				<ItemTitle class="text-base font-semibold text-ink">{title}</ItemTitle>
				{#if description}
					<ItemDescription class="text-sm">{description}</ItemDescription>
				{/if}
				{#if badges}
					<div class="mt-1.5 flex flex-wrap gap-1.5">
						{@render badges()}
					</div>
				{/if}
			</ItemContent>
			{#if href}
				<ItemActions>
					<IconChevronRight class="size-5 text-muted" aria-hidden="true" />
				</ItemActions>
			{/if}
		</svelte:element>
	{/snippet}
</Item>
