<!--
	Share-link claim interface (Requirements 3.3, 4.1–4.3, 4.5, 4.7, 5.2, 6.2),
	whole-week view: a share token resolves to a WEEK, and the page shows every
	swim in it on a single page. Each swim is a ROW (day + time header) and its
	lanes sit side by side on wide screens, collapsing to a single column on
	mobile (Req 9). All colours/fonts come from theme tokens (Req 10 — no hex
	literals). The LaneCard component is reused for every lane.

	Content comes from +page.server.ts:
	  - week:  the week this link is for (its single release time);
	  - swims: each swim with its date/time and lanes (availability + occupants);
	  - form:  the result of the `claim` action — on success it carries the
	           claimId + expiresAt driving the live 3-minute countdown (Req 4.3)
	           and the authenticate prompt, plus the swimId/laneId it applied to;
	           on failure a per-lane error message scoped to its swim+lane.
-->
<script lang="ts">
	import type { ActionData, PageData } from './$types';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import SwimRow from '#lib/components/SwimRow.svelte';
	import Toast from '#lib/components/Toast.svelte';
	import Toaster from '#lib/components/ui/sonner/sonner.svelte';
	import ToggleGroup from '#lib/components/ui/toggle-group/toggle-group.svelte';
	import ToggleGroupItem from '#lib/components/ui/toggle-group/toggle-group-item.svelte';
	import Badge from '#lib/components/ui/badge/badge.svelte';
	import InputGroup from '#lib/components/ui/input-group/input-group.svelte';
	import InputGroupInput from '#lib/components/ui/input-group/input-group-input.svelte';
	import InputGroupAddon from '#lib/components/ui/input-group/input-group-addon.svelte';
	import InputGroupButton from '#lib/components/ui/input-group/input-group-button.svelte';
	import IconPool from '@tabler/icons-svelte/icons/pool';
	import IconUsers from '@tabler/icons-svelte/icons/users';
	import IconClock from '@tabler/icons-svelte/icons/clock';
	import IconCopy from '@tabler/icons-svelte/icons/copy';
	import { page } from '$app/state';
	import HalftoneReveal from '#lib/components/HalftoneReveal.svelte';
	import PixelSnow from '#lib/components/svelte-bits/PixelSnow.svelte';
	import coverSrc from '#lib/assets/uclchristmas.jpg?url';
	import { SIGNUP_SHARE_TITLE, signupShareDescription } from '#lib/share-metadata.js';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// Pixel-snow overlay on this page only — flip to false after the holidays.
	const snow = true;

	const EXPIRY_MESSAGE =
		'Your reservation expired because authentication was not completed in time.';

	// True while ANY lane's claim/release action is in flight. Passed down as
	// `disabled` so no other lane can be clicked during the (potentially slow)
	// round trip — without this, impatient repeated clicks each inserted a
	// duplicate pending reservation.
	let anyPending = $state(false);

	const signedIn = $derived(data.signedIn);
	const confirmed = $derived(form && 'confirmed' in form && form.confirmed === true);
	const claimed = $derived(form && 'claimed' in form && form.claimed === true);
	const released = $derived(form && 'released' in form && form.released === true);
	const alreadyClaimed = $derived(form && 'error' in form && form.error === 'already_claimed');

	/**
	 * The swim a just-completed claim/confirm action applied to. While set, every
	 * lane IN THAT SWIM is disabled (a spot is already held there) — lanes in
	 * OTHER swims stay claimable, because one claim per swim is allowed (Req 13)
	 * and only the claimed swim may grey out.
	 */
	const claimedSwimId = $derived(
		claimed || confirmed
			? form && 'swimId' in form && typeof form.swimId === 'string'
				? form.swimId
				: null
			: null
	);

	/**
	 * The member's own lane per swim, from the loaded session claims merged with
	 * a just-CONFIRMED action result — so the claimed swim greys out immediately
	 * when the action returns, without waiting for a refresh. A provisional
	 * no-session claim (`claimed`) is deliberately NOT merged: the member is not
	 * signed in yet, so their lane must not offer the release button.
	 */
	const effectiveMyClaims = $derived.by(() => {
		const merged = [...data.myClaims];
		if (
			confirmed &&
			form &&
			'swimId' in form &&
			'laneId' in form &&
			typeof form.swimId === 'string' &&
			typeof form.laneId === 'string' &&
			!merged.some((c) => c.swimId === form.swimId)
		) {
			merged.push({ swimId: form.swimId, laneId: form.laneId });
		}
		return merged;
	});

	// The swim + lane a per-lane error applies to (so only that card shows it).
	const erroredSwimId = $derived.by((): string | null => {
		if (!form || claimed || confirmed || alreadyClaimed) return null;
		if ('swimId' in form && typeof form.swimId === 'string') return form.swimId;
		return null;
	});
	const erroredLaneId = $derived.by((): string | null => {
		if (!form || claimed || confirmed || alreadyClaimed) return null;
		if ('laneId' in form && typeof form.laneId === 'string') return form.laneId;
		return null;
	});

	// --- Live countdown (Req 4.3) ------------------------------------------

	const expiresAt = $derived(
		claimed && form && 'expiresAt' in form ? new Date(form.expiresAt as string) : null
	);

	// Ticking clock shared by the claim-expiry countdown (Req 4.3) and the
	// sign-up release countdown shown in the hero meta.
	let now = $state(Date.now());

	$effect(() => {
		const id = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(id);
	});

	const remainingMs = $derived(expiresAt ? Math.max(0, expiresAt.getTime() - now) : 0);
	const expired = $derived(expiresAt !== null && remainingMs === 0);

	const countdown = $derived.by(() => {
		const totalSeconds = Math.ceil(remainingMs / 1000);
		const minutes = Math.floor(totalSeconds / 60);
		const seconds = totalSeconds % 60;
		return `${minutes}:${seconds.toString().padStart(2, '0')}`;
	});

	// The pending-reservation popup is a native modal <dialog>: opened via
	// showModal() as soon as it renders, which makes the rest of the page inert
	// (no clicks or focus behind the backdrop). Escape is swallowed via oncancel
	// and there is no close affordance — it can only disappear when the grace
	// timer runs out and `expired` swaps the branch.
	let claimDialog: HTMLDialogElement | undefined = $state();

	$effect(() => {
		if (claimed && !confirmed && !expired && claimDialog && !claimDialog.open) {
			claimDialog.showModal();
		}
	});

	// --- Sign-up release status (week.releaseTime) ---------------------------
	//
	// The week's single release time is when sign-ups open: before it the hero
	// meta shows a live countdown, after it an "open" chip.

	const releaseTime = $derived(new Date(data.week.releaseTime));
	const signupsOpen = $derived(!isNaN(releaseTime.getTime()) && releaseTime.getTime() <= now);

	/** "3d 4h 12m" / "4h 12m 05s" / "2m 05s" until the week's release time. */
	const releaseCountdown = $derived.by(() => {
		if (isNaN(releaseTime.getTime())) return '';
		const totalSeconds = Math.max(0, Math.ceil((releaseTime.getTime() - now) / 1000));
		const d = Math.floor(totalSeconds / 86400);
		const h = Math.floor((totalSeconds % 86400) / 3600);
		const m = Math.floor((totalSeconds % 3600) / 60);
		const s = totalSeconds % 60;
		const ss = s.toString().padStart(2, '0');
		if (d > 0) return `${d}d ${h}h ${m}m`;
		if (h > 0) return `${h}h ${m}m ${ss}s`;
		return `${m}m ${ss}s`;
	});

	// --- Informational toasts (shadcn-svelte sonner) -------------------------
	//
	// Only the purely informational outcomes go through the sonner Toaster
	// mounted below (bottom-left on desktop, full-width bottom on mobile).
	// The login-flow notifications live in the markup instead: "Spot reserved!"
	// is a non-dismissible modal popup (see below), "Reservation expired" keeps
	// the custom sticky Toast. Each action response replaces `form`, so
	// comparing object identity fires exactly one toast per response.

	let handledForm: ActionData | null = null;

	$effect(() => {
		if (!form || form === handledForm) return;
		handledForm = form;

		if (alreadyClaimed && 'message' in form) toast.error(String(form.message));
		if (released) {
			toast.success('Spot cancelled', {
				description: 'Your spot has been released and is now available again.'
			});
		}
		if (confirmed) {
			toast.success("You're in!", {
				description: 'Your spot is confirmed under your account.'
			});
		}
		if ('message' in form && !claimed && form.error === 'not_open') {
			toast.error(String(form.message));
		}
	});

	// --- Scroll restoration across the auth round-trip -----------------------
	//
	// Claiming a spot without a session sends the member through
	// /auth/login ?returnTo=/e/{token} and back — a FULL page load, so the
	// browser lands at the top and the member loses their place among the
	// lanes. Remember this page's scroll offset while it is on screen and
	// restore it after hydration when the page loads again.

	onMount(() => {
		const key = `scroll:${window.location.pathname}`;
		const read = () => {
			try {
				return sessionStorage.getItem(key);
			} catch {
				return null;
			}
		};
		const saved = read();
		if (saved !== null) {
			try {
				sessionStorage.removeItem(key);
			} catch {
				// ignore
			}
			const y = Number(saved);
			if (!isNaN(y) && y > 0) {
				// Wait two frames so the server-rendered content has its final height.
				requestAnimationFrame(() =>
					requestAnimationFrame(() => window.scrollTo(0, y))
				);
			}
		}
		const onScroll = () => {
			try {
				sessionStorage.setItem(key, String(window.scrollY));
			} catch {
				// storage unavailable (private mode) — scroll restore just won't happen
			}
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	});

	// --- Share the event: full link + copy button -----------------------------

	/** The full sign-up link of this page (SSR-safe via $app/state). */
	const shareUrl = $derived(page.url.href);

	// Crawlers see the SSR head, not client-side state. Use absolute URLs and a
	// canonical event URL without query parameters so WhatsApp can fetch both the
	// page and its preview image reliably.
	const canonicalShareUrl = $derived(
		new URL(`/e/${encodeURIComponent(data.token)}`, page.url.origin).href
	);
	const shareImageUrl = $derived(new URL(coverSrc, page.url.origin).href);

	/** Copy the full sign-up link to the clipboard (with a toast). */
	async function copyShareLink() {
		try {
			await navigator.clipboard.writeText(shareUrl);
			toast.success('Link copied', { description: 'The sign-up link is on your clipboard.' });
		} catch {
			toast.error('Could not copy the link', { description: shareUrl });
		}
	}

	// --- Formatting --------------------------------------------------------

	/** Date -> "Mon 5 Jan" (UTC) — the compact day label used in week ranges. */
	function formatWeekDay(d: Date): string {
		return d.toLocaleDateString('en-GB', {
			weekday: 'short',
			day: 'numeric',
			month: 'short',
			timeZone: 'UTC'
		});
	}

	/**
	 * The calendar week (Monday..Sunday, UTC) this sign-up week covers, anchored
	 * on the earliest swim day (falling back to the release time when the week
	 * has no swims yet). Returns null for an unparseable anchor.
	 */
	function weekBounds(anchor: Date): { monday: Date; sunday: Date } | null {
		if (isNaN(anchor.getTime())) return null;
		const day = new Date(
			Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate())
		);
		day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7)); // back to Monday
		const monday = day;
		const sunday = new Date(monday);
		sunday.setUTCDate(sunday.getUTCDate() + 6);
		return { monday, sunday };
	}

	/** Totals across the whole week for the hero summary. */
	const totalSignedUp = $derived(
		data.swims.reduce(
			(sum, s) => sum + s.lanes.reduce((ls, l) => ls + (l.spotCount - l.available), 0),
			0
		)
	);
	const totalSpots = $derived(
		data.swims.reduce((sum, s) => sum + s.lanes.reduce((ls, l) => ls + l.spotCount, 0), 0)
	);

	/**
	 * Swim days always displayed chronologically (earliest first), regardless of
	 * the order the load returned them in. Compares the combined date+time
	 * (YYYY-MM-DD + HH:MM:SS sorts lexicographically = chronologically).
	 */
	const sortedSwims = $derived(
		[...data.swims].sort((a, b) =>
			`${a.swimDate}T${a.swimTime}`.localeCompare(`${b.swimDate}T${b.swimTime}`)
		)
	);

	// --- Lane filter (mobile: lanes of a swim stack, not side by side) ------

	/**
	 * Distinct lane names across the whole week, sorted naturally so "Lane 2"
	 * comes before "Lane 10". The filter offers one radio per lane type
	 * automatically — whatever lanes this week has, they all appear.
	 */
	const laneNames = $derived(
		[...new Set(data.swims.flatMap((s) => s.lanes.map((l) => l.name)))].sort((a, b) =>
			a.localeCompare(b, undefined, { numeric: true })
		)
	);

	/** Selected lane filter; 'all' (the default) shows every lane. */
	let laneFilter = $state('all');

	/**
	 * Pill styling for one lane-filter option: brand-filled when selected
	 * (bits-ui single-select sets data-state="on" / aria-checked), soft brand
	 * tint on hover otherwise, and a 44px touch target (Req 9.2).
	 */
	const laneFilterItemClass =
		'rounded-full min-h-11 px-4 text-sm hover:bg-brand-soft data-[state=on]:bg-brand data-[state=on]:hover:bg-brand-hover data-[state=on]:text-on-brand data-[state=on]:hover:text-on-brand data-[state=on]:border-brand aria-pressed:bg-brand aria-pressed:text-on-brand aria-pressed:border-brand';

	// --- Hero badges (shadcn Badge, themed via utilities) --------------------
	//
	// The lyra badge base is small and square (h-5, rounded-none); these
	// overrides turn it into a roomier pill. `default` variant is brand-filled
	// (--color-primary aliases the brand token), `outline` is the neutral one.

	/** Neutral outline badge for the week facts (swims, spots taken). */
	const metaBadgeClass = 'rounded-full h-auto px-2.5 py-1 gap-1.5 text-muted';
	/** Brand-filled badge for the sign-up status (open / countdown). */
	const statusBadgeClass = 'rounded-full h-auto px-3 py-1 font-semibold gap-1.5 tabular-nums';
	/** Success-tinted override for the "open now" state. */
	const openBadgeClass =
		'bg-[color-mix(in_srgb,var(--color-success)_12%,var(--color-surface))] text-success';
	/** Brand-soft badge for the signed-in member. */
	const signedInBadgeClass = 'bg-brand-soft text-brand';

	/**
	 * The swims as displayed under the current lane filter. With a specific
	 * lane selected, each swim keeps only its lanes of that name and swims
	 * without one drop out, so on mobile the member scrolls only the lane
	 * type they are interested in. 'all' leaves the week untouched.
	 */
	const visibleSwims = $derived(
		laneFilter === 'all'
			? sortedSwims
			: sortedSwims
					.map((s) => ({ ...s, lanes: s.lanes.filter((l) => l.name === laneFilter) }))
					.filter((s) => s.lanes.length > 0)
	);

	/**
	 * Whole-week label for the hero meta next to the cover, e.g.
	 * "Mon 10 Nov – Sun 16 Nov 2025" (the year appears once when both ends
	 * share it). The week runs Monday to Sunday — not just first-to-last swim —
	 * anchored on the earliest swim day (release time when there are no swims).
	 * Also used as the swim list's accessible name.
	 */
	const weekRangeLabel = $derived.by(() => {
		const anchor =
			sortedSwims.length > 0
				? new Date(`${sortedSwims[0].swimDate}T00:00:00Z`)
				: new Date(data.week.releaseTime);
		const bounds = weekBounds(anchor);
		if (!bounds) return '';
		const { monday, sunday } = bounds;
		const sameYear = monday.getUTCFullYear() === sunday.getUTCFullYear();
		return sameYear
			? `${formatWeekDay(monday)} – ${formatWeekDay(sunday)} ${sunday.getUTCFullYear()}`
			: `${formatWeekDay(monday)} ${monday.getUTCFullYear()} – ${formatWeekDay(sunday)} ${sunday.getUTCFullYear()}`;
	});

	const shareDescription = $derived(
		signupShareDescription({
			weekRangeLabel,
			swimCount: sortedSwims.length,
			totalSpots,
			signedUpSpots: totalSignedUp
		})
	);
