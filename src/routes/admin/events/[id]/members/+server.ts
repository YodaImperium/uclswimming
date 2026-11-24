// src/routes/admin/events/[id]/members/+server.ts
//
// GET /admin/events/[id]/members?q=… — searchable list of REAL members for the
// admin manual-add picker: anyone who has signed in via Entra before (their
// Entra `sub` sits on an existing claim row; synthetic `admin:` guest ids are
// excluded). Thin, admin-gated adapter over ClaimService.searchMembers; returns
// `{ members: [{ memberId, displayName }] }` as JSON for the add-person form.

import { json } from '@sveltejs/kit';
import { requireAdmin } from '../../../../../lib/server/auth';
import { ClaimService } from '../../../../../lib/server/services/claim-service';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ locals, url }) => {
	requireAdmin(locals, url.pathname + url.search);
	const q = url.searchParams.get('q') ?? '';
	const members = await new ClaimService().searchMembers(q);
	return json({ members });
};
