import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { enhancedImages } from '@sveltejs/enhanced-img';

export default defineConfig({
	// svelte-sonner / mode-watcher ship raw .svelte files; if Vite dev SSR
	// externalizes them, plain Node imports dist/*.svelte and crashes with
	// "Unknown file extension .svelte" (e.g. on the post-login redirect).
	// Force them through the Svelte compiler in SSR.
	ssr: {
		noExternal: ['svelte-sonner', 'mode-watcher']
	},
	plugins: [
		tailwindcss(),
		enhancedImages(),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// The Neon project lives in eu-west-2 (London). Pinning the Vercel
			// functions to lhr1 keeps every DB round trip in-region; the default
			// iad1 puts each query a transatlantic RTT away, which multiplied by
			// the ~15-25 sequential queries per claim action was the main source
			// of the 5-10s button latency.
			adapter: adapter({ runtime: 'nodejs22.x', regions: ['lhr1'] })
		})
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'client',
					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},
					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					// DB-backed property tests run many PostgreSQL round-trips per
					// property (>= 100 iterations), so allow generous per-test time.
					testTimeout: 120_000,
					hookTimeout: 60_000,
					// DB-backed suites rebuild the shared `public` schema in
					// beforeAll; running test files in parallel would let one file's
					// schema rebuild race another file's queries. Serialize files.
					fileParallelism: false,
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
