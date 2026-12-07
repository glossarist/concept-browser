import { describe, it, expect, beforeEach } from 'vitest';
import { renderBrandColorRules } from '../utils/brand-colors';
import { applyBranding, type RuntimeSiteConfig } from '../config/use-site-config';

describe('renderBrandColorRules', () => {
  it('emits nothing when no color is declared', () => {
    expect(renderBrandColorRules({})).toBe('');
    expect(renderBrandColorRules(null)).toBe('');
    expect(renderBrandColorRules(undefined)).toBe('');
  });

  it('scopes the light accent to html:not(.dark) so it cannot leak into dark mode', () => {
    const css = renderBrandColorRules({ primaryColor: '#004996' });
    expect(css).toContain('html:not(.dark){--brand-primary:#004996;--brand-primary-rgb:0, 73, 150}');
    expect(css).not.toMatch(/^:root\{--brand-primary/);
  });

  it('falls back to primaryColor for the dark accent, preserving current consumers', () => {
    const css = renderBrandColorRules({ primaryColor: '#004996' });
    expect(css).toContain('html.dark{--brand-primary:#004996;--brand-primary-rgb:0, 73, 150}');
  });

  it('uses darkPrimaryColor for the dark theme when declared', () => {
    const css = renderBrandColorRules({ primaryColor: '#004996', darkPrimaryColor: '#61b4ff' });
    expect(css).toContain('html:not(.dark){--brand-primary:#004996;');
    expect(css).toContain('html.dark{--brand-primary:#61b4ff;--brand-primary-rgb:97, 180, 255}');
  });

  it('emits the button color for both themes', () => {
    const css = renderBrandColorRules({ darkColor: '#003369' });
    expect(css).toBe(':root,html.dark{--brand-dark:#003369}');
  });

  it('skips a value that is not a 6-digit hex rather than emitting a broken rgb triplet', () => {
    expect(renderBrandColorRules({ primaryColor: 'red' })).toBe('');
    expect(renderBrandColorRules({ primaryColor: '#004996', darkPrimaryColor: 'rebeccapurple' }))
      .not.toContain('html.dark');
  });
});

describe('applyBranding', () => {
  const configFor = (branding: Record<string, unknown>): RuntimeSiteConfig => ({
    id: 'test',
    domain: 'example.org',
    title: 'Test',
    datasets: [],
    branding,
  }) as unknown as RuntimeSiteConfig;

  beforeEach(() => {
    document.head.innerHTML = '';
    document.documentElement.removeAttribute('style');
    document.documentElement.classList.remove('dark');
  });

  it('writes the colors into a theme-scoped stylesheet, not inline on <html>', () => {
    applyBranding(configFor({ primaryColor: '#004996', darkPrimaryColor: '#61b4ff', darkColor: '#003369' }));

    const el = document.getElementById('brand-color-rules');
    expect(el?.textContent).toContain('html:not(.dark){--brand-primary:#004996;');
    expect(el?.textContent).toContain('html.dark{--brand-primary:#61b4ff;');
    expect(document.documentElement.style.getPropertyValue('--brand-primary')).toBe('');
    expect(document.documentElement.style.getPropertyValue('--brand-dark')).toBe('');
  });

  it('updates the existing element instead of stacking a second one', () => {
    applyBranding(configFor({ primaryColor: '#004996' }));
    applyBranding(configFor({ primaryColor: '#017abe' }));

    expect(document.querySelectorAll('#brand-color-rules')).toHaveLength(1);
    expect(document.getElementById('brand-color-rules')?.textContent).toContain('--brand-primary:#017abe');
  });

  it('still writes the font variables', () => {
    applyBranding(configFor({
      fonts: { body: { family: 'IBM Plex Sans', source: 'local' } },
    }));
    expect(document.documentElement.style.getPropertyValue('--font-body')).toContain('IBM Plex Sans');
  });
});
