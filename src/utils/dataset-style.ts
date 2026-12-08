import { useVocabularyStore } from '../stores/vocabulary';
import { useUiStore } from '../stores/ui';
import type { DatasetColorSpec } from '../config/types';
import { createColorTheme } from './color-theme';
import { resolveColor as resolveColorGlossarist } from 'glossarist/models';

const PALETTE = [
  '#3366ff', '#0d9488', '#d97706', '#8b5cf6',
  '#ec4899', '#059669', '#dc2626', '#6366f1',
  '#0891b2', '#65a30d', '#be185d', '#7c3aed',
];

export interface DsStyle {
  /** Single-hex backward-compat color (light mode). */
  color: string;
  /** Explicit light-mode color. */
  light: string;
  /** Explicit dark-mode color. */
  dark: string;
  /** Light-mode rgba with custom alpha. */
  lightAlpha: (a: number) => string;
  /** Dark-mode rgba with custom alpha. */
  darkAlpha: (a: number) => string;
  /** Text that clears WCAG AA on `light` (white or the ink). */
  onLight: string;
  /** Text that clears WCAG AA on `dark` (white or the ink). */
  onDark: string;
}

// ── Contrast ─────────────────────────────────────────────────────────────
// Dataset colors are data: a deployment may declare any hex, including light
// grays that can neither carry white text nor serve as text on a light
// surface. Chip text is therefore chosen from the background's measured
// luminance, and a variant is used as text only when it clears WCAG AA on
// the theme surface (1.4.3: 4.5:1 for the 9-12px text these carry).
const AA_TEXT = 4.5;
const TEXT_DARK = '#1a1b2e'; // --color-ink
const TEXT_LIGHT = '#ffffff';
/** Card surfaces the chips and counts sit on (tailwind.css surface-raised). */
const SURFACE_LIGHT = '#ffffff';
const SURFACE_DARK = '#1e1f34';

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** WCAG relative luminance of a `#rrggbb` color. */
export function relativeLuminance(hex: string): number {
  const h = hex.replace('#', '');
  return 0.2126 * srgbToLinear(parseInt(h.slice(0, 2), 16))
    + 0.7152 * srgbToLinear(parseInt(h.slice(2, 4), 16))
    + 0.0722 * srgbToLinear(parseInt(h.slice(4, 6), 16));
}

/** WCAG contrast ratio (>= 1) between two `#rrggbb` colors; 1 for anything unreadable. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)];
  if (!Number.isFinite(hi) || !Number.isFinite(lo)) return 1;
  return (Math.max(hi, lo) + 0.05) / (Math.min(hi, lo) + 0.05);
}

/** An `rgba(r, g, b, a)` color composited over a `#rrggbb` surface, as `#rrggbb`. */
export function compositeOver(rgba: string, surface: string): string {
  const m = rgba.match(/rgba?\(([^)]+)\)/);
  if (!m) return surface;
  const [r, g, b, a = 1] = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number);
  const s = surface.replace('#', '');
  const mix = (i: number) => Math.round([r, g, b][i] * a + parseInt(s.slice(i * 2, i * 2 + 2), 16) * (1 - a));
  return '#' + [0, 1, 2].map((i) => mix(i).toString(16).padStart(2, '0')).join('');
}

/** A variant as a solid color on a surface: a single-hex spec yields an `rgba()` dark variant, which is measured as it paints. */
function solidOn(color: string, surface: string): string {
  return color.startsWith('rgba') ? compositeOver(color, surface) : color;
}

/** The first candidate that clears AA on `background`; else white or ink, whichever reads better. */
export function readableOn(background: string, candidates: string[] = []): string {
  for (const c of candidates) {
    if (contrastRatio(c, background) >= AA_TEXT) return c;
  }
  return contrastRatio(TEXT_LIGHT, background) >= contrastRatio(TEXT_DARK, background) ? TEXT_LIGHT : TEXT_DARK;
}

export type ChipStyle = { backgroundColor: string; color: string };

/**
 * A chip in the dataset's color with text that clears WCAG AA on it.
 * Solid in the theme's variant, or a tint of it when `tinted`; the text is
 * the theme's variant when it reads, otherwise white or ink.
 */
