<!--
	Week management page (Task 5, Req 6.5; Admin Signup Management).
	Shows the week's single release time, an "add swim" form, and then a section
	per swim (date + time heading). Within each swim, every lane shows its spots;
	occupied spots show the claimant's display identity, unoccupied spots are
	marked available. Each swim links to its own lane editor and can be removed.

	Admin signup-management controls (progressive-enhancement forms via
	`use:enhance`), each carrying a hidden `swimId` so the server targets the
	right swim:
	  - a release/remove control on each occupied spot -> ?/removeClaim (Req 2.1);
	  - a per-lane "add person" form (display name + lane id) -> ?/addManualClaim,
	    surfacing validation / lane_full / already_claimed and retaining the typed
	    name on validation failure (Req 3.1, 3.4);
	  - a per-claim "move to lane" control (target lane select) -> ?/moveClaim,
	    surfacing lane_full / not_active (Req 4.1), restricted to lanes in the
	    SAME swim.
	Admin-added claims are marked with the `adminAdded` flag.

	Mobile-first (Req 9): swims and lanes stack in a single column and spots render
	as a wrapping grid so there is no horizontal scrolling; every interactive
	control uses the shared `.control` class (>= 44x44px) or a globally sized
	input/select. Colours/fonts come from theme tokens only (Req 10.3).
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// Conflict message (lane_full / already_claimed / not_active) returned via a
	// 409 fail. Narrowed off the discriminated ActionData so we can surface it.
	const conflictMessage = $derived(
		form && 'message' in form && typeof form.message === 'string' ? form.message : null
	);

	// Add-swim validation errors (400 fail), keyed by field, plus retained values.
	const addSwimErrors = $derived(
		form && 'action' in form && form.action === 'addSwim' && form.fieldErrors
			? form.fieldErrors
			: {}
	);
	const addSwimValues = $derived(
		form && 'action' in form && form.action === 'addSwim' ? form.values : undefined
	);

	// Validation error for the add-person display name (400 fail), keyed by field.
	const displayNameError = $derived(
		form && form.error === 'validation' && 'fieldErrors' in form && form.fieldErrors
			? form.fieldErrors.displayName
			: undefined
	);

	// The display name to retain after a validation failure (Req 3.4).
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

