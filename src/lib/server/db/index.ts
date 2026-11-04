import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import * as schema from './schema';
import { DATABASE_URL } from '$app/env/private';

if (!DATABASE_URL) throw new Error('DATABASE_URL is not set');

// Serverless (Vercel) + Neon tuning. With the driver defaults every function
// instance holds a pool of up to 10 sockets that die when the instance is
// frozen, so each resumed invocation pays TCP+TLS+auth again — and against a
// suspended Neon compute that includes the wake-up. One connection per
// instance, no named prepared statements (an extra round trip per fresh
// connection, and unsupported by Neon's pooled endpoint in transaction mode),
// and short timeouts so a cold compute fails fast instead of hanging:
const client = postgres(DATABASE_URL, {
	max: 1,
	prepare: false,
	idle_timeout: 20,
	connect_timeout: 10
});

export const db = drizzle(client, { schema });
