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
	/** Faint grid-line tint for the page-background grid overlay. */
	colorGridLine: string;
	/** Water shimmer tint (primary) for the decorative water overlay. */
	colorWater1: string;
	/** Water shimmer tint (secondary) for the decorative water overlay. */
	colorWater2: string;
	/** Header background (Mistral-style canvas white). */
	colorHeaderBg: string;
	/** Header bottom border (hairline-soft). */
	colorHeaderBorder: string;
	/** Near-black ink for CTA button and brand text. */
	colorInk: string;
	/** Ink-tint for CTA hover state. */
	colorInkHover: string;
	/** Slate grey for nav links. */
	colorNavText: string;
	/** Ink for nav link hover. */
	colorNavTextHover: string;
	/** White text on dark CTA button. */
	colorHeaderCtaText: string;
	/** Mistral saturated orange — primary CTA / sunset stripe. */
	colorMistralPrimary: string;
	/** Mistral deep orange — pressed state. */
	colorMistralPrimaryDeep: string;
	/** Mistral flame. */
	colorMistralFlame: string;
	/** Mistral block orange. */
	colorMistralBlock7: string;
	/** Mistral amber. */
	colorMistralSunshine700: string;
	/** Mistral gold. */
	colorMistralSunshine500: string;
	/** Mistral saturated yellow. */
	colorMistralYellow: string;
	/** Mistral cream surface. */
	colorMistralCream: string;
	/** Mistral warm ivory. */
	colorMistralCreamLight: string;
	/** Pixel logo block colors (sunset gradient). */
	colorPixel1: string;
	colorPixel2: string;
	colorPixel3: string;
	colorPixel4: string;
	colorPixel5: string;
	colorPixel6: string;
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
	colorGridLine: 'rgba(0, 151, 178, 0.06)', // faint accent grid lines
	colorWater1: 'rgba(0, 151, 178, 0.08)', // water shimmer (teal)
	colorWater2: 'rgba(42, 111, 151, 0.07)', // water shimmer (blue)
	colorHeaderBg: '#ffffff', // Mistral-style header canvas white
	colorHeaderBorder: '#ededed', // hairline-soft bottom border
	colorInk: '#1f1f1f', // near-black ink (CTA button, brand)
	colorInkHover: '#3d3d3d', // ink-tint (CTA hover)
	colorNavText: '#4a4a4a', // slate nav links
	colorNavTextHover: '#1f1f1f', // ink on nav hover
	colorHeaderCtaText: '#ffffff', // white text on dark CTA
	colorMistralPrimary: '#fa520f', // saturated orange primary
	colorMistralPrimaryDeep: '#cc3a05', // deep orange pressed
	colorMistralFlame: '#fb6424', // flame
	colorMistralBlock7: '#ff8105', // block orange
	colorMistralSunshine700: '#ffa110', // amber
	colorMistralSunshine500: '#ffb83e', // gold
	colorMistralYellow: '#ffd900', // saturated yellow
	colorMistralCream: '#fff8e0', // cream surface
	colorMistralCreamLight: '#fffaeb', // warm ivory
	colorPixel1: '#ffd900',
	colorPixel2: '#ffe295',
	colorPixel3: '#ffa110',
	colorPixel4: '#ff8105',
	colorPixel5: '#fb6424',
	colorPixel6: '#fa520f',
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
