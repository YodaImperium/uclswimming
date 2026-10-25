<!--
	Local sign-in form (Task 12, Requirement 11). The claim page links here with
	`?returnTo=/e/{token}` after a fast-claim; signing in confirms the reserved
	spot (Req 4.6/6.1) via the server action, then redirects back.

	This is the LOCAL stand-in sign-in surface: because LocalAuthProvider has no
	external identity provider, we collect just an email and the server mints the
	session token. When EntraAuthProvider is wired in, `begin()` will return a
	redirect and this form path is bypassed in favour of /auth/callback.

	Mobile-first single column inside `.app-container`; the submit control uses
	the shared `.control` class (>= 44x44px). Every colour/font comes from the
	centralized theme tokens (Req 10.1/10.3) — no hex or font literals here.
-->
<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	// returnTo comes from the load (query) or, after a failed submit, from the
	// action payload so the hidden field survives a re-render.
	const returnTo = $derived(form?.returnTo ?? data.returnTo);

	/** Prefill the email after a validation/auth failure. */
	const emailValue = $derived(form?.email ?? '');

	/** Any error message to surface above the form (Req 11.4 / 11.5). */
	const errorMessage = $derived(form && 'message' in form ? form.message : null);
</script>

<svelte:head>
	<title>Sign in — UCL Swimming</title>
</svelte:head>

<main class="app-container">
	<header class="login-header">
		<h1>Sign in</h1>
		<p class="login-sub">Sign in to confirm your reserved spot.</p>
	</header>

	{#if errorMessage}
		<p class="form-error" role="alert">{errorMessage}</p>
	{/if}

	<form method="POST" use:enhance class="login-form">
		<input type="hidden" name="returnTo" value={returnTo} />

		<label class="field">
			<span class="field-label">Email</span>
			<input
				type="email"
				name="email"
				autocomplete="email"
				inputmode="email"
				placeholder="you@example.com"
				value={emailValue}
				required
			/>
		</label>

		<button class="control submit" type="submit">Sign in</button>
	</form>
</main>

<style>
	/*
	 * Mobile-first single-column form. Colours/fonts from theme tokens only
	 * (Req 10.1/10.3) — no hex or font literals. rem spacing so nothing forces
	 * horizontal overflow (Req 9.3/9.4).
	 */
	.login-header {
		padding-block: 0.5rem 0.25rem;
	}

	.login-header h1 {
		margin: 0;
		font-size: 1.75rem;
		line-height: 1.15;
		color: var(--color-accent-alt);
	}

	.login-sub {
		margin: 0.25rem 0 0;
		color: var(--color-text);
		opacity: 0.8;
	}

	.login-form {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		background-color: var(--color-surface);
		border-left: 4px solid var(--color-accent);
		border-radius: 0.5rem;
		padding: 1rem;
		box-shadow: 0 1px 3px rgb(0 0 0 / 0.08);
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 0.35rem;
	}

	.field-label {
		font-weight: 600;
		color: var(--color-text);
	}

	.field input {
		width: 100%;
		border: 1px solid var(--color-accent-alt);
		border-radius: 0.5rem;
		padding-inline: 0.75rem;
		background-color: var(--color-surface);
		color: var(--color-text);
	}

	.submit {
		width: 100%;
	}

	.form-error {
		margin: 0;
		color: var(--color-danger);
		font-weight: 600;
	}
</style>
