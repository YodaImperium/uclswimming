<!--
	ConfirmSubmit — a destructive form action that requires confirmation in a
	shadcn AlertDialog before submitting (replaces window.confirm). The
	trigger looks like a danger button; the dialog's action button submits the
	wrapping form via the HTML `form` attribute (dialog content is portaled, so
	it is not physically inside the form). `id` must be unique per instance —
	it becomes the form id used for that association.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { Snippet } from 'svelte';
	import {
		AlertDialog,
		AlertDialogAction,
		AlertDialogCancel,
		AlertDialogContent,
		AlertDialogDescription,
		AlertDialogFooter,
		AlertDialogHeader,
		AlertDialogTitle,
		AlertDialogTrigger
	} from '#lib/components/ui/alert-dialog/index.js';
	import { buttonVariants } from '#lib/components/ui/button/index.js';
	import { cn } from '#lib/utils.js';

	let {
		id,
		action,
		hidden = {},
		title,
		description,
		confirmLabel = 'Delete',
		triggerClass = '',
		children
	}: {
		/** Unique id for the wrapping form (dialog action submits via form={id}). */
		id: string;
		/** Form action URL, e.g. "?/deleteWeek". */
		action: string;
		/** Hidden inputs submitted with the form, e.g. { swimId }. */
		hidden?: Record<string, string>;
		title: string;
		description: string;
		confirmLabel?: string;
		/** Extra classes for the trigger button (defaults to a danger button). */
		triggerClass?: string;
		children: Snippet;
	} = $props();

	let open = $state(false);
</script>

<form method="POST" {action} use:enhance id={id} class="contents">
	{#each Object.entries(hidden) as [name, value] (name)}
		<input type="hidden" {name} {value} />
	{/each}

	<AlertDialog bind:open>
		<AlertDialogTrigger
			type="button"
			class={cn(buttonVariants({ variant: 'destructive' }), 'min-h-11 px-4 text-sm', triggerClass)}
		>
			{@render children()}
		</AlertDialogTrigger>
		<AlertDialogContent>
			<AlertDialogHeader>
				<AlertDialogTitle>{title}</AlertDialogTitle>
				<AlertDialogDescription>{description}</AlertDialogDescription>
			</AlertDialogHeader>
			<AlertDialogFooter>
				<AlertDialogCancel>Cancel</AlertDialogCancel>
				<AlertDialogAction type="submit" form={id} variant="destructive" class="min-h-11 px-4 text-sm">
					{confirmLabel}
				</AlertDialogAction>
			</AlertDialogFooter>
		</AlertDialogContent>
	</AlertDialog>
</form>
