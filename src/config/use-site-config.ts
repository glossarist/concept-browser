import { ref, computed } from 'vue';
import type { PageConfig, SiteColors } from './types';
import type { DatasetGroup } from './types';
import { synthesizePages } from './page-types';
import { locale } from '../i18n';
import { buildFontVariables, type BrandingFontsLike } from '../utils/font-variables';
import { renderBrandColorRules } from '../utils/brand-colors';

export interface RuntimeSiteConfig {
  id: string;
  domain: string;
  uriBase?: string;
  title: string;
  subtitle?: string;
  description?: string;
  translations?: Record<string, { title?: string; subtitle?: string; description?: string }>;
  datasetTranslations?: Record<string, Record<string, { title?: string; description?: string }>>;
  datasets: string[];
  datasetGroups?: DatasetGroup[];
  defaultDataset?: string;
  uiLanguages?: { code: string; label: string }[];
  branding?: {
    primaryColor?: string;
    /** Accent for the dark theme; defaults to primaryColor. */
    darkPrimaryColor?: string;
    darkColor?: string;
    fonts?: {
      title?: { family: string; source: string; weights?: number[]; url?: string; category?: 'serif' | 'sans-serif' | 'monospace' };
      heading?: { family: string; source: string; weights?: number[]; url?: string; category?: 'serif' | 'sans-serif' | 'monospace' };
      header?: { family: string; source: string; weights?: number[]; url?: string; category?: 'serif' | 'sans-serif' | 'monospace' }; // deprecated alias for heading
      body?: { family: string; source: string; weights?: number[]; url?: string; category?: 'serif' | 'sans-serif' | 'monospace' };
      mono?: { family: string; source: string; weights?: number[]; url?: string; category?: 'serif' | 'sans-serif' | 'monospace' };
    };
    logo?: { path: string; alt: string; url?: string; light?: string; dark?: string };
    footerLogo?: { path: string; alt: string; url?: string; light?: string; dark?: string };
    ownerName?: string;
    ownerUrl?: string;
    hostedBy?: { name?: string; url: string; logo: string; prefix?: string };
  };
  analytics?: { googleAnalyticsId?: string };
  features?: Record<string, unknown>;
  social?: Record<string, string>;
  nav?: { label: string; route: string }[];
  footerNav?: { label: string; route: string }[];
  defaults?: { language?: string; languageOrder?: string[]; mainLanguages?: string[] };
  email?: string;
  pages?: PageConfig[];
  contributors?: { name: string; role?: string; organization?: string; url?: string; email?: string }[];
  copyright?: string;
  colors?: SiteColors;
}

const siteConfig = ref<RuntimeSiteConfig | null>(null);
const loaded = ref(false);

function loadFont(font: { family: string; source: string; weights?: number[]; url?: string }) {
  if (font.source === 'google') {
    const familySlug = font.family.replace(/ /g, '+');
    // Match by family name substring — build-time HTML uses combined URLs
    if (document.querySelector(`link[href*="family=${familySlug}"]`)) return;

    const w = (font.weights || [400, 700]).join(';');
    const href = `https://fonts.googleapis.com/css2?family=${familySlug}:wght@${w}&display=swap`;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'style';
    link.href = href;
    link.onload = () => { link.rel = 'stylesheet'; };
    document.head.appendChild(link);
  }
  if (font.source === 'url' && font.url) {
    const existing = document.querySelector(`link[href="${font.url}"]`);
    if (existing) return;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'style';
    link.href = font.url;
    link.onload = () => { link.rel = 'stylesheet'; };
    document.head.appendChild(link);
  }
}

// The brand colors go into a stylesheet scoped per theme (see
// utils/brand-colors.ts) — never inline on <html>, which would outrank the
// dark-theme rules.
const BRAND_STYLE_ID = 'brand-color-rules';

