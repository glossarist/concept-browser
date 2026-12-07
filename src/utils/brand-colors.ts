/**
 * Single source of truth for branding-driven brand color variables.
 *
 * WHY THIS EXISTS
 *
 * `--brand-primary` is the accent (links, focus rings, hovers) and
 * `--brand-dark` the resting primary-button color. The stylesheet sets
 * defaults in `:root` and a different accent under `.dark`; a consumer's
 * `branding.primary_color` used to be written INLINE on <html>, which
 * outranks every stylesheet rule — so dark mode kept the light-theme
 * accent on dark surfaces (a consumer's Brand Blue measured about 1.6:1
 * there).
 *
 * The rules are therefore emitted as a stylesheet, scoped per theme:
 * `html:not(.dark)` carries the light accent and `html.dark` the dark
 * one (`dark_primary_color`, falling back to `primary_color` so existing
 * consumers keep their current dark rendering), both outranking the
 * stylesheet's `:root` / `.dark` defaults. Because the theme is a class
 * on <html>, the accent follows a theme switch with no re-application.
 *
 * Both `Default.astro` (build-time SSG inline <style>, so the first paint
 * already carries the brand) and `use-site-config.ts` (runtime, so a
 * config loaded by URL applies too) call `renderBrandColorRules()`.
 */

export interface BrandColorsLike {
  primaryColor?: string;
  darkPrimaryColor?: string;
  darkColor?: string;
}

function rgbTriplet(hex: string): string | null {
  const h = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(h)) return null;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.substring(i, i + 2), 16));
  return `${r}, ${g}, ${b}`;
}

function accentRule(selector: string, color: string): string | null {
  const rgb = rgbTriplet(color);
  if (rgb === null) return null;
  return `${selector}{--brand-primary:${color.trim()};--brand-primary-rgb:${rgb}}`;
}

/**
 * The brand color rules for a branding config, as CSS text. Empty when
 * nothing is declared. Callers serialize into a `<style>` tag.
 */
export function renderBrandColorRules(b: BrandColorsLike | null | undefined): string {
  if (!b) return '';
  const rules: string[] = [];
  if (b.darkColor) rules.push(`:root,html.dark{--brand-dark:${b.darkColor.trim()}}`);
  if (b.primaryColor) {
    const light = accentRule('html:not(.dark)', b.primaryColor);
    if (light) rules.push(light);
  }
  const dark = b.darkPrimaryColor ?? b.primaryColor;
  if (dark) {
    const darkRule = accentRule('html.dark', dark);
    if (darkRule) rules.push(darkRule);
  }
  return rules.join('\n');
}
