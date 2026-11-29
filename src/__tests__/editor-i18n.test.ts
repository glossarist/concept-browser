/**
 * Editor i18n (glossarist-server #47 slice 6).
 *
 * The real value here is the locale matrix: every editor-surface key must
 * resolve in EVERY declared locale file — no silent gaps. The runtime
 * fallback (missing key → English) stays honest, but the matrix test keeps
 * the fallback from becoming the norm for the editor surface.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createRouter, createMemoryHistory, type RouteRecordRaw } from 'vue-router';
import { locale, dir, useI18n } from '../i18n';
import { renderContent } from '../utils/content-renderer';
import EditorHelpView from '../views/editor/EditorHelpView.vue';

// Locale files load through the same vite yaml transform the i18n index uses.
const localeModules = import.meta.glob<{ default: Record<string, string> }>('../i18n/locales/*.yml', { eager: true });

const locales: Record<string, Record<string, string>> = {};
for (const path of Object.keys(localeModules)) {
  const code = path.match(/\/([^/]+)\.yml$/)?.[1];
  if (code) locales[code] = localeModules[path].default ?? {};
}

/**
 * The authoritative locale matrix: glossarist's LANG_CODES
 * (glossarist-ruby lib/glossarist.rb). Keep in sync with that list —
 * this is the "22-language" matrix as the SSOT actually declares it
 * (20 codes; ara is the RTL member — there is no Hebrew-script code).
 */
const LANG_CODES = [
  'eng', 'ara', 'deu', 'fra', 'spa', 'ita', 'jpn', 'kor', 'pol', 'por',
  'srp', 'swe', 'zho', 'rus', 'fin', 'dan', 'nld', 'msa', 'nob', 'nno',
];

const eng = locales.eng ?? {};
const fra = locales.fra ?? {};
const editorKeys = Object.keys(eng).filter((k) => k.startsWith('editor.'));

describe('editor i18n locale matrix', () => {
  it('declares exactly the glossarist LANG_CODES matrix', () => {
    expect(Object.keys(locales).sort()).toEqual([...LANG_CODES].sort());
  });

  it('every editor key carries a non-empty string in every declared locale', () => {
    expect(editorKeys.length).toBeGreaterThan(100);
    const gaps: string[] = [];
    for (const code of Object.keys(locales)) {
      for (const key of editorKeys) {
        const value = locales[code]?.[key];
        if (typeof value !== 'string' || value.length === 0) gaps.push(`${code}/${key}`);
      }
    }
    expect(gaps).toEqual([]);
  });

  it('editor keys do not collide with other namespaces', () => {
    // A key starting with "editor." that is ALSO defined for another surface
    // would be ambiguous about who owns it.
    const nonEditor = Object.keys(eng).filter((k) => !k.startsWith('editor.'));
    for (const key of editorKeys) {
      expect(nonEditor, `eng.yml owns "editor.${key}" once`).not.toContain(key);
    }
  });
});

describe('editor i18n runtime behavior', () => {
  const originalLocale = locale.value;
  afterEach(() => {
    locale.value = originalLocale;
  });

  it('exposes the RTL direction flag: ara is rtl, eng and fra are ltr', () => {
    locale.value = 'ara';
    expect(dir.value).toBe('rtl');
    expect(useI18n().dir.value).toBe('rtl');
    locale.value = 'eng';
    expect(dir.value).toBe('ltr');
    locale.value = 'fra';
    expect(dir.value).toBe('ltr');
  });

  it('only ara is RTL across the declared matrix', () => {
    for (const code of LANG_CODES) {
      locale.value = code;
      expect(dir.value).toBe(code === 'ara' ? 'rtl' : 'ltr');
    }
  });

  it('honest fallback: a key missing from a locale resolves to English', () => {
    const engOnly = Object.keys(eng).find((k) => !(k in fra));
    expect(engOnly).toBeTruthy();
    locale.value = 'fra';
    const { t } = useI18n();
    expect(t(engOnly as string)).toBe(eng[engOnly as string]);
  });

  it('honest fallback: a key missing everywhere resolves to the key itself', () => {
    locale.value = 'fra';
    const { t } = useI18n();
    expect(t('editor.definitely.not.a.key')).toBe('editor.definitely.not.a.key');
  });

  it('interpolates params into editor keys', () => {
    locale.value = 'eng';
    const { t } = useI18n();
    expect(t('editor.edit.title', { id: '7-3' })).toBe('Edit concept 7-3');
    expect(t('editor.collections.indexTruncated', { count: '12' })).toContain('12');
  });

  it('resolves editor keys through every declared locale without hitting the key passthrough', () => {
    // Runtime resolution across the matrix: the editor surface must never
    // show a raw key in any declared locale.
    const { t } = useI18n();
    for (const code of LANG_CODES) {
      locale.value = code;
      for (const key of editorKeys) {
        expect(t(key), `${code}/${key}`).not.toBe(key);
      }
    }
  });
});

describe('content-renderer math path (editor preview pipeline)', () => {
  it('renders asciimath stem: brackets to a math placeholder span', () => {
    const html = renderContent('stem:[x^2 + y^2 = z^2]');
    expect(html).toContain('math-pending');
    expect(html).toContain('data-expr="x^2 + y^2 = z^2"');
    expect(html).toContain('data-format="asciimath"');
  });

  it('renders latexmath brackets with the latex data format', () => {
    const html = renderContent('latexmath:[E = mc^2]');
    expect(html).toContain('data-expr="E = mc^2"');
    expect(html).toContain('data-format="latex"');
  });

  it('keeps plain prose untouched by the math path', () => {
    expect(renderContent('Nothing mathematical here.')).not.toContain('math-pending');
  });
});

describe('EditorHelpView', () => {
  const routes: RouteRecordRaw[] = [
    { path: '/proposals', name: 'proposals', component: { template: '<div />' } },
    { path: '/:pathMatch(.*)*', name: 'catch-all', component: { template: '<div />' } },
  ];

  async function mountHelp() {
    const router = createRouter({ history: createMemoryHistory(), routes });
    router.push('/editor/help');
    await router.isReady();
    const wrapper = mount(EditorHelpView, { global: { plugins: [router] } });
    await flushPromises();
    return wrapper;
  }

  it('renders lifecycle, views, and limits through the i18n layer', async () => {
    locale.value = 'eng';
    const wrapper = await mountHelp();
    expect(wrapper.text()).toContain('Editor help');
    expect(wrapper.text()).toContain('The proposal lifecycle (FERIN)');
    expect(wrapper.text()).toContain('draft');
    expect(wrapper.text()).toContain('under-review');
    expect(wrapper.text()).toContain("Accepted = the proposal's pull request is merged into the dataset repository.");
    expect(wrapper.text()).toContain('Identity is owner-gated');
    expect(wrapper.text()).toContain('Collections are local only');
  });

  it('binds the ltr direction on the section root', async () => {
    locale.value = 'eng';
    const wrapper = await mountHelp();
    expect(wrapper.find('section').attributes('dir')).toBe('ltr');
  });

  it('binds rtl when the locale is ara', async () => {
    locale.value = 'ara';
    const wrapper = await mountHelp();
    expect(wrapper.find('section').attributes('dir')).toBe('rtl');
  });
});