<main class="app-container">
	<header class="admin-header">
		<h1>Sign-up week</h1>
		<p class="card-meta">Sign-ups release: {formatDateTime(data.week.releaseTime)}</p>
	</header>

	<nav class="admin-actions" aria-label="Week actions">
		<a class="control control-secondary" href={`/admin/events/${data.week.id}/share`}>
			Share link
		</a>
		<a class="control control-ghost" href="/admin">Back to weeks</a>

		<!-- Delete the whole week (cascades to swims, lanes, spots, and sign-ups). -->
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
			<button type="submit" class="control control-danger">Delete week</button>
		</form>
	</nav>

	{#if conflictMessage}
		<p class="form-error" role="alert">{conflictMessage}</p>
	{/if}

	<!-- Add a swim to the week. -->
	<section aria-labelledby="add-swim-heading" class="section">
		<h2 id="add-swim-heading">Add a swim</h2>
		<form method="POST" action="?/addSwim" use:enhance class="add-swim-form">
			<div class="sub-field">
				<label for="add-swim-date">Date</label>
				<input
					id="add-swim-date"
					name="swimDate"
					type="date"
					required
					value={addSwimValues?.swimDate ?? ''}
					aria-invalid={addSwimErrors.swimDate ? 'true' : undefined}
				/>
			</div>
			<div class="sub-field">
				<label for="add-swim-time">Time</label>
				<input
					id="add-swim-time"
					name="swimTime"
					type="time"
					required
					value={addSwimValues?.swimTime ?? ''}
					aria-invalid={addSwimErrors.swimTime ? 'true' : undefined}
				/>
			</div>
			<button type="submit" class="control add-swim-btn">Add swim</button>
			{#if addSwimErrors.swimDate}
				<p class="field-error add-swim-error">{addSwimErrors.swimDate}</p>
			{/if}
			{#if addSwimErrors.swimTime}
				<p class="field-error add-swim-error">{addSwimErrors.swimTime}</p>
			{/if}
		</form>
	</section>

	{#if data.swims.length === 0}
		<p class="empty-state">No swims yet. Add one above to open it for sign-ups.</p>
	{:else}
		{#each data.swims as swim (swim.swimId)}
			<section class="swim" aria-label={`${formatDate(swim.swimDate)} at ${formatTime(swim.swimTime)}`}>
				<div class="swim-head">
					<h2 class="swim-title">
						{formatDate(swim.swimDate)}
						<span class="swim-time">· {formatTime(swim.swimTime)}</span>
					</h2>
					<div class="swim-actions">
						<a
							class="control control-secondary swim-action"
							href={`/admin/events/${data.week.id}/swims/${swim.swimId}/lanes`}
						>
							Edit lanes
						</a>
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
							<button type="submit" class="control control-danger swim-action">Remove swim</button>
						</form>
					</div>
				</div>

				{#if swim.lanes.length === 0}
					<p class="empty-state">No lanes configured. Use “Edit lanes” to add some.</p>
				{:else}
					<ul class="lane-list" role="list">
						{#each swim.lanes as lane (lane.laneId)}
							<li class="lane-card">
								<div class="lane-head">
									<h3 class="lane-name">{lane.name}</h3>
									<span class="lane-count">{lane.spotCount} spots</span>
								</div>

								<ul class="spot-grid" role="list">
									{#each lane.spots as spot (spot.spotId)}
										<li
											class="spot"
											class:spot-occupied={spot.occupantDisplay}
											class:spot-available={!spot.occupantDisplay}
										>
											<span class="spot-pos">#{spot.position}</span>
											<span class="spot-occupant">
												{spot.occupantDisplay ?? 'Available'}
											</span>

											{#if spot.occupantDisplay && spot.adminAdded}
												<span class="spot-badge">Added by admin</span>
											{/if}

											{#if spot.occupantDisplay && spot.claimId}
												<div class="spot-controls">
													<!-- Release / remove this claim (Req 2.1). -->
													<form method="POST" action="?/removeClaim" use:enhance>
														<input type="hidden" name="swimId" value={swim.swimId} />
														<input type="hidden" name="claimId" value={spot.claimId} />
														<button
															type="submit"
															class="control control-danger spot-action"
															aria-label={`Remove ${spot.occupantDisplay} from ${lane.name}`}
														>
															Remove
														</button>
													</form>

													<!-- Move this claim to another lane in the SAME swim (Req 4.1).
													     Only rendered when there is another lane to move to. -->
													{#if swim.lanes.length > 1}
														<form
															method="POST"
															action="?/moveClaim"
															use:enhance
															class="move-form"
														>
															<input type="hidden" name="swimId" value={swim.swimId} />
															<input type="hidden" name="claimId" value={spot.claimId} />
															<label
																class="visually-hidden"
																for={`move-${spot.claimId}`}
															>
																Move {spot.occupantDisplay} to lane
															</label>
															<select
																id={`move-${spot.claimId}`}
																name="targetLaneId"
																class="move-select"
															>
																{#each swim.lanes.filter((l) => l.laneId !== lane.laneId) as target (target.laneId)}
																	<option value={target.laneId}>{target.name}</option>
																{/each}
															</select>
															<button
																type="submit"
																class="control control-secondary spot-action"
															>
																Move
															</button>
														</form>
													{/if}
												</div>
											{/if}
										</li>
									{/each}
								</ul>

								<!-- Per-lane "add person" form (Req 3.1, 3.4). -->
								<form method="POST" action="?/addManualClaim" use:enhance class="add-form">
									<input type="hidden" name="swimId" value={swim.swimId} />
									<input type="hidden" name="laneId" value={lane.laneId} />
									<div class="add-field">
										<label for={`add-name-${lane.laneId}`}>Add a person to {lane.name}</label>
										<div class="add-row">
											<input
												id={`add-name-${lane.laneId}`}
												type="text"
												name="displayName"
												maxlength="80"
												placeholder="Display name"
												value={retainedName}
												aria-invalid={displayNameError ? 'true' : undefined}
												aria-describedby={displayNameError
													? `add-name-error-${lane.laneId}`
													: undefined}
											/>
											<button type="submit" class="control spot-action">Add</button>
										</div>
										{#if displayNameError}
											<p id={`add-name-error-${lane.laneId}`} class="field-error">
												{displayNameError}
											</p>
										{/if}
									</div>
								</form>
							</li>
						{/each}
					</ul>
				{/if}
			</section>
		{/each}
	{/if}
</main>

<style>
	.admin-header {
		padding-block: 0.5rem 0.25rem;
	}

	.admin-header h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.15;
		color: var(--color-accent-alt);
	}

	.card-meta {
		margin: 0.25rem 0 0;
		font-size: 0.9rem;
		color: var(--color-text);
		opacity: 0.8;
	}

	.admin-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.control-secondary {
		background-color: var(--color-accent-alt);
	}

	.control-ghost {
		background-color: var(--color-background);
		color: var(--color-accent-alt);
		border: 1px solid var(--color-accent-alt);
	}

	.control-danger {
		background-color: var(--color-danger);
	}

	.section {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.section h2 {
		margin: 0;
		font-size: 1.25rem;
		color: var(--color-accent-alt);
		border-bottom: 2px solid var(--color-accent);
		padding-bottom: 0.25rem;
	}

	/* Add-swim form: date + time + button wrap on narrow viewports. */
	.add-swim-form {
		display: flex;
		flex-wrap: wrap;
		align-items: flex-end;
		gap: 0.75rem;
		background-color: var(--color-surface);
		border-radius: 0.5rem;
		padding: 1rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.add-swim-btn {
		flex: 0 0 auto;
	}

	.add-swim-error {
		flex-basis: 100%;
	}

	/* A swim block groups its day/time heading and lanes. */
	.swim {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		border-top: 2px solid var(--color-accent);
		padding-top: 0.75rem;
	}

	.swim-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.5rem;
	}

	.swim-title {
		margin: 0;
		font-size: 1.2rem;
		color: var(--color-accent-alt);
	}

	.swim-time {
		color: var(--color-text);
		opacity: 0.8;
		font-weight: 500;
	}

	.swim-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.swim-action {
		flex: 0 0 auto;
	}

	.lane-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.lane-card {
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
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
		font-size: 1.1rem;
		color: var(--color-text);
	}

	.lane-count {
		color: var(--color-accent-alt);
		font-size: 0.9rem;
	}

	/* Wrapping grid so spots never force horizontal scroll (Req 9.3). */
	.spot-grid {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(11rem, 1fr));
		gap: 0.5rem;
	}

	.spot {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		border-radius: 0.5rem;
		padding: 0.5rem;
		font-size: 0.9rem;
		min-width: 0;
	}

	.spot-pos {
		font-weight: 600;
		color: var(--color-accent-alt);
	}

	.spot-occupant {
		overflow-wrap: anywhere;
	}

	.spot-badge {
		align-self: flex-start;
		font-size: 0.75rem;
		font-weight: 600;
		padding: 0.1rem 0.4rem;
		border-radius: 0.35rem;
		background-color: var(--color-surface);
		color: var(--color-accent-alt);
	}

	.spot-available {
		background-color: var(--color-background);
		color: var(--color-text);
		border: 1px dashed var(--color-accent-alt);
	}

	.spot-occupied {
		background-color: var(--color-accent);
		color: var(--color-surface);
	}

	.spot-occupied .spot-pos {
		color: var(--color-surface);
	}

	.spot-controls {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
		margin-top: 0.25rem;
	}

	.spot-controls form {
		margin: 0;
	}

	.move-form {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.move-select {
		flex: 1 1 6rem;
		min-width: 0;
		border: 1px solid var(--color-accent-alt);
		border-radius: 0.5rem;
		padding-inline: 0.5rem;
		background-color: var(--color-surface);
		color: var(--color-text);
	}

	.spot-action {
		width: 100%;
	}

	.move-form .spot-action {
		flex: 1 1 5rem;
		width: auto;
	}

	.add-form {
		border-top: 1px solid var(--color-background);
		padding-top: 0.75rem;
	}

	.add-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.add-field label {
		font-weight: 600;
		color: var(--color-text);
	}

	.add-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
	}

	.add-row input,
	.add-swim-form input {
		flex: 1 1 10rem;
		min-width: 0;
		border: 1px solid var(--color-accent-alt);
		border-radius: 0.5rem;
		padding-inline: 0.75rem;
		background-color: var(--color-surface);
		color: var(--color-text);
	}

	.add-swim-form .sub-field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
		flex: 1 1 8rem;
		min-width: 0;
	}

	.add-swim-form label {
		font-weight: 600;
		color: var(--color-text);
	}

	.add-row .spot-action {
		flex: 0 0 auto;
		width: auto;
	}

	.empty-state {
		margin: 0;
		color: var(--color-text);
		opacity: 0.75;
		font-style: italic;
	}

	.field-error {
		margin: 0;
		color: var(--color-danger);
		font-size: 0.9rem;
	}

	.form-error {
		margin: 0;
		color: var(--color-danger);
		font-weight: 600;
	}

	/* Accessible label hidden visually but available to assistive tech. */
	.visually-hidden {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}
</style>
