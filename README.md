<div align="center">

<img src="src/lib/assets/fblogo.png" alt="UCL Swimming logo" width="110" />

# UCL Swimming

**Lane sign-ups for a university swimming club — fast, mobile-first, and race-safe.**

[![SvelteKit](https://img.shields.io/badge/SvelteKit-FF3E00?logo=sveltekit&logoColor=white)](https://svelte.dev/docs/kit)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS_v4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?logo=postgresql&logoColor=white)](https://www.postgresql.org)
[![Vercel](https://img.shields.io/badge/Vercel-black?logo=vercel&logoColor=white)](https://vercel.com)
[![License: MIT](https://img.shields.io/badge/License-MIT-green)](LICENSE)

</div>

<img src="src/lib/assets/swim-hero.svg" alt="Sunset over the water — UCL Swimming hero artwork" />

## What is this?

UCL Swimming is a small full-stack web app that lets a university swimming club run its weekly lane sign-ups without spreadsheet chaos. Admins create a "swim week" with sessions and lanes, share a single link, and members claim a spot in seconds — on a phone, at the poolside. Sign-ups open at a scheduled release time, and spots are race-safe: two people can never take the last spot in a lane at the same time.

## Features

- **Public home page** — upcoming swim weeks with their release times and open / not-yet-open status, plus club socials.
- **One share link per week** (`/e/{token}`) — members see every swim in the week with its lanes and currently free spots.
- **Fast-claim, sign-in-after** — claiming a spot needs no account up front: the spot is reserved for 3 minutes while you authenticate.
- **Race-safe capacity** — enforced by PostgreSQL itself (partial unique index + `SELECT … FOR UPDATE SKIP LOCKED`), so a lane can never be overbooked, even under simultaneous claims. Each member can hold at most one active claim per week.
- **Release gating** — no claim is accepted before the week's release time, for everyone.
- **Admin panel** (`/admin`, gated server-side) — dashboard with stats; create and edit weeks, swims and lanes; per-lane spot counts; member management (search, add, move, remove); share links; socials.
- **Swim locations on a map** — venues are picked via address search (OpenStreetMap Nominatim) and shown on an embedded MapLibre map on the sign-up page.
- **Microsoft Entra ID sign-in** — OIDC Authorization Code + PKCE in production, with a local email fallback for development. Sessions are stateless, signed, httpOnly cookies.
- **Automatic housekeeping** — a daily cron sweep (`/api/sweep`, bearer-secret protected) expires stale reservations.
- **Mobile-first design system** — responsive single-column layouts, dark mode, centralized theme tokens, and a seasonal Christmas theme.

## How a sign-up works

```mermaid
flowchart LR
    A["Admin creates a swim week<br/>(swims, lanes, release time)"] --> B["Members open the share link<br/>/e/token"]
    B --> C{"Release time reached?"}
    C -- "no" --> D["Countdown shown<br/>until sign-ups open"]
    C -- "yes" --> E["Pick a free spot in a lane"]
    E --> F["Spot reserved for 3 min<br/>(fast claim)"]
    F --> G["Sign in with Microsoft Entra ID"]
    G --> H["Claim confirmed in PostgreSQL<br/>(capacity enforced by the database)"]
```

## Tech stack

| Area | Technologies |
| --- | --- |
| Framework | [SvelteKit](https://svelte.dev/docs/kit) 3 on [Svelte](https://svelte.dev) 5 (runes) + [TypeScript](https://www.typescriptlang.org), bundled with [Vite](https://vite.dev) |
| UI & styling | [Tailwind CSS](https://tailwindcss.com) v4, [shadcn-svelte](https://www.shadcn-svelte.com) components on [bits-ui](https://bits-ui.com), dark mode via [mode-watcher](https://mode-watcher.svelte.dev), toasts via [svelte-sonner](https://svelte-sonner.vercel.app) |
| Icons & type | [Tabler Icons](https://tabler.io/icons), [Inter](https://rsms.me/inter/) via Fontsource |
| Database | [PostgreSQL](https://www.postgresql.org) with [Drizzle ORM](https://orm.drizzle.team) (`postgres.js` driver); migrations via [drizzle-kit](https://orm.drizzle.team/kit-docs/overview) |
| Auth & validation | [Microsoft Entra ID](https://learn.microsoft.com/en-us/entra/identity/) (OIDC + PKCE), ID-token verification with [jose](https://github.com/panva/jose), input validation with [zod](https://zod.dev) |
| Maps | [MapLibre GL JS](https://maplibre.org/) for the embedded map, [OpenStreetMap Nominatim](https://nominatim.org/) for address search |
| Animation | [GSAP](https://gsap.com/) |
| Hosting | [Vercel](https://vercel.com) via `@sveltejs/adapter-vercel`; scheduled `/api/sweep` via `vercel.json` cron |
| Testing | [Vitest](https://vitest.dev) unit + property-based tests ([fast-check](https://fast-check.dev)), [Playwright](https://playwright.dev) end-to-end tests |

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright).

## Getting started

Prerequisites: Node.js 20.19+ or 22.12+ (required by Vite 8) and a PostgreSQL database.

```sh
git clone https://github.com/YodaImperium/uclswimming.git
cd uclswimming
npm install

cp .env.example .env    # fill in the values (see below)
npm run db:push         # create the schema (or: npm run db:generate && npm run db:migrate)
npm run dev             # → http://localhost:5173
```

### Configuration

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | PostgreSQL connection string (required) |
| `SESSION_SECRET` | Secret that signs the httpOnly session cookie (required) |
| `CRON_SECRET` | Bearer secret protecting the `/api/sweep` cron endpoint |
| `AUTH_PROVIDER` | `entra` or `local`; auto-detected when unset |
| `ENTRA_TENANT_ID` / `ENTRA_CLIENT_ID` / `ENTRA_CLIENT_SECRET` / `ENTRA_REDIRECT_URI` | Microsoft Entra ID app registration (production sign-in) |
| `ADMIN_EMAILS` | Comma-separated allowlist of administrator emails |

With no Entra variables set, the app falls back to a local email-based sign-in, so development and tests work out of the box.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Start the dev server |
| `npm run build` / `npm run preview` | Production build / preview it locally |
| `npm run check` | Type-check with `svelte-check` |
| `npm run test:unit -- --run` | Vitest unit + property-based tests |
| `npm run test:e2e` | Playwright end-to-end tests |
| `npm run db:push` / `db:generate` / `db:migrate` / `db:studio` | Drizzle schema workflow |
| `npm run db:reset` | Drop and re-migrate the dev database |

## Testing

Unit and property-based tests (Vitest + fast-check) cover the claim-service invariants — capacity under concurrency, release gating, one claim per member per week, reservation expiry — and Playwright covers the main user journeys end-to-end. Run everything with `npm test`.

## Deployment

The app targets [Vercel](https://vercel.com) via `@sveltejs/adapter-vercel`: import the repo, set the environment variables above, and deploy. `vercel.json` schedules the `/api/sweep` cleanup endpoint daily at 03:00 UTC; Vercel Cron attaches the `CRON_SECRET` bearer token automatically.

## Project structure

```
uclswimming/
├── src/
│   ├── routes/
│   │   ├── +page.svelte          # public home: upcoming weeks + socials
│   │   ├── e/[token]/            # share-link sign-up page (swims × lanes)
│   │   ├── admin/                # admin dashboard, weeks, lanes, members, socials
│   │   ├── auth/                 # Entra ID login / callback / logout
│   │   └── api/                  # geocode proxy, cron sweep, ping
│   └── lib/
│       ├── components/           # UI components (shadcn-svelte) + map
│       └── server/               # services, auth, Drizzle schema, config
├── drizzle/                      # generated SQL migrations
├── .kiro/specs/                  # requirements & design docs
├── scripts/reset-db.mjs          # dev database reset helper
├── playwright.config.ts
└── vercel.json                   # cron schedule
```

## Credits

Built with [SvelteKit](https://svelte.dev) and a lot of great open-source software — see the tech stack table above for the full list and links. Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Logo and hero artwork are original club assets.

## License

MIT © 2026 YodaImperium — see [LICENSE](LICENSE) for the full text.