</script>

<svelte:head>
	<title>Sign up — UCL Swimming</title>
	<meta name="description" content={shareDescription} />
	<meta property="og:type" content="website" />
	<meta property="og:locale" content="en_GB" />
	<meta property="og:site_name" content="UCL Swimming" />
	<meta property="og:title" content={SIGNUP_SHARE_TITLE} />
	<meta property="og:description" content={shareDescription} />
	<meta property="og:url" content={canonicalShareUrl} />
	<meta property="og:image" content={shareImageUrl} />
	<meta property="og:image:type" content="image/jpeg" />
	<meta property="og:image:width" content="1024" />
	<meta property="og:image:height" content="1024" />
	<meta property="og:image:alt" content="UCL Swimming club crest" />
	<meta name="twitter:card" content="summary_large_image" />
</svelte:head>

{#if snow}
	<!-- Pixel snow layered between the page background and the UI: fixed at
	     z-0, while .page sits at z-10 above it. Never intercepts clicks. -->
	<div class="pointer-events-none fixed inset-0 z-0" aria-hidden="true">
		<PixelSnow class="h-full w-full" accumulate glow={0} mouseInteraction={false} density={0.2} opacity={0.8}/>
	</div>
{/if}

<main class="page">
	<!-- Split hero: on wide screens the event info sits on the left and the
	     square cover thumbnail on the right (Luma-style); on mobile the cover
	     stays on top and the info below it. -->
	<div class="top-split">
		<div class="cover">
			<!-- Halftone-printed cover: dots swell into the real photo around the
			     pointer; ink/paper come from the theme tokens. Square at all sizes. -->
			<HalftoneReveal
				src={coverSrc}
				mode="mono"
				shape="dot"
				cellSize={5}
				angle={45}
				inkColor="var(--color-brand-hover)"
				paperColor="var(--color-surface)"
				revealRadius={80}
				softness={0.6}
				linger={1.2}
				wander={false}
				clickBurst
				intro
				reverse
				role="img"
				aria-label="UCL Swimming club logo printed as a halftone dot screen"
			/>
		</div>

		<header class="event-hero">
			<div class="event-info">
			<h1 class="event-title">Fitness Squad Sessions</h1>
			<!-- The week range stays plain text; the facts are badges below it. -->
			<p class="event-meta">{weekRangeLabel}</p>
			<div class="meta-badges">
				<Badge variant="outline" class={metaBadgeClass}>
					<IconPool aria-hidden="true" />
					{sortedSwims.length}
					{sortedSwims.length === 1 ? 'swim' : 'swims'}
				</Badge>
				<Badge variant="outline" class={metaBadgeClass}>
					<IconUsers aria-hidden="true" />
					{totalSignedUp} of {totalSpots} spots taken
				</Badge>
				{#if signupsOpen}
					<Badge class="{statusBadgeClass} {openBadgeClass}">Sign-ups open now</Badge>
				{:else}
					<Badge class={statusBadgeClass} role="timer" aria-label="Time until sign-ups open">
						<IconClock aria-hidden="true" />Sign-ups open in {releaseCountdown}
					</Badge>
				{/if}
				{#if signedIn}
					<Badge class="{statusBadgeClass} {signedInBadgeClass}" aria-live="polite">
						Signed in as <strong>{signedIn.displayName}</strong>
					</Badge>
				{/if}
			</div>
			<!-- Share the event: full (non-truncated) link with a copy button on the
			     right, same as the sign-up link pill on the admin week page. -->
			<InputGroup
				class="rounded-full h-10 border-border bg-surface mt-3 max-w-[22rem] md:max-w-[26rem]"
			>
				<InputGroupInput
					readonly
					value={shareUrl}
					title={shareUrl}
					aria-label="Sign-up link"
					class="text-muted"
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
						<IconCopy aria-hidden="true" />
					</InputGroupButton>
				</InputGroupAddon>
			</InputGroup>
			</div>
		</header>
	</div>

	<!-- Informational outcomes (cancelled / confirmed / plain errors) surface as
	     sonner toasts — bottom-left on desktop, full-width bottom on mobile.
	     Fired from the action result via the effect above. -->
	<Toaster position="bottom-left" />

	<!-- Login-flow notifications. While a no-session reservation is pending, a
	     MODAL popup blocks the rest of the page (showModal makes everything behind
	     it inert) and cannot be exited — no close button, Escape swallowed, no
	     backdrop dismiss. It only closes when the grace timer runs out, at which
	     point the error toast below takes over. The pending_claim cookie carries
	     a single reservation, so this keeps the signed-out flow graceful for ONE
	     swim of the week; reserving further swims requires signing in first. -->
	{#if claimed && !confirmed}
		{#if expired}
			<Toast variant="error" title="Reservation expired" role="alert" duration={0}>
				{EXPIRY_MESSAGE}
				<a class="btn-primary" href="/e/{data.token}">Try again</a>
			</Toast>
		{:else}
			<dialog
				class="claim-modal"
				bind:this={claimDialog}
				oncancel={(e) => e.preventDefault()}
				aria-labelledby="claim-modal-title"
				aria-describedby="claim-modal-desc"
			>
				<p class="claim-modal-title" id="claim-modal-title">Spot reserved!</p>
				<p class="claim-modal-desc" id="claim-modal-desc">Authenticate with UCL to keep your spot.</p>
				<div class="countdown" role="timer" aria-label="Time remaining to authenticate">
					{countdown}
				</div>
				<a class="btn-primary" href="/auth/login?returnTo=/e/{data.token}">
					Sign in with UCL
				</a>
			</dialog>
		{/if}
	{/if}

	<!-- Lane filter: on mobile the lanes of each swim stack in a single column
	     instead of sitting side by side, so a single-select pill menu lets the
	     member focus on the one lane type they are interested in (items expose
	     role="radio" + aria-checked, so it stays a real radio group for AT).
	     Options are derived from the lane names present in this week — every
	     lane type is offered automatically — and the default is "All lanes".
	     Hidden when the week has only a single lane type, where filtering would
	     be a no-op. -->
	{#if laneNames.length > 1}
		<div class="lane-filter">
			<ToggleGroup
				type="single"
				variant="outline"
				spacing={2}
				value={laneFilter}
				onValueChange={(v) => {
					// bits-ui single-select emits "" when the active pill is clicked
					// again; treat that as "back to all lanes", never as no selection.
					laneFilter = v === '' ? 'all' : v;
				}}
				class="w-full flex-wrap"
				aria-labelledby="lane-filter-label"
			>
				<ToggleGroupItem value="all" class={laneFilterItemClass}>All</ToggleGroupItem>
				{#each laneNames as name (name)}
					<ToggleGroupItem value={name} class={laneFilterItemClass}>{name}</ToggleGroupItem>
				{/each}
			</ToggleGroup>
		</div>
	{/if}

	<!-- Each swim is its own SwimRow card, listed chronologically under the lane
	     filter — no outer container card around the week. The section keeps the
	     week label as its accessible name; the week's meta (date range, sign-up
	     status) sits in the hero above, next to the cover. -->
	{#if visibleSwims.length === 0}
		<p class="empty-state">No swims have been scheduled for this week yet.</p>
	{:else}
		<section class="swim-list" aria-label={weekRangeLabel || 'This week'}>
			{#each visibleSwims as swim (swim.swimId)}
				<SwimRow
					{swim}
					location={swim.location}
					disabled={anyPending || claimedSwimId === swim.swimId}
					myClaims={effectiveMyClaims}
					erroredLaneId={erroredSwimId === swim.swimId ? erroredLaneId : null}
					errorMessage={erroredSwimId === swim.swimId && form && 'message' in form
						? String(form.message)
						: null}
					onbusy={(busy) => {
						anyPending = busy;
					}}
				/>
			{/each}
		</section>
	{/if}
</main>

<style>
	/*
	 * Mobile-first single column. The page column is wide enough to lay out 2–3
	 * lanes side by side on larger screens (the lane grid handles the responsive
	 * columns); on a phone every lane stacks. Theme tokens only (Req 10.3).
	 */
	.page {
		position: relative;
		z-index: 10; /* above the pixel-snow overlay (z-0), below the header (z-50) */
		width: 100%;
		max-width: 64rem; /* room for a few lanes side by side on desktop */
		margin-inline: auto;
		padding: 0.5rem 1rem 3rem;
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Top of the page: stacked on mobile (cover above the event info). */
	.top-split {
		display: flex;
		flex-direction: column;
		gap: 1.5rem;
	}

	/* Luma-style cover at the top of the sign-up page. The halftone canvas fills
	 * it; the box itself stays square at every size. */
	.cover {
		width: 100%;
		aspect-ratio: 1 / 1;
		border-radius: 0.5rem;
		overflow: hidden;
		border: 1px solid var(--color-border);
		box-shadow: var(--shadow-card);
		background-color: var(--color-surface);
	}

	/* The cover stays square at every size; on medium screens cap its width
	 * (centered) so the square never becomes huge while still stacked. */
	@media (min-width: 42rem) and (max-width: 47.99rem) {
		.cover {
			max-width: 26rem;
			margin-inline: auto;
		}
	}

	/*
	 * Wide screens: split view — the event info (title, meta, counts) on the
	 * left, the square cover as a thumbnail on the right, vertically centered
	 * like a Luma event page. The swim rows below span the full width.
	 */
	@media (min-width: 48rem) {
		.page {
			max-width: 68rem;
		}

		.top-split {
			display: grid;
			grid-template-columns: minmax(0, 1fr) minmax(14rem, 20rem);
			gap: 2.5rem;
			align-items: center;
		}

		.event-hero {
			order: 1;
		}

		.cover {
			order: 2;
			max-width: none;
			margin-inline: 0;
		}

		.event-title {
			font-size: 2rem;
		}
	}

	.event-hero {
		display: flex;
		gap: 1rem;
		align-items: flex-start;
	}

	.event-info {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		min-width: 0;
	}

	.event-title {
		margin: 0;
		font-size: 2rem;
		font-weight: 700;
		letter-spacing: -0.02em;
		color: var(--color-ink);
		line-height: 1.15;
	}

	/* Week range as plain muted text (the whole calendar week, Mon–Sun). */
	.event-meta {
		margin: 0.25rem 0 0;
		font-size: 0.9375rem;
		color: var(--color-muted);
	}

	/* Badge row: week facts (swims, spots) + status / signed-in. Styled via
	 * the utility class consts in the script since scoped CSS cannot reach
	 * into Badge. */
	.meta-badges {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		margin-top: 0.625rem;
	}

	/* The share bar itself (full sign-up link + copy button) is a shadcn
	 * input-group, styled entirely via utility classes in the markup. */

	/* Pending-reservation popup: native modal dialog — the backdrop dims and
	 * blocks the page behind it, and the card itself has no close affordance.
	 * It only closes when the grace timer expires and the branch unmounts it.
	 * display:flex would override the UA's dialog:not([open]) rule, so it is
	 * re-asserted (same pattern as SwimRow's details dialog). */
	.claim-modal {
		margin: auto;
		width: min(92vw, 26rem);
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 1.25rem 1.25rem 1.25rem 1.5rem;
		border: 1px solid var(--color-border);
		border-left: 4px solid var(--color-warning);
		border-radius: 0.5rem;
		background-color: var(--color-surface);
		color: var(--color-text);
		box-shadow: var(--shadow-pop);
		text-align: center;
		animation: claim-modal-in 0.18s ease-out both;
	}

	.claim-modal:not([open]) {
		display: none;
	}

	.claim-modal::backdrop {
		background-color: rgb(0 0 0 / 0.45);
		backdrop-filter: blur(3px);
	}

	@keyframes claim-modal-in {
		from {
			opacity: 0;
			transform: translateY(0.5rem) scale(0.98);
		}
		to {
			opacity: 1;
			transform: none;
		}
	}

	@media (prefers-reduced-motion: reduce) {
		.claim-modal {
			animation: none;
		}
	}

	.claim-modal-title {
		margin: 0;
		font-size: 0.9375rem;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--color-ink);
	}

	.claim-modal-desc {
		margin: 0;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.claim-modal .btn-primary {
		margin-top: 0.75rem;
	}

	/* Countdown inside the "spot reserved" popup. */
	.countdown {
		font-size: 2.5rem;
		font-weight: 700;
		font-variant-numeric: tabular-nums;
		color: var(--color-brand);
		letter-spacing: 0.02em;
		line-height: 1;
		text-align: center;
	}

	.btn-primary {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 100%;
		min-height: 48px;
		padding-inline: 1.25rem;
		border: none;
		border-radius: 0;
		background-color: var(--color-brand);
		color: var(--color-on-brand);
		font-family: inherit;
		font-size: 0.9375rem;
		font-weight: 500;
		text-decoration: none;
		cursor: pointer;
		transition: background-color 0.15s ease;
	}

	.btn-primary:hover {
		background-color: var(--color-brand-hover);
	}

	.btn-primary:focus-visible {
		outline: 2px solid var(--color-brand);
		outline-offset: 2px;
	}

	/* Lane filter above the week: label + wrapping pill options. The pills
	 * themselves clear the 44px touch target (Req 9.2) via min-h-11. */
	.lane-filter {
		display: flex;
		flex-direction: column;
		gap: 0.375rem;
		align-self: center;
	}

	/* The swim list: plain layout container (no card of its own) — each swim is
	 * its own SwimRow card on the page background. */
	.swim-list {
		display: flex;
		flex-direction: column;
		gap: 0.875rem;
	}

	.empty-state {
		margin: 0;
		color: var(--color-muted);
		font-style: italic;
	}
</style>
