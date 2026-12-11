import { describe, it, expect } from 'vitest';
import { makeDsStyle, paletteColor, relativeLuminance, contrastRatio, compositeOver, chipColors, textColors } from '../utils/dataset-style';

describe('makeDsStyle', () => {
  it('returns color, light, and dark variants', () => {
    const style = makeDsStyle('#3366ff');
    expect(style.color).toBe('#3366ff');
    expect(style.light).toBe('#3366ff');
    expect(style.dark).toMatch(/^rgba\(51, 102, 255, 0\.85\)$/);
  });

  it('lightAlpha produces rgba with the given alpha', () => {
    const style = makeDsStyle('#d97706');
    expect(style.lightAlpha(0.1)).toContain('0.1)');
  });

  it('darkAlpha produces rgba with the given alpha', () => {
    const style = makeDsStyle('#d97706');
    expect(style.darkAlpha(0.85)).toContain('0.85)');
  });

  it('accepts { light, dark } color spec', () => {
    const style = makeDsStyle({ light: '#FF0000', dark: '#FF5555' });
    expect(style.light).toBe('#FF0000');
    expect(style.dark).toBe('#FF5555');
  });
});

describe('paletteColor', () => {
  it('returns correct color for index 0', () => {
    expect(paletteColor(0)).toBe('#3366ff');
  });

  it('returns correct color for index 3', () => {
    expect(paletteColor(3)).toBe('#8b5cf6');
  });

  it('cycles through palette for indices beyond length', () => {
    expect(paletteColor(12)).toBe(paletteColor(0));
    expect(paletteColor(13)).toBe(paletteColor(1));
  });
});
describe('dataset color contrast', () => {
  // The edition colors of a real deployment, oldest editions last in each
  // series: the light variants of the older editions are light grays.
  const EDITIONS: Record<string, [string, string]> = {
    'viml-2022': ['#004996', '#3B82F6'],
    'viml-2013': ['#6B7280', '#9CA3AF'],
    'viml-2000': ['#9CA3AF', '#B0BEC5'],
    'viml-1968': ['#D1D5DB', '#E5E7EB'],
    'vim-2012': ['#005A9C', '#2196F3'],
    'vim-1984': ['#D8E0E5', '#E8EEF1'],
    'oiml-complete': ['#15803D', '#4ADE80'],
  };
  const AA = 4.5;
  const LIGHT = '#ffffff';
  const DARK = '#18294a';

  it('measures luminance and contrast the WCAG way', () => {
    expect(relativeLuminance('#000000')).toBe(0);
    expect(relativeLuminance('#ffffff')).toBeCloseTo(1, 5);
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrastRatio('#004996', '#ffffff')).toBeCloseTo(8.8, 0);
  });

  it('composites a tint over its surface', () => {
    expect(compositeOver('rgba(0, 73, 150, 0)', LIGHT)).toBe(LIGHT);
    expect(compositeOver('rgba(0, 73, 150, 1)', LIGHT)).toBe('#004996');
    expect(compositeOver('rgba(0, 0, 0, 0.5)', '#ffffff')).toBe('#808080');
  });

  it('picks chip text that clears AA on the light variant, solid or not', () => {
    expect(makeDsStyle({ light: '#004996', dark: '#3B82F6' }).onLight).toBe('#ffffff');
    expect(makeDsStyle({ light: '#D1D5DB', dark: '#E5E7EB' }).onLight).toBe('#0a1628');
  });

  it.each(Object.entries(EDITIONS))('%s: chip text clears AA in both themes, solid and tinted', (_id, [light, dark]) => {
    const style = makeDsStyle({ light, dark });
    for (const tinted of [false, true]) {
      for (const isDark of [false, true]) {
        const chip = chipColors(style, isDark, tinted);
        const surface = isDark ? DARK : LIGHT;
        const bg = chip.backgroundColor.startsWith('#') ? chip.backgroundColor : compositeOver(chip.backgroundColor, surface);
        expect(contrastRatio(chip.color, bg)).toBeGreaterThanOrEqual(AA);
      }
    }
  });

  it('uses the variant as text only when it is readable on the theme surface', () => {
    const current = makeDsStyle({ light: '#004996', dark: '#3B82F6' });
    expect(textColors(current, false)).toEqual({ color: '#004996' });
    const oldest = makeDsStyle({ light: '#D1D5DB', dark: '#E5E7EB' });
    expect(textColors(oldest, false)).toEqual({});
    expect(textColors(oldest, true)).toEqual({ color: '#E5E7EB' });
  });

  it('keeps every text color it returns at AA or better', () => {
    for (const [light, dark] of Object.values(EDITIONS)) {
      const style = makeDsStyle({ light, dark });
      for (const isDark of [false, true]) {
        const text = textColors(style, isDark);
        if ('color' in text) {
          expect(contrastRatio(text.color, isDark ? DARK : LIGHT)).toBeGreaterThanOrEqual(AA);
        }
      }
    }
  });
});

describe('dataset color contrast with a single-hex spec', () => {
  // README: `color: "#2563eb"` — one hex for both themes; the dark variant
  // is that hex at 0.85 alpha over the dark surface.
  it('measures the rgba dark variant as it paints', () => {
    const style = makeDsStyle('#2563eb');
    expect(style.onDark).toBe('#ffffff');
    // darkAlpha used to feed the rgba() dark variant back through a hex parser.
    expect(style.darkAlpha(0.25)).toBe('rgba(37, 99, 235, 0.25)');
    expect(contrastRatio(chipColors(style, true).color, compositeOver(chipColors(style, true).backgroundColor, '#18294a'))).toBeGreaterThanOrEqual(4.5);
    // #2563eb composited on the dark surface measures about 2.1:1: not text.
    expect(textColors(style, true)).toEqual({});
    expect(textColors(style, false)).toEqual({ color: '#2563eb' });
  });
});
