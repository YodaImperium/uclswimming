// src/routes/api/sweep/+server.ts
//
// Cron-secured reservation-expiry sweep endpoint (Task 14, Requirements 4.4 /
// 4.5). This is a THIN adapter: all logic lives in `ClaimService.sweepExpired`.
// The sweep is NOT on the correctness-critical path — lazy expiry-on-read is
// authoritative (every availability/claim query already treats a `reserved`
// claim past `expires_at` as free). This endpoint provides eventual cleanup
// (flipping expired `reserved` rows to `released`) and surfaces the Req 4.5
// user-facing expiry message.
//
// Authorization
// -------------
// The endpoint only runs for a caller that presents the shared secret as an
// `Authorization: Bearer <CRON_SECRET>` header (see `authorizeSweep`). If the
// server has no `CRON_SECRET` configured it REFUSES (503) rather than run an
// open, unauthenticated sweep; a missing/wrong bearer yields 401. The secret is
// read from `$app/env/private` (the same generated-accessor convention this
// project uses for `DATABASE_URL`); it is declared in `src/env.ts`.
//
// Scheduling
// ----------
// On Vercel (the primary adapter) the sweep is invoked by Vercel Cron per the
// `crons` entry in `vercel.json`. Vercel automatically attaches the
// `Authorization: Bearer <CRON_SECRET>` header to every cron invocation when
// `CRON_SECRET` is set in the project environment, so no extra wiring is needed.
// On the Node adapter alternative the same endpoint can be driven by an
// in-process interval or an external scheduler presenting the identical bearer.

import { json } from '@sveltejs/kit';
import { CRON_SECRET } from '$app/env/private';
import { ClaimService } from '../../../lib/server/services/claim-service';
import { authorizeSweep } from '../../../lib/server/sweep-auth';
import type { RequestHandler } from './$types';

async function handleSweep(request: Request): Promise<Response> {
	const decision = authorizeSweep(request.headers.get('authorization'), CRON_SECRET);

	if (!decision.authorized) {
		// 503 when the server itself has no secret configured (can't authenticate
		// anyone); 401 for a missing/malformed/mismatched bearer. Keep the body
		// small and never leak the configured secret or released claim ids.
		if (decision.reason === 'no_secret_configured') {
			return json(
				{ error: 'Sweep is not configured.' },
				{ status: 503 }
			);
		}
		return json({ error: 'Unauthorized.' }, { status: 401 });
	}

	// Authorized: run the cleanup sweep. Return the COUNT of released claims (not
	// their ids) to avoid leaking claim ids in a routinely-logged cron response.
	const result = await new ClaimService().sweepExpired();
	return json({ released: result.released.length, message: result.message }, { status: 200 });
}

// GET is the shape Vercel Cron invokes.
export const GET: RequestHandler = ({ request }) => handleSweep(request);

// POST accepted too so an external scheduler (Node-adapter alternative) can use
// either verb; identical authorization and behaviour.
export const POST: RequestHandler = ({ request }) => handleSweep(request);
