// src/routes/+layout.server.ts
//
// App-wide signed-in state (Task 22, Requirement 12.5 / 12.1). This root layout
// load runs for every route and exposes a MINIMAL view of the session to the
// layout so the header can show "Signed in as {displayName}" and a sign-out
// control.
//
// The session is now resolved ONCE per request by the `handle` hook in
// `src/hooks.server.ts` (Task 26) and placed on `locals.session`, so this load
// reads `locals.session` instead of calling `getSession(cookies)` again.
//
// Privacy: only `displayName` and `role` are surfaced to the client. The stable
// id and email stay server-side and are never serialized into the page payload.

import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	const session = locals.session;
	return {
		session: session
			? { displayName: session.displayName, role: session.role }
			: null
	};
};
