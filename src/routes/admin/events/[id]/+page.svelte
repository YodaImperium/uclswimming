<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management).

	Compact layout: a single metadata card at the top holds the release time
	(with an Edit dialog) and the sign-up link (copy pill + open); the actions
	row carries Back / Add swim (dialog with the date & time pickers) / Delete
	week (AlertDialog confirmation). Below, one card per swim with its lanes.

	Moving participants between lanes is drag & drop: dragging a row onto
	another lane fills the swim's hidden ?/moveClaim form and submits it.
	Hard deletes (week, swim, claim) all require AlertDialog confirmation.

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
	import LocationFields from '#lib/components/LocationFields.svelte';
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
	import IconClock from '@tabler/icons-svelte/icons/clock';
	import IconLink from '@tabler/icons-svelte/icons/link';
	import IconUsers from '@tabler/icons-svelte/icons/users';
	import IconMapPin from '@tabler/icons-svelte/icons/map-pin';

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
			? (form.values as {
					swimDate?: string;
					swimTime?: string;
					locationName?: string;
					locationAddress?: string;
					locationLat?: string;
					locationLng?: string;
			  })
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

	// --- Week summary (compact, in the header subtitle) -----------------------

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
	const subtitle = $derived(
		`${data.swims.length} ${data.swims.length === 1 ? 'swim' : 'swims'} · ${takenSpots}/${totalSpots} spots taken`
	);

	// Badge pill overrides (the lyra badge base is small and square).
	const metaBadgeClass = 'rounded-full h-auto px-2.5 py-1 gap-1.5 text-muted';
	const statusBadgeClass = 'rounded-full h-auto px-3 py-1 font-semibold gap-1.5 tabular-nums';
	const openBadgeClass =
		'bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-surface))] text-success';
	const upcomingBadgeClass = 'bg-brand-soft text-brand';

	// --- Dialogs ---------------------------------------------------------------
	// Release-time edit, add-swim, per-swim lane editor, and per-swim location
	// editor. Successful actions close their dialog.
	let releaseDialogOpen = $state(false);
	let addSwimDialogOpen = $state(false);
	let editSwimId = $state<string | null>(null);
	let editLocationSwimId = $state<string | null>(null);

	$effect(() => {
		if (!form || !('action' in form) || !('ok' in form) || !form.ok) return;
		if (form.action === 'replaceLanes') editSwimId = null;
		if (form.action === 'updateRelease') releaseDialogOpen = false;
		if (form.action === 'addSwim') addSwimDialogOpen = false;
		if (form.action === 'updateSwimLocation') editLocationSwimId = null;
	});

	// Retained location-field values + errors after a failed ?/updateSwimLocation.
	const locationEditErrors = $derived(
		form && 'action' in form && form.action === 'updateSwimLocation' && 'fieldErrors' in form
			? (form.fieldErrors as Record<string, string>)
			: {}
	);
	const locationEditValues = $derived(
		form && 'action' in form && form.action === 'updateSwimLocation' && 'values' in form
			? (form.values as {
					locationName?: string;
					locationAddress?: string;
					locationLat?: string;
					locationLng?: string;
			  })
			: undefined
	);
	const locationEditSwimId = $derived(
		form && 'action' in form && form.action === 'updateSwimLocation' && 'swimId' in form
			? (form.swimId as string)
			: null
	);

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
	// column we fill the swim's hidden ?/moveClaim form and submits it.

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

	// --- Share link (compact copy pill in the metadata card) -------------------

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
	<PageHeader title="Sign-up week" subtitle={subtitle} />

	<!-- Compact metadata card: release (with edit dialog) and link side by side. -->
	<section aria-label="Week details">
		<Card class="gap-0 p-0">
			<div class="meta-grid">
				<div class="meta-cell">
					<span class="meta-icon" aria-hidden="true"><IconClock /></span>
					<span class="meta-text">
						<!-- Badge sits on the label row so it never pushes the Edit
						     button to a second line (keeps both meta columns aligned). -->
						<span class="meta-label-row">
							<span class="meta-label">Sign-ups release</span>
							{#if now !== null}
								{#if releaseOpen}
									<Badge class="{statusBadgeClass} {openBadgeClass}">
										<IconCircleCheck aria-hidden="true" />Open now
									</Badge>
								{:else}
									<Badge class="{statusBadgeClass} {upcomingBadgeClass}">
										<IconClock aria-hidden="true" />Opens {formatShort(data.week.releaseTime)}
									</Badge>
								{/if}
							{/if}
						</span>
						<span class="meta-value">{formatDateTime(data.week.releaseTime)}</span>
					</span>
					<span class="meta-action">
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
					</span>
				</div>

				{#if data.shareUrl}
					<div class="meta-cell">
						<span class="meta-icon" aria-hidden="true"><IconLink /></span>
						<span class="meta-text min-w-0 flex-1">
							<span class="meta-label">Sign-up link</span>
							<!-- Standard link pill: truncated URL with copy + open buttons
							     right inside the field. -->
							<InputGroup class="mt-1 h-10 w-full rounded-full border-border bg-surface">
								<InputGroupInput
									readonly
									value={data.shareUrl}
									title={data.shareUrl}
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
									<a
										href="/e/{shareToken}"
										class={cn(buttonVariants({ variant: 'ghost', size: 'icon-sm' }), 'rounded-full')}
										aria-label="Open the sign-up link"
									>
										<IconExternalLink aria-hidden="true" />
									</a>
								</InputGroupAddon>
							</InputGroup>
						</span>
					</div>
				{/if}
			</div>
		</Card>
	</section>

	<AdminActions label="Week actions">
		<Button variant="ghost" href="/admin">Back to weeks</Button>
		<Dialog open={addSwimDialogOpen} onOpenChange={(v) => (addSwimDialogOpen = v)}>
			<DialogTrigger
				type="button"
				class={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 px-4 text-sm')}
			>
				<IconPlus aria-hidden="true" /> Add swim
			</DialogTrigger>
			<DialogContent class="rounded-xl sm:max-w-md">
				<DialogHeader>
					<DialogTitle>Add a swim</DialogTitle>
					<DialogDescription>
						The swim must be at or after the week's release time.
					</DialogDescription>
				</DialogHeader>
				<form method="POST" action="?/addSwim" use:enhance class="flex flex-col gap-4">
					{#key form}
						<DateTimeFields
							idPrefix="add-swim"
							dateName="swimDate"
							timeName="swimTime"
							dateValue={addSwimValues?.swimDate ?? ''}
							timeValue={addSwimValues?.swimTime ?? ''}
							dateError={addSwimErrors.swimDate}
							timeError={addSwimErrors.swimTime}
						/>
						<details class="location-optional">
							<summary><IconMapPin aria-hidden="true" /> Location (optional)</summary>
							<LocationFields
								idPrefix="add-swim-loc"
								locations={data.locations}
								values={addSwimValues
									? {
											name: addSwimValues.locationName ?? '',
											address: addSwimValues.locationAddress ?? '',
											lat: addSwimValues.locationLat ?? '',
											lng: addSwimValues.locationLng ?? ''
										}
									: undefined}
								errors={addSwimErrors}
							/>
						</details>
					{/key}
					<div class="flex justify-end">
						<Button type="submit"><IconPlus aria-hidden="true" /> Add swim</Button>
					</div>
				</form>
			</DialogContent>
		</Dialog>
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

	<section aria-labelledby="swims-heading" class="section">
		<SectionTitle id="swims-heading">Swims</SectionTitle>

		{#if data.swims.length === 0}
			<EmptyState message="No swims yet. Use Add swim above to open one for sign-ups." />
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
								{#if swim.location}
									<span class="swim-location">
										<IconMapPin aria-hidden="true" /> {swim.location.name}
									</span>
								{:else}
									<span class="swim-location swim-location-empty">No location set</span>
								{/if}
								<Badge
									variant="outline"
									class={metaBadgeClass}
									aria-label="{swimTaken(swim)} of {swimTotal(swim)} spots taken"
								>
									<IconUsers aria-hidden="true" />{swimTaken(swim)}/{swimTotal(swim)}
								</Badge>
							</div>
							<div class="swim-actions">
								<Dialog
									open={editLocationSwimId === swim.swimId}
									onOpenChange={(v) => (editLocationSwimId = v ? swim.swimId : null)}
								>
									<DialogTrigger
										type="button"
										class={cn(buttonVariants({ variant: 'outline' }), 'min-h-11 px-4 text-sm')}
									>
										<IconMapPin aria-hidden="true" /> Location
									</DialogTrigger>
									<DialogContent class="rounded-xl sm:max-w-md">
										<DialogHeader>
											<DialogTitle>Swim location</DialogTitle>
											<DialogDescription>
												{formatDate(swim.swimDate)} at {formatTime(swim.swimTime)} — where this swim
												takes place. Shown on the sign-up page with a map. A location name matches
												an existing saved location (ignoring case/spacing) and updates it.
											</DialogDescription>
										</DialogHeader>
										{#key form}
											<form
												method="POST"
												action="?/updateSwimLocation"
												use:enhance
												class="flex flex-col gap-4"
											>
												<input type="hidden" name="swimId" value={swim.swimId} />
												<LocationFields
													idPrefix="loc-{swim.swimId}"
													locations={data.locations}
													values={locationEditSwimId === swim.swimId && locationEditValues
														? {
																name: locationEditValues.locationName ?? '',
																address: locationEditValues.locationAddress ?? '',
																lat: locationEditValues.locationLat ?? '',
																lng: locationEditValues.locationLng ?? ''
															}
														: swim.location
															? {
																	name: swim.location.name,
																	address: swim.location.address,
																	lat: String(swim.location.lat),
																	lng: String(swim.location.lng)
																}
															: undefined}
													errors={locationEditSwimId === swim.swimId
														? locationEditErrors
														: {}}
												/>
												<div class="flex justify-end">
													<Button type="submit">Save location</Button>
												</div>
											</form>
										{/key}
									</DialogContent>
								</Dialog>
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
												{formatDate(swim.swimDate)} at {formatTime(swim.swimTime)} · 1–20 lanes,
												each 1–50 spots. Names must be unique.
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

	/* Metadata card: two cells side by side on wider screens, stacked (with a
	 * hairline between) on mobile. */
	.meta-grid {
		display: grid;
		grid-template-columns: 1fr;
	}

	@media (min-width: 40rem) {
		.meta-grid {
			grid-template-columns: 1fr 1fr;
		}
	}

	.meta-cell {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem 0.875rem;
		padding: 0.875rem 1.25rem;
		min-width: 0;
	}

	.meta-cell + .meta-cell {
		border-top: 1px solid var(--color-border);
	}

	@media (min-width: 40rem) {
		.meta-cell + .meta-cell {
			border-top: 0;
			border-left: 1px solid var(--color-border);
		}
	}

	.meta-icon {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		flex-shrink: 0;
		border-radius: 0.5rem;
		background-color: var(--color-brand-soft);
		color: var(--color-brand);
	}

	.meta-icon :global(svg) {
		width: 1.125rem;
		height: 1.125rem;
	}

	.meta-text {
		display: flex;
		flex-direction: column;
		gap: 0.125rem;
		min-width: 0;
	}

	.meta-label-row {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.5rem;
	}

	.meta-label {
		font-size: 0.75rem;
		font-weight: 500;
		color: var(--color-muted);
	}

	.meta-value {
		font-size: 0.9375rem;
		font-weight: 600;
		color: var(--color-ink);
		font-variant-numeric: tabular-nums;
	}

	.meta-action {
		margin-left: auto;
		display: flex;
		align-items: center;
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

	/* The swim's venue next to its title (map-pin + name). */
	.swim-location {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.8125rem;
		font-weight: 500;
		color: var(--color-muted);
		min-width: 0;
	}

	.swim-location :global(svg) {
		width: 0.875rem;
		height: 0.875rem;
		flex-shrink: 0;
		color: var(--color-brand);
	}

	.swim-location-empty {
		font-style: italic;
	}

	/* Optional location section inside the add-swim dialog. */
	.location-optional summary {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		cursor: pointer;
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-brand);
		min-height: 44px;
	}

	.location-optional summary :global(svg) {
		width: 1rem;
		height: 1rem;
	}

	.location-optional[open] summary {
		margin-bottom: 0.75rem;
	}

	.swim-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	/*
	 * Lanes stack on mobile; on wide screens two sit side by side for a
	 * better overview. Attendees stay one-per-row inside each lane.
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
