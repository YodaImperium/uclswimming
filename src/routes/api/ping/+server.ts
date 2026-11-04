// src/routes/api/ping/+server.ts
//
// Warm-up probe: runs `SELECT 1` and returns `{ ok: true }`. Point an external
// every-minute pinger (e.g. cron-job.org, Better Stack) at
// https://<your-host>/api/ping to keep BOTH the Vercel serverless function and
// the Neon compute warm — Neon's free-tier compute auto-suspends after ~5
// minutes idle, and the first query after a suspend pays the wake-up (seconds).
// Vercel Hobby cron only allows daily schedules, so vercel.json crons cannot
// do this; an external pinger can. The endpoint is read-only and leaks nothing.

import { json } from '@sveltejs/kit';
import { sql } from 'drizzle-orm';
import { db } from '../../../lib/server/db';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async () => {
	await db.execute(sql`select 1`);
	return json({ ok: true });
};
