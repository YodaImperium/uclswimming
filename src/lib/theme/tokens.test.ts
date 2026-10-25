import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { theme, REQUIRED_TOKEN_KEYS, type Theme } from './tokens';

/**
 * Theme static/structural check (Task 3.1).
 *
 * Asserts the Requirement 10 single-source-of-truth contract:
 *  - the token module exposes the required minimum set (Req 10.2),
 *  - every token value is a non-empty string,
 *  - the TS mirror and the CSS @theme source (in src/routes/layout.css) agree
 *    (so editing tokens changes both surfaces without touching markup — Req 10.4), and
 *  - component .svelte files hardcode no hex colors (Req 10.3).
 */

const here = dirname(fileURLToPath(import.meta.url));
const srcRoot = resolve(here, '..', '..'); // src/
// The CSS source of truth is the `@theme` block in the root layout stylesheet.
const themeCssPath = resolve(srcRoot, 'routes', 'layout.css');

describe('theme tokens — single source of truth (Req 10.2)', () => {
	it('exposes the required minimum token set', () => {
		for (const key of REQUIRED_TOKEN_KEYS) {
			expect(theme).toHaveProperty(key);
		}
	});

	it('defines every token as a non-empty string', () => {
		for (const [key, value] of Object.entries(theme)) {
			expect(typeof value, `token ${key} must be a string`).toBe('string');
			expect(value.trim().length, `token ${key} must be non-empty`).toBeGreaterThan(0);
		}
	});

	it('uses an aquatic palette expressed as hex colors', () => {
		const colorKeys = (Object.keys(theme) as (keyof Theme)[]).filter((k) =>
			k.startsWith('color')
		);
		expect(colorKeys.length).toBeGreaterThan(0);
		for (const key of colorKeys) {
			expect(theme[key], `${key} should be a hex color`).toMatch(/^#[0-9a-fA-F]{3,8}$/);
		}
	});
});

describe('theme CSS mirror (Req 10.4)', () => {
	const css = readFileSync(themeCssPath, 'utf8');

	// Map each TS color token to the CSS custom property it mirrors.
	const mirrored: Array<[keyof Theme, string]> = [
		['colorBackground', '--color-background'],
		['colorSurface', '--color-surface'],
		['colorAccent', '--color-accent'],
		['colorText', '--color-text'],
		['colorAccentAlt', '--color-accent-alt'],
		['colorDanger', '--color-danger']
	];

	it('keeps the @theme block and the TS token values in sync', () => {
		for (const [tokenKey, cssVar] of mirrored) {
			const match = css.match(
				new RegExp(`${cssVar}\\s*:\\s*(#[0-9a-fA-F]{3,8})`, 'i')
			);
			expect(match, `${cssVar} must be declared in theme.css`).not.toBeNull();
			expect(match?.[1]?.toLowerCase()).toBe(theme[tokenKey].toLowerCase());
		}
	});

	it('declares the base font family token', () => {
		expect(css).toMatch(/--font-base\s*:/);
	});
});

describe('component markup references tokens only (Req 10.3)', () => {
	function collectSvelteFiles(dir: string): string[] {
		const out: string[] = [];
		for (const entry of readdirSync(dir)) {
			if (entry === 'node_modules' || entry.startsWith('.')) continue;
			const full = join(dir, entry);
			if (statSync(full).isDirectory()) {
				out.push(...collectSvelteFiles(full));
			} else if (entry.endsWith('.svelte')) {
				out.push(full);
			}
		}
		return out;
	}

	it('contains no hardcoded hex colors in any .svelte file', () => {
		const offenders: string[] = [];
		const hexColor = /#[0-9a-fA-F]{3}(?:[0-9a-fA-F]{3})?\b/;
		for (const file of collectSvelteFiles(srcRoot)) {
			const content = readFileSync(file, 'utf8');
			for (const [i, line] of content.split('\n').entries()) {
				if (hexColor.test(line)) {
					offenders.push(`${file}:${i + 1}  ${line.trim()}`);
				}
			}
		}
		expect(offenders, `hardcoded colors found:\n${offenders.join('\n')}`).toHaveLength(0);
	});
});
