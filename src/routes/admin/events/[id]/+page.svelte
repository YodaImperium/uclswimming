<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management).
	Shows the week's release time, an "add swim" form, and a section per swim.
	Within each swim, lanes render as columns (1 on mobile, 2+ on wide screens);
	each lane is a drop zone listing signed-up people as draggable rows with
	actions on the right. Dragging a row onto another lane submits ?/moveClaim.

	All admin actions (removeClaim / addManualClaim / moveClaim / addSwim /
	removeSwim / deleteWeek) are progressive-enhancement forms via `use:enhance`.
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
	import FormField from '#lib/components/FormField.svelte';
	import LaneColumn from '#lib/components/LaneColumn.svelte';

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
	/** Current release as YYYY-MM-DD / HH:MM for the date/time inputs. */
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

	// --- Drag & drop move between lanes ------------------------------------
	//
	// On dragstart we stash the claimId in dataTransfer. On drop onto a lane
	// column we fill the swim's hidden ?/moveClaim form and submit it (the
	// action redirects, so the page reloads with the moved claim).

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
		<Button variant="secondary" href="/admin/events/{data.week.id}/share">Share link</Button>
		<Button variant="ghost" href="/admin">Back to weeks</Button>
		<form
			method="POST"
			action="?/deleteWeek"
			use:enhance={({ cancel }) => {
				if (
					!confirm(
						'Delete this week? This removes all its swims, lanes, spots, and sign-ups. This cannot be undone.'
					)
				)
					cancel();
			}}
		>
			<Button variant="danger" type="submit">Delete week</Button>
		</form>
	</AdminActions>

	{#if conflictMessage}
		<p class="banner-error" role="alert">{conflictMessage}</p>
	{/if}

	<!-- Edit when sign-ups open for this week. -->
	<section aria-labelledby="release-heading" class="section">
		<SectionTitle id="release-heading">Visibility</SectionTitle>
		<Card>
			<p class="field-hint">
				Current release: <strong>{formatDateTime(data.week.releaseTime)}</strong>. The whole
				week becomes claimable at this moment; it must stay on or before every swim.
			</p>
			{#if releaseUpdated}
				<p class="banner-ok" role="status">Release time updated.</p>
			{/if}
			<form method="POST" action="?/updateRelease" use:enhance class="add-swim-form">
				<div class="field-row">
					<FormField id="release-date" label="Release date" error={releaseErrors.releaseTime}>
						<input
							id="release-date"
							name="releaseDate"
							type="date"
							required
							value={releaseValues?.releaseDate ?? releaseDateValue}
							aria-invalid={releaseErrors.releaseTime ? 'true' : undefined}
						/>
					</FormField>
					<FormField id="release-time" label="Release time" error={releaseErrors.releaseTime}>
						<input
							id="release-time"
							name="releaseTime"
							type="time"
							required
							value={releaseValues?.releaseTime ?? releaseTimeValue}
							aria-invalid={releaseErrors.releaseTime ? 'true' : undefined}
						/>
					</FormField>
				</div>
				<Button type="submit">Save release time</Button>
			</form>
		</Card>
	</section>

	{#if data.swims.length === 0}
		<EmptyState message="No swims yet. Add one above to open it for sign-ups." />
	{:else}
		{#each data.swims as swim (swim.swimId)}
			<section
				class="swim"
				aria-label="{formatDate(swim.swimDate)} at {formatTime(swim.swimTime)}"
			>
				<div class="swim-head">
					<h2 class="swim-title">
						{formatDate(swim.swimDate)}
						<span class="swim-time">· {formatTime(swim.swimTime)}</span>
					</h2>
					<div class="swim-actions">
						<Button
							variant="secondary"
							href="/admin/events/{data.week.id}/swims/{swim.swimId}/lanes"
						>
							Edit lanes
						</Button>
						<form
							method="POST"
							action="?/removeSwim"
							use:enhance={({ cancel }) => {
								if (
									!confirm(
										'Remove this swim? This removes its lanes, spots, and sign-ups. This cannot be undone.'
									)
								)
									cancel();
							}}
						>
							<input type="hidden" name="swimId" value={swim.swimId} />
							<Button variant="danger" type="submit">Remove swim</Button>
						</form>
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
			</section>
		{/each}
	{/if}
	<!-- Add a swim to the week. -->
	<section aria-labelledby="add-swim-heading" class="section">
		<SectionTitle id="add-swim-heading">Add a swim</SectionTitle>
		<Card>
			<form method="POST" action="?/addSwim" use:enhance class="add-swim-form">
				<div class="field-row">
					<FormField id="add-swim-date" label="Date" error={addSwimErrors.swimDate}>
						<input
							id="add-swim-date"
							name="swimDate"
							type="date"
							required
							value={addSwimValues?.swimDate ?? ''}
							aria-invalid={addSwimErrors.swimDate ? 'true' : undefined}
						/>
					</FormField>
					<FormField id="add-swim-time" label="Time" error={addSwimErrors.swimTime}>
						<input
							id="add-swim-time"
							name="swimTime"
							type="time"
							required
							value={addSwimValues?.swimTime ?? ''}
							aria-invalid={addSwimErrors.swimTime ? 'true' : undefined}
						/>
					</FormField>
				</div>
				<Button type="submit">Add swim</Button>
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

	.banner-error {
		margin: 0;
		padding: 0.75rem 1rem;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-danger);
		border-radius: 0.5rem;
		color: var(--color-danger);
		font-weight: 600;
		font-size: 0.9375rem;
	}

	.banner-ok {
		margin: 0;
		padding: 0.75rem 1rem;
		background-color: var(--color-surface);
		border: 1px solid var(--color-header-border);
		border-left: 4px solid var(--color-accent-alt);
		border-radius: 0.5rem;
		color: var(--color-accent-alt);
		font-weight: 600;
		font-size: 0.9375rem;
	}

	.field-hint {
		margin: 0;
		font-size: 0.875rem;
		color: var(--color-nav-text);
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

	.field-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.875rem;
	}

	.field-row > :global(.form-field) {
		flex: 1 1 8rem;
	}

	input[type='date'],
	input[type='time'] {
		width: 100%;
		min-height: 44px;
		border: 1px solid var(--color-header-border);
		border-radius: 0;
		padding-inline: 0.75rem;
		background-color: var(--color-surface);
		color: var(--color-text);
		font-family: inherit;
		font-size: 0.9375rem;
	}

	input:focus-visible {
		outline: 2px solid var(--color-ink);
		outline-offset: 1px;
	}

	.swim {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.swim-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem 1rem;
	}

	.swim-title {
		margin: 0;
		font-size: 1.125rem;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.swim-time {
		color: var(--color-nav-text);
		font-weight: 500;
	}

	.swim-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.swim-actions form {
		margin: 0;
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
