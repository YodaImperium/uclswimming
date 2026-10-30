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
	},
	SESSION_SECRET: {
		description:
			'Secret used to sign the stateless session cookie (HS256). A long random string. When unset, getSession returns null (no valid session) and setSession throws, so the app never mints an unsigned session. Keep the real value out of git (Req 12).',
		// Optional at the env layer like CRON_SECRET so dev/test/build do not
		// hard-fail when unset; session helpers handle an empty secret safely.
		schema: (value) => value
	},
	AUTH_PROVIDER: {
		description:
			'Selects the authentication provider (Req 11): `entra` forces EntraAuthProvider, `local` forces the dev/test LocalAuthProvider. When unset, getAuthProvider() picks Entra if all ENTRA_* vars are present, otherwise Local. Optional passthrough so dev/test/build do not require it.',
		schema: (value) => value
	},
	ENTRA_TENANT_ID: {
		description:
			'Microsoft Entra ID tenant (directory) id. Used to derive the authorize/token/JWKS endpoints and the issuer (Req 11.2). Optional passthrough; required only when running the Entra provider.',
		schema: (value) => value
	},
	ENTRA_CLIENT_ID: {
		description:
			'Entra application (client) id for this app registration. Sent as client_id on authorize/token and validated as the ID-token audience (Req 11.2). Optional passthrough.',
		schema: (value) => value
	},
	ENTRA_CLIENT_SECRET: {
		description:
			'Entra client secret used in the confidential-client code exchange at the token endpoint (Req 11.2). Keep the real value out of git. Optional passthrough.',
		schema: (value) => value
	},
	ENTRA_REDIRECT_URI: {
		description:
			'Absolute redirect URI registered in Entra, e.g. https://example.com/auth/callback. Entra returns the authorization code here (Req 11.2). Optional passthrough.',
		schema: (value) => value
	},
	ADMIN_EMAILS: {
		description:
			'Comma-separated allowlist of email addresses granted the Administrator role (matched against the verified ID token identity claims). Read via $app/env/private — the app does NOT rely on process.env. Optional passthrough.',
		schema: (value) => value
	}
});
