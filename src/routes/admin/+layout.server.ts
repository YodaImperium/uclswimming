// src/routes/admin/+layout.server.ts
//
// Shared server layout for the admin UI (Task 13, hardened in Task 26).
//
// Administrator access control is now enforced server-side (Requirement 14) by
// TWO stacked, fail-closed mechanisms: the global `handle` hook in
// `src/hooks.server.ts` gates every `/admin` request before any route code
// runs, and `requireAdmin` is called at the top of each admin load/action as
// defense in depth. This layout calls `requireAdmin(locals)` too (belt and
// suspenders) and surfaces the authorized session to nested admin pages.

import { requireAdmin } from '../../lib/server/auth';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals, url }) => {
	const session = requireAdmin(locals, url.pathname + url.search);
	return { session: { displayName: session.displayName, role: session.role } };
};