export function applyBranding(config: RuntimeSiteConfig) {
  const root = document.documentElement;
  const b = config.branding;
  if (!b) return;

  const colorRules = renderBrandColorRules(b);
  if (colorRules) {
    let el = document.getElementById(BRAND_STYLE_ID);
    if (!el) {
      el = document.createElement('style');
      el.id = BRAND_STYLE_ID;
      document.head.appendChild(el);
    }
    el.textContent = colorRules;
  }

  if (b.fonts && (b.fonts.title || b.fonts.heading || b.fonts.header || b.fonts.body || b.fonts.mono)) {
    // Load declared Google Fonts first so the brand stack resolves
    // without flashing the fallback.
    if (b.fonts.title) loadFont(b.fonts.title);
    const headingFont = b.fonts.heading ?? b.fonts.header;
    if (headingFont) loadFont(headingFont);
    if (b.fonts.body) loadFont(b.fonts.body);
    if (b.fonts.mono) loadFont(b.fonts.mono);

    // Single SSOT — same shape as Default.astro's inline <style>.
    const vars = buildFontVariables(b.fonts as BrandingFontsLike);
    for (const [k, v] of Object.entries(vars)) {
      root.style.setProperty(k, v);
    }
  }
}

async function loadConfig(): Promise<RuntimeSiteConfig | null> {
  if (loaded.value) return siteConfig.value;
  try {
    const inline = document.getElementById('site-config-json');
    if (inline?.textContent) {
      siteConfig.value = JSON.parse(inline.textContent);
    } else {
      const resp = await fetch(`${import.meta.env.BASE_URL}site-config.json`);
      if (resp.ok) {
        siteConfig.value = await resp.json();
      }
    }
    if (siteConfig.value) applyBranding(siteConfig.value);
  } catch {
    // Non-critical
  }
  loaded.value = true;
  return siteConfig.value;
}

function synthesizeGlobalPages(features?: Record<string, unknown>, pages?: PageConfig[]): PageConfig[] {
  const declared = pages?.filter(p => !p.datasetScoped) ?? [];
  const declaredRoutes = new Set(declared.map(p => p.route));

  const synthesized = synthesizePages('global', features, declaredRoutes)
    .map(p => ({ type: p.type, route: p.route, title: p.title, icon: p.icon }));

  return [...synthesized, ...declared];
}

function synthesizeDatasetPages(features?: Record<string, unknown>, pages?: PageConfig[]): PageConfig[] {
  const declared = pages?.filter(p => p.datasetScoped) ?? [];
  const declaredRoutes = new Set(declared.map(p => p.route));

  const synthesized = synthesizePages('dataset', features, declaredRoutes)
    .map(p => ({
      type: p.type,
      route: p.route,
      title: p.title,
      icon: p.icon,
      datasetScoped: true as const,
    }));

  return [...synthesized, ...declared];
}

export function useSiteConfig() {
  const config = computed(() => siteConfig.value);
  const visibleDatasets = computed(() => siteConfig.value?.datasets ?? []);

  const localizedTitle = computed(() => {
    const tr = siteConfig.value?.translations?.[locale.value];
    return tr?.title ?? siteConfig.value?.title ?? 'Glossarist';
  });

  const localizedSubtitle = computed(() => {
    const tr = siteConfig.value?.translations?.[locale.value];
    return tr?.subtitle ?? siteConfig.value?.subtitle;
  });

  const localizedDescription = computed(() => {
    const tr = siteConfig.value?.translations?.[locale.value];
    return tr?.description ?? siteConfig.value?.description;
  });

  function localizedDatasetField(datasetId: string, field: 'title' | 'description', fallback?: string): string {
    const tr = siteConfig.value?.datasetTranslations?.[datasetId]?.[locale.value];
    return tr?.[field] ?? fallback ?? '';
  }

  const globalPages = computed<PageConfig[]>(() =>
    synthesizeGlobalPages(siteConfig.value?.features, siteConfig.value?.pages),
  );

  const datasetPages = computed<PageConfig[]>(() =>
    synthesizeDatasetPages(siteConfig.value?.features, siteConfig.value?.pages),
  );

  return { config, visibleDatasets, localizedTitle, localizedSubtitle, localizedDescription, localizedDatasetField, loadConfig, globalPages, datasetPages, datasetGroups: computed(() => siteConfig.value?.datasetGroups) };
}
