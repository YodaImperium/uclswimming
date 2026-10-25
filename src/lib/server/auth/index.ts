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

import type { AuthProvider } from './provider';
import { LocalAuthProvider } from './local-provider';

export type {
	AuthProvider,
	AuthResult,
	AuthStartResult,
	AuthenticatedPrincipal,
	Role
} from './provider';
export { LocalAuthProvider } from './local-provider';

/**
 * Return the configured authentication provider. Currently always a
 * `LocalAuthProvider`; change this single factory to drop in `EntraAuthProvider`
 * later (Req 11.3).
 */
export function getAuthProvider(): AuthProvider {
	return new LocalAuthProvider();
}
