<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management).
	Shows the week's release time, an "add swim" form, and a section per swim.
	Within each swim, every lane shows its spots via SpotTile; occupied spots
	show the claimant with remove/move controls, available spots are dashed.
	Each swim links to its lane editor and can be removed.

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
	import SpotTile from '#lib/components/SpotTile.svelte';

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
		form && 'action' in form && form.action === 'addSwim' ? form.values : undefined
	);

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
		return d.toLocaleString(undefined, {
			day: 'numeric',
			month: 'short',
			year: 'numeric',
			hour: '2-digit',
			minute: '2-digit'
		});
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

				{#if swim.lanes.length === 0}
					<EmptyState message="No lanes configured. Use Edit lanes to add some." />
				{:else}
					<ul class="lane-list" role="list">
						{#each swim.lanes as lane (lane.laneId)}
							<li>
								<Card class="lane-card">
									<div class="lane-head">
										<h3 class="lane-name">{lane.name}</h3>
										<span class="lane-count">
											{lane.spots.filter((s) => s.occupantDisplay).length}/{lane.spotCount} taken
										</span>
									</div>

									<ul class="spot-grid" role="list">
										{#each lane.spots as spot (spot.spotId)}
											<SpotTile
												{spot}
												swimId={swim.swimId}
												laneName={lane.name}
												otherLanes={swim.lanes.filter((l) => l.laneId !== lane.laneId)}
											/>
										{/each}
									</ul>

									<!-- Per-lane "add person" form (Req 3.1, 3.4). -->
									<form method="POST" action="?/addManualClaim" use:enhance class="add-form">
										<input type="hidden" name="swimId" value={swim.swimId} />
										<input type="hidden" name="laneId" value={lane.laneId} />
										<FormField
											id="add-name-{lane.laneId}"
											label="Add a person to {lane.name}"
											error={displayNameError}
										>
											<div class="add-row">
												<input
													id="add-name-{lane.laneId}"
													type="text"
													name="displayName"
													maxlength="80"
													placeholder="Display name"
													value={retainedName}
													aria-invalid={displayNameError ? 'true' : undefined}
												/>
												<Button type="submit">Add</Button>
											</div>
										</FormField>
									</form>
								</Card>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/each}
	{/if}
</main>

<style>
	.page {
		width: 100%;
		max-width: 48rem;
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

	input {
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

	.lane-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.lane-head {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
		flex-wrap: wrap;
	}

	.lane-name {
		margin: 0;
		font-size: 1.0625rem;
		font-weight: 600;
		color: var(--color-ink);
	}

	.lane-count {
		font-size: 0.8125rem;
		font-weight: 500;
		color: var(--color-nav-text);
	}

	.spot-grid {
		list-style: none;
		margin: 0.75rem 0 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(10rem, 1fr));
		gap: 0.5rem;
	}

	.add-form {
		margin: 0.875rem 0 0;
		padding-top: 0.875rem;
		border-top: 1px solid var(--color-header-border);
	}

	.add-row {
		display: flex;
		gap: 0.5rem;
	}

	.add-row input {
		flex: 1 1 auto;
		min-width: 0;
	}
</style>
