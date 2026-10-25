// src/routes/admin/+layout.server.ts
//
// Shared server layout for the admin UI (Task 13). It exists primarily to mark
// where administrator access control belongs.
//
// TODO(Req 11 / 6.5 — administrator access control): these /admin routes are
// NOT yet gated to administrators. Once Microsoft Entra ID is wired (the
// EntraAuthProvider drop-in behind the AuthProvider boundary), this layout
// load should resolve the session via getAuthProvider(), reject non-admins,
// and redirect unauthenticated users to sign in — so every nested admin page
// and action inherits the gate. It is intentionally left open for now because
// real admin access control / Entra verification is out of scope for Task 13
// (the tasks do not ask for route protection here). Do not treat these pages
// as secured until this is implemented.

import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async () => {
	// No auth gate yet — see the TODO above.
	return {};
};
