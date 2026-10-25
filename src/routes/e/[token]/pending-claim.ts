// src/routes/e/[token]/pending-claim.ts
//
// Shared contract for the short-lived "pending claim" cookie that the fast-claim
// action sets and Task 12's /auth/callback consumes. Kept out of
// `+page.server.ts` because SvelteKit only permits its known page-module exports
// (load, actions, …) there — arbitrary exports are rejected at build time.

/** Name of the short-lived cookie that carries a pending (unconfirmed) claim. */
export const PENDING_CLAIM_COOKIE = 'pending_claim';

/** JSON payload stored in the pending-claim cookie. */
export interface PendingClaimCookie {
	claimId: string;
	/** ISO-8601 expiry so the countdown/grace window is portable across requests. */
	expiresAt: string;
}
