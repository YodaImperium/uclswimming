// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	namespace App {
		// interface Error {}
		interface Locals {
			/**
			 * The authenticated session for the current request, resolved once in
			 * `src/hooks.server.ts` (`handle`) via `getSession(cookies)` and exposed
			 * to every `load`/action as `event.locals.session`. `null` when there is
			 * no valid session. Loads/actions read this instead of re-reading the
			 * cookie (Task 26, Req 14).
			 */
			session: import('./lib/server/auth').Session | null;
		}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
