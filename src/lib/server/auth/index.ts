// src/lib/server/auth/index.ts
//
// The authentication boundary's single factory (Requirement 11). Callers
// (claim/event/home-page logic, routes, actions, endpoints) MUST depend only on
// the `AuthProvider` interface returned here and never import a concrete
// provider directly (Req 11.1, 11.3).
//
// This factory is the ONE place to swap `LocalAuthProvider` for a future
// `EntraAuthProvider`. Because every caller depends only on the `AuthProvider`
// interface, that swap is a single-line change here and requires no changes to
// claim, event, or home-page logic (Req 11.3).

import {
	AUTH_PROVIDER,
	ENTRA_TENANT_ID,
	ENTRA_CLIENT_ID,
	ENTRA_CLIENT_SECRET,
	ENTRA_REDIRECT_URI,
	ADMIN_EMAILS
} from '$app/env/private';
import type { AuthProvider } from './provider';
import { LocalAuthProvider } from './local-provider';
import { EntraAuthProvider, type EntraConfig } from './entra-provider';

export type {
	AuthProvider,
	AuthResult,
	AuthStartResult,
	AuthCookies,
	AuthenticatedPrincipal,
	Role
} from './provider';
export { LocalAuthProvider } from './local-provider';
export { EntraAuthProvider } from './entra-provider';
export {
	setSession,
	getSession,
	clearSession,
	SESSION_COOKIE,
	SESSION_MAX_AGE_SECONDS
} from './session';
export type {
	Session,
	SessionCookies,
	SetSessionOptions,
	GetSessionOptions
} from './session';
export {
	requireAdmin,
	adminGateDecision,
	isAdminPath,
	loginRedirectLocation,
	ADMIN_FORBIDDEN_MESSAGE,
	LOGIN_PATH
} from './require-admin';
export type { AdminGateDecision } from './require-admin';

/**
 * The subset of environment values provider selection depends on. Kept as an
 * explicit, injectable shape so `chooseAuthProvider` is a pure function testable
 * without `$app/env/private` or `process.env` mutation (Req 11.1, 11.3).
 */
export interface AuthProviderEnv {
	AUTH_PROVIDER?: string;
	ENTRA_TENANT_ID?: string;
	ENTRA_CLIENT_ID?: string;
	ENTRA_CLIENT_SECRET?: string;
	ENTRA_REDIRECT_URI?: string;
	/**
	 * Admin-email allowlist, read via $app/env/private and passed explicitly into
	 * EntraConfig. The provider must NOT rely on process.env.ADMIN_EMAILS: this
	 * SvelteKit app loads .env through the Vite/$env system, which does not
	 * populate Node's process.env in the dev server, so a process.env read yields
	 * an empty allowlist.
	 */
	ADMIN_EMAILS?: string;
}

/** True when all four Entra vars are present and non-empty. */
function entraConfigured(env: AuthProviderEnv): boolean {
	return (
		!!env.ENTRA_TENANT_ID?.trim() &&
		!!env.ENTRA_CLIENT_ID?.trim() &&
		!!env.ENTRA_CLIENT_SECRET?.trim() &&
		!!env.ENTRA_REDIRECT_URI?.trim()
	);
}

/**
 * Pure provider-selection policy (Req 11.1, 11.3), separated from env wiring so
 * it can be unit-tested with injected env:
 *   - `AUTH_PROVIDER === 'entra'`           -> EntraAuthProvider
 *   - `AUTH_PROVIDER === 'local'`           -> LocalAuthProvider (explicit opt-out)
 *   - otherwise, all ENTRA_* vars present   -> EntraAuthProvider
 *   - otherwise                             -> LocalAuthProvider (dev/test default)
 *
 * Local remains the default for dev/test when Entra is not configured, so the
 * app runs with no Entra setup.
 */
export function chooseAuthProvider(env: AuthProviderEnv): AuthProvider {
	const selection = env.AUTH_PROVIDER?.trim().toLowerCase();

	if (selection === 'local') {
		return new LocalAuthProvider();
	}

	if (selection === 'entra' || entraConfigured(env)) {
		const config: EntraConfig = {
			tenantId: env.ENTRA_TENANT_ID ?? '',
			clientId: env.ENTRA_CLIENT_ID ?? '',
			clientSecret: env.ENTRA_CLIENT_SECRET ?? '',
			redirectUri: env.ENTRA_REDIRECT_URI ?? '',
			// Pass the allowlist explicitly from $app/env/private so the provider
			// never depends on process.env (which is empty in the dev server).
			...(env.ADMIN_EMAILS !== undefined ? { adminEmails: env.ADMIN_EMAILS } : {})
		};
		return new EntraAuthProvider(config);
	}

	return new LocalAuthProvider();
}

/**
 * Return the configured authentication provider. This is the ONE place the
 * provider is chosen (Req 11.3); it reads the environment and delegates to the
 * pure `chooseAuthProvider` policy. Callers depend only on the `AuthProvider`
 * interface returned here.
 */
export function getAuthProvider(): AuthProvider {
	return chooseAuthProvider({
		AUTH_PROVIDER,
		ENTRA_TENANT_ID,
		ENTRA_CLIENT_ID,
		ENTRA_CLIENT_SECRET,
		ENTRA_REDIRECT_URI,
		ADMIN_EMAILS
	});
}
