import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
	DATABASE_URL: { description: 'The database connection string.' },
	CRON_SECRET: {
		description:
			'Shared secret the cron scheduler presents as `Authorization: Bearer <CRON_SECRET>` to invoke /api/sweep. Vercel Cron attaches it automatically when set.',
		// Optional: when unset, /api/sweep refuses (503) rather than running an
		// unauthenticated sweep. Returning the raw value (or undefined) keeps the
		// variable from being required at app start.
		schema: (value) => value
	}
});
