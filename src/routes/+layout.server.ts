// src/routes/+layout.server.ts
//
// App-wide signed-in state (Task 22, Requirement 12.5 / 12.1). This root layout
// load runs for every route, reads the session through the auth boundary
// (`getSession`), and exposes a MINIMAL view of it to the layout so the header
// can show "Signed in as {displayName}" and a sign-out control.
//
// Privacy: only `displayName` and `role` are surfaced to the client. The stable
// id and email stay server-side and are never serialized into the page payload.
//
// Additive by design: this load adds `session` to the layout's data without
// touching any page's own `load`, so existing home/claim/admin pages keep their
// data unchanged.

import { getSession } from '../lib/server/auth';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ cookies }) => {
	const session = await getSession(cookies);
	return {
		session: session
			? { displayName: session.displayName, role: session.role }
			: null
	};
};
