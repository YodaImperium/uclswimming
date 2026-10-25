/**
 * Centralized theme token module — single source of truth for theme values
 * (Requirement 10.2). The aquatic palette is drawn from water-associated hues
 * (blues, teals, cyans) per Requirement 10.1.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * IMPORTANT — Requirement 10 single-source-of-truth contract:
 *
 * The CSS source of truth is the `@theme` block in `src/routes/layout.css`.
 * Tailwind v4 maps those custom properties to utility colors (bg-background,
 * text-text, etc.) and exposes them as CSS variables on :root, so the Home_Page
 * and the claim interface both render from identical values (Req 10.1).
 *
 * This module mirrors those literal values for any programmatic (TS) use. The
 * two MUST be kept in sync: a new design spec is applied by editing token
 * values ONLY — here and in the `@theme` block — with no change to component
 * markup (Req 10.4).
 *
 * Components/markup MUST reference tokens via the CSS variables or the
 * Tailwind token-mapped utilities ONLY. Never hardcode hex colors or
 * font-family literals in component markup (Req 10.3).
 * ──────────────────────────────────────────────────────────────────────────
 */

export interface Theme {
	/** Page background color. */
	colorBackground: string;
	/** Primary surface (cards, panels). */
	colorSurface: string;
	/** Primary accent (interactive, emphasis). */
	colorAccent: string;
	/** Default text color. */
	colorText: string;
	/** Secondary/supporting accent. */
	colorAccentAlt: string;
	/** Danger / destructive color. */
	colorDanger: string;
	/** Base font family. */
	fontFamily: string;
}

export const theme: Theme = {
	colorBackground: '#eaf6fb', // pale aqua
	colorSurface: '#ffffff', // primary surface
	colorAccent: '#0097b2', // teal / cyan accent
	colorText: '#06323d', // deep water text
	colorAccentAlt: '#2a6f97', // secondary blue
	colorDanger: '#c1452b', // coral / danger
	fontFamily: "'Inter', system-ui, sans-serif"
} as const;

/** The minimum token set required by Requirement 10.2. */
export const REQUIRED_TOKEN_KEYS = [
	'colorBackground',
	'colorSurface',
	'colorAccent',
	'colorText',
	'fontFamily'
] as const satisfies readonly (keyof Theme)[];
