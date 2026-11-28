<!--
	DateTimeFields — a labelled date + time pair for admin forms. The date is a
	shadcn Calendar inside a Popover (written to a hidden YYYY-MM-DD input);
	the time is a shadcn NativeSelect of 15-minute slots (a real named select,
	so it submits directly). Values sync from the `dateValue`/`timeValue` props
	(e.g. retained values after a failed submit). Theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { untrack } from 'svelte';
	import { CalendarDate } from '@internationalized/date';
	import FormField from './FormField.svelte';
	import { Popover, PopoverContent, PopoverTrigger } from '#lib/components/ui/popover/index.js';
	import { Calendar } from '#lib/components/ui/calendar/index.js';
	import { NativeSelect, NativeSelectOption } from '#lib/components/ui/native-select/index.js';
	import { buttonVariants } from '#lib/components/ui/button/index.js';
	import { cn } from '#lib/utils.js';
	import IconCalendar from '@tabler/icons-svelte/icons/calendar';

	let {
		idPrefix,
		dateName,
		timeName,
		dateValue = '',
		timeValue = '',
		dateLabel = 'Date',
		timeLabel = 'Time',
		dateError,
		timeError
	}: {
		/** Prefix for the field ids, e.g. "release" -> "release-date"/"release-time". */
		idPrefix: string;
		/** Form field names the server reads. */
		dateName: string;
		timeName: string;
		/** Current values: "YYYY-MM-DD" and "HH:MM". */
		dateValue?: string;
		timeValue?: string;
		dateLabel?: string;
		timeLabel?: string;
		dateError?: string;
		timeError?: string;
	} = $props();

	/** "YYYY-MM-DD" -> CalendarDate (undefined when unparseable). */
	function parseDate(ymd: string): CalendarDate | undefined {
		const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
		if (!m) return undefined;
		try {
			return new CalendarDate(Number(m[1]), Number(m[2]), Number(m[3]));
		} catch {
			return undefined;
		}
	}

	let selected = $state<CalendarDate | undefined>(untrack(() => parseDate(dateValue)));
	let time = $state(untrack(() => timeValue));
	let open = $state(false);

	// Sync from props when they change (retained values after a failed submit);
	// untrack the local state so picking a date does not get overwritten.
	$effect(() => {
		const d = parseDate(dateValue);
		if (d?.toString() !== untrack(() => selected)?.toString()) selected = d;
	});
	$effect(() => {
		if (timeValue !== untrack(() => time)) time = timeValue;
	});

	// Close the popover once a day is picked.
	$effect(() => {
		if (selected) untrack(() => (open = false));
	});

	/** 15-minute time slots for the whole day. */
	const timeOptions = $derived.by(() => {
		const opts = Array.from({ length: 96 }, (_, i) => {
			const h = Math.floor(i / 4);
			const m = (i % 4) * 15;
			return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
		});
		// Always offer the current value, even if it is off-grid.
		if (time && !opts.includes(time)) opts.push(time);
		return opts.sort();
	});

	function formatDisplay(d: CalendarDate): string {
		return d
			.toDate('UTC')
			.toLocaleDateString(undefined, {
				weekday: 'short',
				day: 'numeric',
				month: 'short',
				year: 'numeric',
				timeZone: 'UTC'
			});
	}
</script>

<div class="dt-fields">
	<FormField id="{idPrefix}-date" label={dateLabel} error={dateError}>
		<Popover bind:open>
			<PopoverTrigger
				type="button"
				class={cn(
					buttonVariants({ variant: 'outline' }),
					'min-h-11 w-full justify-start px-4 text-sm font-normal',
					!selected && 'text-muted'
				)}
			>
				<IconCalendar aria-hidden="true" />
				{selected ? formatDisplay(selected) : 'Pick a date'}
			</PopoverTrigger>
			<PopoverContent class="w-auto p-0" align="start">
				<Calendar type="single" bind:value={selected} />
			</PopoverContent>
		</Popover>
		<input
			type="hidden"
			name={dateName}
			value={selected?.toString() ?? ''}
			aria-invalid={dateError ? 'true' : undefined}
		/>
	</FormField>

	<FormField id="{idPrefix}-time" label={timeLabel} error={timeError}>
		<NativeSelect
			id="{idPrefix}-time"
			name={timeName}
			bind:value={time}
			aria-invalid={timeError ? 'true' : undefined}
			class="min-h-11 w-full text-sm"
		>
			{#each timeOptions as t (t)}
				<NativeSelectOption value={t}>{t}</NativeSelectOption>
			{/each}
		</NativeSelect>
	</FormField>
</div>

<style>
	.dt-fields {
		display: flex;
		flex-wrap: wrap;
		gap: 0.875rem;
	}

	.dt-fields > :global(.form-field) {
		flex: 1 1 8rem;
	}
</style>