export function chipColors(style: DsStyle, isDark: boolean, tinted = false): ChipStyle {
  if (!isDark) {
    if (!tinted) return { backgroundColor: style.light, color: style.onLight };
    const backgroundColor = style.lightAlpha(0.1);
    return { backgroundColor, color: readableOn(compositeOver(backgroundColor, SURFACE_LIGHT), [style.light, solidOn(style.dark, SURFACE_LIGHT)]) };
  }
  const backgroundColor = style.darkAlpha(tinted ? 0.18 : 0.25);
  return { backgroundColor, color: readableOn(compositeOver(backgroundColor, SURFACE_DARK), [solidOn(style.dark, SURFACE_DARK), style.light]) };
}

/**
 * The theme's variant as a text color when it clears WCAG AA on the theme
 * surface. `{}` otherwise, so the element keeps its normal text color and the
 * dataset color stays on the dot or border beside it.
 */
export function textColors(style: DsStyle, isDark: boolean): { color: string } | Record<string, never> {
  const surface = isDark ? SURFACE_DARK : SURFACE_LIGHT;
  const variant = solidOn(isDark ? style.dark : style.light, surface);
  return contrastRatio(variant, surface) >= AA_TEXT ? { color: variant } : {};
}

function hexToRgba(hex: string, alpha: number): string {
  // A single-hex spec yields an rgba() dark variant; alpha derives from the
  // base hex (see normalizeSpec), never from an rgba() string.
  if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return hex;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function makeDsStyle(spec?: DatasetColorSpec, fallbackLight = '#3366ff'): DsStyle {
  const pair = normalizeSpec(spec, fallbackLight);
  return {
    color: pair.light,
    light: pair.light,
    dark: pair.dark,
    lightAlpha: (a: number) => hexToRgba(pair.light, a),
    darkAlpha: (a: number) => hexToRgba(pair.darkBase, a),
    onLight: readableOn(solidOn(pair.light, SURFACE_LIGHT)),
    onDark: readableOn(solidOn(pair.dark, SURFACE_DARK)),
  };
}

// `darkBase` is the hex the dark variant's alpha tints derive from: the dark
// variant itself may be an rgba() (single-hex spec, or a pair with only a
// light value), which must never be fed back through hexToRgba.
function normalizeSpec(spec: DatasetColorSpec | undefined, fallback: string): { light: string; dark: string; darkBase: string } {
  if (spec == null) {
    return { light: fallback, dark: hexToRgba(fallback, 0.85), darkBase: fallback };
  }
  if (typeof spec === 'string') {
    // Single hex applies to both modes, but dark mode needs the
    // alpha-blended fallback for contrast on dark surfaces.
    return { light: spec, dark: hexToRgba(spec, 0.85), darkBase: spec };
  }
  // Pair case: delegate to glossarist-js's resolveColor so the canonical
  // "missing mode returns null" rule stays in one place. concept-browser
  // then fills in any null with the other mode's value.
  const light = resolveColorGlossarist(spec, 'light') ?? spec.dark ?? fallback;
  const dark = resolveColorGlossarist(spec, 'dark') ?? spec.light ?? hexToRgba(light, 0.85);
  return { light, dark, darkBase: /^#[0-9a-fA-F]{6}$/.test(dark) ? dark : light };
}

export function paletteColor(index: number): string {
  return PALETTE[index % PALETTE.length];
}

export function useDsStyle() {
  const cache = new Map<string, DsStyle>();
  const ui = useUiStore();

  function getStyle(registerId: string): DsStyle {
    const cached = cache.get(registerId);
    if (cached) return cached;

    const store = useVocabularyStore();
    const ds = store.datasetList.find(d => d.id === registerId);
    const declared = ds?.manifest?.color;
    const fallback = paletteColor(store.datasetList.findIndex(d => d.id === registerId));
    const style = makeDsStyle(declared, fallback);
    cache.set(registerId, style);
    return style;
  }

  function getColor(registerId: string): string {
    return getStyle(registerId).color;
  }

  /** A chip in the dataset's color with text that clears WCAG AA on it (see chipColors). */
  function badgeStyle(registerId: string, tinted = false): ChipStyle {
    return chipColors(getStyle(registerId), ui.isDark, tinted);
  }

  /** The variant as text when it is readable in the current theme, `{}` otherwise (see textColors). */
  function textStyle(registerId: string): { color: string } | Record<string, never> {
    return textColors(getStyle(registerId), ui.isDark);
  }

  return { getStyle, getColor, badgeStyle, textStyle, paletteColor, makeDsStyle };
}
