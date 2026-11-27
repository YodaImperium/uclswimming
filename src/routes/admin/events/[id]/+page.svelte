<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management) — a small
	dashboard for ONE sign-up week: stat tiles (swims / spots taken / release),
	quick actions, an inline share copy bar, the release time as a display
	with an edit dialog, and a card per swim with its lanes.

	Moving participants between lanes is drag & drop: dragging a row onto
	another lane fills the swim's hidden ?/moveClaim form and submits it.
	"Edit lanes" and "Edit release" open Dialogs (posting ?/replaceLanes and
	?/updateRelease in place). Every hard delete (week, swim, claim)
	requires confirmation in an AlertDialog.

	All admin actions are progressive-enhancement forms via `use:enhance`.
	Mobile-first (Req 9); theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import PageHeader from '#lib/components/PageHeader.svelte';
	import AdminActions from '#lib/components/AdminActions.svelte';
	import Button from '#lib/components/Button.svelte';
	import Card from '#lib/components/Card.svelte';
	import SectionTitle from '#lib/components/SectionTitle.svelte';
	import EmptyState from '#lib/components/EmptyState.svelte';
	import LaneColumn from '#lib/components/LaneColumn.svelte';
	import LaneEditor from '#lib/components/LaneEditor.svelte';
	import ConfirmSubmit from '#lib/components/ConfirmSubmit.svelte';
	import DateTimeFields from '#lib/components/DateTimeFields.svelte';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import InputGroup from '#lib/components/ui/input-group/input-group.svelte';
	import InputGroupInput from '#lib/components/ui/input-group/input-group-input.svelte';
	import InputGroupAddon from '#lib/components/ui/input-group/input-group-addon.svelte';
	import InputGroupButton from '#lib/components/ui/input-group/input-group-button.svelte';
	import {
		Dialog,
		DialogContent,
		DialogDescription,
		DialogHeader,
		DialogTitle,
		DialogTrigger
	} from '#lib/components/ui/dialog/index.js';
	import { buttonVariants } from '#lib/components/ui/button/index.js';
	import { cn } from '#lib/utils.js';
	import IconAlertTriangle from '@tabler/icons-svelte/icons/alert-triangle';
	import IconCircleCheck from '@tabler/icons-svelte/icons/circle-check';
	import IconTrash from '@tabler/icons-svelte/icons/trash';
	import IconEdit from '@tabler/icons-svelte/icons/edit';
	import IconPencil from '@tabler/icons-svelte/icons/pencil';
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconCopy from '@tabler/icons-svelte/icons/copy';
	import IconCheck from '@tabler/icons-svelte/icons/check';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';
	import IconPool from '@tabler/icons-svelte/icons/pool';
	import IconUsers from '@tabler/icons-svelte/icons/users';
	import IconClock from '@tabler/icons-svelte/icons/clock';
	import IconLayoutGrid from '@tabler/icons-svelte/icons/layout-grid';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const conflictMessage = $derived(
		form && 'message' in form && typeof form.message === 'string' ? form.message : null
	);

	const addSwimErrors = $derived(
		form && 'action' in form && form.action === 'addSwim' && form.fieldErrors
			? form.fieldErrors
			: {}
	);
	const addSwimValues = $derived(
		form && 'action' in form && form.action === 'addSwim' && 'values' in form
			? (form.values as { swimDate?: string; swimTime?: string })
			: undefined
	);

	const releaseErrors = $derived(
		form && 'action' in form && form.action === 'updateRelease' && form.fieldErrors
			? form.fieldErrors
			: {}
	);
	const releaseValues = $derived(
		form && 'action' in form && form.action === 'updateRelease' && 'values' in form
			? (form.values as { releaseDate?: string; releaseTime?: string })
			: undefined
	);
	const releaseUpdated = $derived(
		form && 'ok' in form && form.ok === true && 'action' in form && form.action === 'updateRelease'
	);
	/** Current release as YYYY-MM-DD / HH:MM for the date/time picker. */
	const releaseDateValue = $derived(data.week.releaseTime.toISOString().slice(0, 10));
	const releaseTimeValue = $derived(data.week.releaseTime.toISOString().slice(11, 16));

	const displayNameError = $derived(
		form && form.error === 'validation' && 'fieldErrors' in form && form.fieldErrors
			? form.fieldErrors.displayName
			: undefined
	);

	const retainedName = $derived(
		form && form.error === 'validation' && 'displayName' in form && typeof form.displayName === 'string'
			? form.displayName
			: ''
	);

	// --- Ticking clock (client-only, so SSR and first render match) -----------
	let now = $state<number | null>(null);

	$effect(() => {
		now = Date.now();
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	const releaseOpen = $derived(now !== null && data.week.releaseTime.getTime() <= now);

	// --- Week stats -----------------------------------------------------------

	const totalLanes = $derived(data.swims.reduce((s, swim) => s + swim.lanes.length, 0));
	const totalSpots = $derived(
		data.swims.reduce((s, swim) => s + swim.lanes.reduce((ls, l) => ls + l.spotCount, 0), 0)
	);
	const takenSpots = $derived(
		data.swims.reduce(
			(s, swim) =>
				s + swim.lanes.reduce((ls, l) => ls + l.spots.filter((sp) => sp.claimId !== null).length, 0),
			0
		)
	);

	// Badge pill overrides (the lyra badge base is small and square).
	const metaBadgeClass = 'rounded-full h-auto px-2.5 py-1 gap-1.5 text-muted';
	const statusBadgeClass = 'rounded-full h-auto px-3 py-1 font-semibold gap-1.5 tabular-nums';
	const openBadgeClass =
		'bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-surface))] text-success';
	const upcomingBadgeClass = 'bg-brand-soft text-brand';

	// --- Dialogs ---------------------------------------------------------------
	// Which swim's lane editor dialog is open (null = closed).
	let editSwimId = $state<string | null>(null);
	// Release-time edit dialog.
	let releaseDialogOpen = $state(false);

	$effect(() => {
		if (form && 'action' in form && form.action === 'replaceLanes' && 'ok' in form && form.ok) {
			editSwimId = null;
		}
		if (form && 'action' in form && form.action === 'updateRelease' && 'ok' in form && form.ok) {
			releaseDialogOpen = false;
		}
	});

	const laneEditErrors = $derived(
		form && 'action' in form && form.action === 'replaceLanes' && 'fieldErrors' in form
			? (form.fieldErrors as Record<string, string>)
			: {}
	);
	const laneEditRows = $derived(
		form && 'action' in form && form.action === 'replaceLanes' && 'rows' in form
			? (form.rows as { name: string; spotCount: string }[])
			: undefined
	);
	const laneEditSwimId = $derived(
		form && 'action' in form && form.action === 'replaceLanes' && 'swimId' in form
			? (form.swimId as string)
			: null
	);

	// --- Drag & drop move between lanes ------------------------------------
	//
	// On dragstart we stash the claimId in dataTransfer. On drop onto a lane
	// column we fill the swim's hidden ?/moveClaim form and submit it.

	let moveForms: Record<string, HTMLFormElement> = {};

	function handleDragStart(e: DragEvent, claimId: string) {
		if (e.dataTransfer) {
			e.dataTransfer.setData('text/plain', claimId);
			e.dataTransfer.effectAllowed = 'move';
		}
	}

	function handleDropClaim(swimId: string, claimId: string, targetLaneId: string) {
		const moveForm = moveForms[swimId];
		if (!moveForm) return;
		const claimInput = moveForm.querySelector<HTMLInputElement>('input[name="claimId"]');
		const laneInput = moveForm.querySelector<HTMLInputElement>('input[name="targetLaneId"]');
		if (claimInput) claimInput.value = claimId;
		if (laneInput) laneInput.value = targetLaneId;
		moveForm.requestSubmit();
	}

	// --- Inline share link (copy bar like the sign-up page) -------------------

	let copied = $state(false);

	async function copyShareLink() {
		try {
			await navigator.clipboard.writeText(data.shareUrl);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	const shareToken = $derived(data.shareUrl.split('/e/')[1] ?? '');

	// --- Formatting --------------------------------------------------------

	function formatDate(ymd: string): string {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return ymd;
		return d.toLocaleDateString(undefined, {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			timeZone: 'UTC'
		});
	}

	function formatTime(hms: string): string {
		return hms.slice(0, 5);
	}

	/** "YYYY-MM-DD" -> { month: 'NOV', day: '03' } for the swim card's date tile. */
	function dateBlock(ymd: string): { month: string; day: string } {
		const d = new Date(`${ymd}T00:00:00Z`);
		if (isNaN(d.getTime())) return { month: '', day: '' };
		return {
			month: d.toLocaleDateString('en', { month: 'short', timeZone: 'UTC' }).toUpperCase(),
			day: d.toLocaleDateString('en', { day: '2-digit', timeZone: 'UTC' })
		};
	}

	function formatDateTime(d: Date): string {
		if (isNaN(d.getTime())) return '';
		// timeZone: 'UTC' — the release instant is stored as UTC and the edit
		// form's inputs are UTC (toISOString); rendering in the browser's local
		// zone made London (BST) show a time 1h off from what is stored.
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			timeZone: 'UTC'
		});
	}

	/** Compact "5 Jan, 18:00" (UTC). */
	function formatShort(d: Date): string {
		if (isNaN(d.getTime())) return '';
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			hour: '2-digit',
			minute: '2-digit',
			timeZone: 'UTC'
		});
	}

	/** Derive the occupant list for a lane from its spots (occupied only). */
	function laneOccupants(lane: (typeof data.swims)[number]['lanes'][number]) {
		return lane.spots
			.filter((s) => s.occupantDisplay !== null && s.claimId !== null)
			.map((s) => ({
				claimId: s.claimId as string,
				display: s.occupantDisplay as string,
				adminAdded: s.adminAdded
			}));
	}

	/** Occupied spots across one swim (for the swim card's occupancy badge). */
	function swimTaken(swim: (typeof data.swims)[number]): number {
		return swim.lanes.reduce((ls, l) => ls + l.spots.filter((sp) => sp.claimId !== null).length, 0);
	}

	function swimTotal(swim: (typeof data.swims)[number]): number {
		return swim.lanes.reduce((ls, l) => ls + l.spotCount, 0);
	}
