<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management).
	Shows the inline share link (copy bar, like the sign-up page), the week's
	release time, an "add swim" form, and a card per swim with its lanes.

	Navigation away is replaced by popups: "Edit lanes" opens a Dialog with
	the lane editor (posts to ?/replaceLanes in place); the share link is an
	inline copy-paste bar. Every hard delete (week, swim, claim) requires
	confirmation in an AlertDialog. Moving members between lanes via drag &
	drop is OFF by default (better overview) and enabled with the "Move
	members" switch; dropping a row onto another lane fills the swim's hidden
	?/moveClaim form and submits it.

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
	import { Alert, AlertDescription, AlertTitle } from '#lib/components/ui/alert/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import { Label } from '#lib/components/ui/label/index.js';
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
	import IconPlus from '@tabler/icons-svelte/icons/plus';
	import IconCopy from '@tabler/icons-svelte/icons/copy';
	import IconCheck from '@tabler/icons-svelte/icons/check';
	import IconExternalLink from '@tabler/icons-svelte/icons/external-link';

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

	// --- Edit-lanes dialog ---------------------------------------------------
	// Which swim's lane editor dialog is open (null = closed). On a successful
	// ?/replaceLanes the dialog closes.
	let editSwimId = $state<string | null>(null);

	$effect(() => {
		if (form && 'action' in form && form.action === 'replaceLanes' && 'ok' in form && form.ok) {
			editSwimId = null;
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

	// --- Move mode (drag & drop between lanes) --------------------------------
	// OFF by default so the week reads as an overview; the switch enables the
	// draggable rows + drop zones.
	let moveMode = $state(false);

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
		<div class="move-toggle">
			<Switch id="move-mode" bind:checked={moveMode} aria-label="Enable moving members between lanes" />
			<Label for="move-mode" class="cursor-pointer text-sm font-medium text-text">
				Move members
			</Label>
		</div>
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

	<!-- Edit when sign-ups open for this week. -->
	<section aria-labelledby="release-heading" class="section">
		<SectionTitle id="release-heading">Visibility</SectionTitle>
		<Card>
			<p class="field-hint">
				Current release: <strong>{formatDateTime(data.week.releaseTime)}</strong>.
			</p>
			{#if releaseUpdated}
				<Alert class="border-success/40 text-sm text-success" role="status">
					<IconCircleCheck aria-hidden="true" />
					<AlertDescription class="font-semibold text-success">
						Release time updated.
					</AlertDescription>
				</Alert>
			{/if}
			<form method="POST" action="?/updateRelease" use:enhance class="add-swim-form">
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
				<Button type="submit">Save release time</Button>
			</form>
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

					{#if moveMode}
						<p class="move-hint">Drag attendees between lanes to move them.</p>
					{/if}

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
									dragEnabled={moveMode}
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

	.field-hint {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-muted);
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

	.move-toggle {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 44px;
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
	 * Lanes stack vertically (one below another) on every screen size. The
	 * attendee list INSIDE each lane splits into two columns on wide screens
	 * (see LaneColumn), so a lane with many sign-ups stays compact.
	 */
	.lane-grid {
		display: grid;
		grid-template-columns: 1fr;
		gap: 0.875rem;
		align-items: start;
	}

	.hidden-move-form {
		display: none;
	}
</style>
