<!--
	EmptyState — a quiet placeholder shown when a list has no items, built on
	the shadcn-svelte Empty components. `message` is the body text (and the
	title when no explicit `title` is given); `icon` and `action` snippets
	customize the media tile and a call-to-action below. Theme tokens only
	(Req 10.3).
-->
<script lang="ts">
	import type { Snippet } from 'svelte';
	import {
		Empty,
		EmptyContent,
		EmptyDescription,
		EmptyHeader,
		EmptyMedia,
		EmptyTitle
	} from '#lib/components/ui/empty/index.js';
	import IconInbox from '@tabler/icons-svelte/icons/inbox';

	let {
		message,
		title,
		icon,
		action
	}: {
		message: string;
		title?: string;
		icon?: Snippet;
		action?: Snippet;
	} = $props();
</script>

<Empty class="rounded-xl border border-dashed bg-surface p-8">
	<EmptyHeader>
		<EmptyMedia
			variant="icon"
			class="size-10 rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
		>
			{#if icon}
				{@render icon()}
			{:else}
				<IconInbox aria-hidden="true" />
			{/if}
		</EmptyMedia>
		<EmptyTitle class="text-base">{title ?? message}</EmptyTitle>
		{#if title}
			<EmptyDescription class="text-sm">{message}</EmptyDescription>
		{/if}
	</EmptyHeader>
	{#if action}
		<EmptyContent>
			{@render action()}
		</EmptyContent>
	{/if}
</Empty>