</script>

<svelte:head>
	<title>Manage week — Admin</title>
</svelte:head>

<main class="page">
	<PageHeader title="Sign-up week">
		Sign-ups release: {formatDateTime(data.week.releaseTime)}
	</PageHeader>

	<AdminActions label="Week actions">
		<Button variant="ghost" href="/admin">Back to weeks</Button>
		<ConfirmSubmit
			id="delete-week"
			action="?/deleteWeek"
			title="Delete this week?"
			description="This removes all its swims, lanes, spots, and sign-ups. This cannot be undone."
			confirmLabel="Delete week"
		>
			<IconTrash aria-hidden="true" /> Delete week
		</ConfirmSubmit>
	</AdminActions>

	{#if conflictMessage}
		<Alert variant="destructive" class="text-sm">
			<IconAlertTriangle aria-hidden="true" />
			<AlertTitle>Action failed</AlertTitle>
			<AlertDescription>{conflictMessage}</AlertDescription>
		</Alert>
	{/if}

	<!-- Stat tiles: swims, spots taken, release. -->
	<div class="grid grid-cols-1 gap-3 sm:grid-cols-3" aria-label="Week overview">
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconPool />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				<span class="text-2xl leading-none font-bold text-ink tabular-nums"
					>{data.swims.length}</span
				>
				<span class="text-xs font-medium text-muted">swims</span>
			</span>
		</Card>
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconUsers />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				<span class="text-2xl leading-none font-bold text-ink tabular-nums"
					>{takenSpots}<span class="text-base font-semibold text-muted">/{totalSpots}</span></span
				>
				<span class="text-xs font-medium text-muted">spots taken</span>
			</span>
		</Card>
		<Card class="flex-row items-center gap-3.5 p-4">
			<span
				class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
				aria-hidden="true"
			>
				<IconLayoutGrid />
			</span>
			<span class="flex min-w-0 flex-col gap-0.5">
				<span class="text-2xl leading-none font-bold text-ink tabular-nums">{totalLanes}</span>
				<span class="text-xs font-medium text-muted">lanes</span>
			</span>
		</Card>
	</div>

	<!-- Share link: inline copy-paste bar (same pattern as the sign-up page). -->
	{#if data.shareUrl}
		<section aria-labelledby="share-heading" class="section">
			<SectionTitle id="share-heading">Share link</SectionTitle>
			<Card class="flex flex-col gap-3">
				<InputGroup class="h-11 rounded-full border-border bg-surface">
					<InputGroupInput
						readonly
						value={data.shareUrl}
						aria-label="Sign-up link"
						class="text-sm text-muted"
						onclick={(e) => e.currentTarget.select()}
					/>
					<InputGroupAddon align="inline-end">
						<InputGroupButton
							size="icon-sm"
							variant="ghost"
							class="rounded-full"
							onclick={copyShareLink}
							aria-label="Copy sign-up link"
						>
							{#if copied}
								<IconCheck aria-hidden="true" />
							{:else}
								<IconCopy aria-hidden="true" />
							{/if}
						</InputGroupButton>
					</InputGroupAddon>
				</InputGroup>
				<div>
					<Button variant="outline" href="/e/{shareToken}">
						<IconExternalLink aria-hidden="true" /> Open link
					</Button>
				</div>
			</Card>
		</section>
	{/if}

	<!-- Visibility: the release time is displayed; editing happens in a dialog. -->
	<section aria-labelledby="release-heading" class="section">
		<SectionTitle id="release-heading">Visibility</SectionTitle>
		<Card class="flex-row flex-wrap items-center justify-between gap-3 p-4">
			<div class="flex items-center gap-3.5">
				<span
					class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-soft text-brand [&_svg:not([class*='size-'])]:size-5"
					aria-hidden="true"
				>
					<IconClock />
				</span>
				<span class="flex min-w-0 flex-col gap-0.5">
					<span class="text-base leading-tight font-bold text-ink tabular-nums"
						>{formatDateTime(data.week.releaseTime)}</span
					>
					<span class="text-xs font-medium text-muted">sign-ups release</span>
				</span>
				{#if now !== null}
					{#if releaseOpen}
						<Badge class="{statusBadgeClass} {openBadgeClass}">
							<IconCircleCheck aria-hidden="true" />Open now
						</Badge>
					{:else}
						<Badge class="{statusBadgeClass} {upcomingBadgeClass}">
							<IconClock aria-hidden="true" />Upcoming
						</Badge>
					{/if}
				{/if}
			</div>

			<Dialog open={releaseDialogOpen} onOpenChange={(v) => (releaseDialogOpen = v)}>
				<DialogTrigger
					type="button"
					class={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 px-4 text-sm')}
				>
					<IconPencil aria-hidden="true" /> Edit
				</DialogTrigger>
				<DialogContent class="rounded-xl sm:max-w-md">
					<DialogHeader>
						<DialogTitle>Release time</DialogTitle>
						<DialogDescription>
							The whole week opens for sign-ups at this moment. Every swim must be at or after
							it.
						</DialogDescription>
					</DialogHeader>
					{#if releaseUpdated}
						<Alert class="border-success/40 text-sm" role="status">
							<IconCircleCheck aria-hidden="true" />
							<AlertDescription class="font-semibold text-success">
								Release time updated.
							</AlertDescription>
						</Alert>
					{/if}
					<form method="POST" action="?/updateRelease" use:enhance class="flex flex-col gap-4">
						<DateTimeFields
							idPrefix="release"
							dateName="releaseDate"
							timeName="releaseTime"
							dateValue={releaseValues?.releaseDate ?? releaseDateValue}
							timeValue={releaseValues?.releaseTime ?? releaseTimeValue}
							dateLabel="Release date"
							timeLabel="Release time"
							dateError={releaseErrors.releaseTime}
							timeError={releaseErrors.releaseTime}
						/>
						<div class="flex justify-end">
							<Button type="submit">Save release time</Button>
						</div>
					</form>
				</DialogContent>
			</Dialog>
		</Card>
	</section>

	{#if data.swims.length === 0}
		<EmptyState message="No swims yet. Add one below to open it for sign-ups." />
	{:else}
		{#each data.swims as swim (swim.swimId)}
			<section aria-label="{formatDate(swim.swimDate)} at {formatTime(swim.swimTime)}">
				<Card class="gap-4">
					<div class="swim-head">
						<div class="swim-id">
							<span class="date-tile" aria-hidden="true">
								<span class="date-month">{dateBlock(swim.swimDate).month}</span>
								<span class="date-day">{dateBlock(swim.swimDate).day}</span>
							</span>
							<h2 class="swim-title">
								{formatDate(swim.swimDate)}
								<span class="swim-time">· {formatTime(swim.swimTime)}</span>
							</h2>
							<Badge variant="outline" class={metaBadgeClass} aria-label="{swimTaken(swim)} of {swimTotal(swim)} spots taken">
								<IconUsers aria-hidden="true" />{swimTaken(swim)}/{swimTotal(swim)}
							</Badge>
						</div>
						<div class="swim-actions">
							<Dialog
								open={editSwimId === swim.swimId}
								onOpenChange={(v) => (editSwimId = v ? swim.swimId : null)}
							>
								<DialogTrigger
									type="button"
									class={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 px-4 text-sm')}
								>
									<IconEdit aria-hidden="true" /> Edit lanes
								</DialogTrigger>
								<DialogContent class="rounded-xl sm:max-w-lg">
									<DialogHeader>
										<DialogTitle>Edit lanes</DialogTitle>
										<DialogDescription>
											{formatDate(swim.swimDate)} at {formatTime(swim.swimTime)} · 1–20 lanes, each
											1–50 spots. Names must be unique.
										</DialogDescription>
									</DialogHeader>
									{#key form}
										<LaneEditor
											action="?/replaceLanes"
											swimId={swim.swimId}
											lanes={swim.lanes.map((l) => ({ name: l.name, spotCount: l.spotCount }))}
											errorRows={laneEditSwimId === swim.swimId ? laneEditRows : undefined}
											fieldErrors={laneEditSwimId === swim.swimId ? laneEditErrors : {}}
										/>
									{/key}
								</DialogContent>
							</Dialog>
							<ConfirmSubmit
								id="remove-swim-{swim.swimId}"
								action="?/removeSwim"
								hidden={{ swimId: swim.swimId }}
								title="Remove this swim?"
								description="This removes its lanes, spots, and sign-ups. This cannot be undone."
								confirmLabel="Remove swim"
							>
								<IconTrash aria-hidden="true" /> Remove swim
							</ConfirmSubmit>
						</div>
					</div>

					<!-- Hidden move form: drag-and-drop between lanes fills and submits this. -->
					<form
						method="POST"
						action="?/moveClaim"
						use:enhance
						class="hidden-move-form"
						bind:this={moveForms[swim.swimId]}
					>
						<input type="hidden" name="swimId" value={swim.swimId} />
						<input type="hidden" name="claimId" value="" />
						<input type="hidden" name="targetLaneId" value="" />
					</form>

					<p class="move-hint">Drag attendees between lanes to move them.</p>

					{#if swim.lanes.length === 0}
						<EmptyState message="No lanes configured. Use Edit lanes to add some." />
					{:else}
						<div class="lane-grid">
							{#each swim.lanes as lane (lane.laneId)}
								{@const occs = laneOccupants(lane)}
								<LaneColumn
									{lane}
									swimId={swim.swimId}
									weekId={data.week.id}
									availableCount={lane.spotCount - occs.length}
									occupants={occs}
									retainedName={retainedName}
									displayNameError={displayNameError}
									onDragStart={handleDragStart}
									onDropClaim={(claimId, targetLaneId) =>
										handleDropClaim(swim.swimId, claimId, targetLaneId)}
								/>
							{/each}
						</div>
					{/if}
				</Card>
			</section>
		{/each}
	{/if}
	<!-- Add a swim to the week. -->
	<section aria-labelledby="add-swim-heading" class="section">
		<SectionTitle id="add-swim-heading">Add a swim</SectionTitle>
		<Card>
			<form method="POST" action="?/addSwim" use:enhance class="add-swim-form">
				<DateTimeFields
					idPrefix="add-swim"
					dateName="swimDate"
					timeName="swimTime"
					dateValue={addSwimValues?.swimDate ?? ''}
					timeValue={addSwimValues?.swimTime ?? ''}
					dateError={addSwimErrors.swimDate}
					timeError={addSwimErrors.swimTime}
				/>
				<Button type="submit"><IconPlus aria-hidden="true" /> Add swim</Button>
			</form>
		</Card>
	</section>
</main>

<style>
	.page {
		width: 100%;
		max-width: 56rem;
		margin-inline: auto;
		padding: 1.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.add-swim-form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.move-hint {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.swim-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	.swim-id {
		display: flex;
		align-items: center;
		gap: 0.875rem;
		min-width: 0;
		flex-wrap: wrap;
	}

	/* Date tile in the swim card header — same look as the date block on the
	 * admin index week rows. */
	.date-tile {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		width: 3.5rem;
		height: 3.5rem;
		flex-shrink: 0;
		border-radius: 0.5rem;
		background-color: var(--color-brand-soft);
	}

	.date-month {
		font-size: 0.625rem;
		font-weight: 700;
		letter-spacing: 0.08em;
		color: var(--color-brand);
		line-height: 1;
	}

	.date-day {
		font-size: 1.25rem;
		font-weight: 700;
		color: var(--color-ink);
		line-height: 1.2;
		font-variant-numeric: tabular-nums;
	}

	.swim-title {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.swim-time {
		color: var(--color-muted);
		font-weight: 500;
	}

	.swim-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	/*
	 * Lanes stack on mobile; on wide screens two columns give a better
	 * overview of the week's sign-ups at a glance.
	 */
	.lane-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.875rem;
		align-items: start;
	}

	@media (min-width: 48rem) {
		.lane-grid {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}

	.hidden-move-form {
		display: none;
	}
</style>
