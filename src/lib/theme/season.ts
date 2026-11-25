/**
 * Seasonal theme switch — single source of truth.
 *
 * Set `activeTheme` to a theme name to enable it: the server hook applies it as
 * `data-theme` on <html> (hooks.server.ts), and the palette lives in its own
 * file, static/themes.css, under `:root[data-theme='<name>']` — overriding the
 * semantic tokens (Req 10.4) so every component follows automatically.
 *
 * Set it back to `null` to return to the default look — e.g. turn the christmas
 * theme off after the holidays, flip it on again next year.
 *
 * To add another theme: extend ThemeName and add a block in themes.css.
 */
export type ThemeName = 'christmas';

/** The active seasonal theme, or null for the default look. */
export const activeTheme: ThemeName | null = 'christmas';
