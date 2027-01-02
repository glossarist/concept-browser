import { describe, it, expect, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';

// Mock @plurimath/plurimath to avoid loading the Opal runtime in tests.
vi.mock('@plurimath/plurimath', () => ({
  default: class MockPlurimath {
    constructor(private data: string, private format: string) {}
    toMathml() {
      if (this.data === 'ERROR') throw new Error('parse error');
      return `<math xmlns="http://www.w3.org/1998/Math/MathML" display="block"><mi>${this.data}</mi></math>`;
    }
  },
}));

import { FORMULA_NOTATIONS, isFormulaNotation } from '../adapters/non-verbal/types';
import { formulaFromJsonLd } from '../adapters/non-verbal/formula-bridge';
import type { FormulaNotation } from '../adapters/non-verbal/types';
import FormulaExpression from '../components/formula/FormulaExpression.vue';

describe('FormulaNotation vocabulary', () => {
  it('mirrors the 13 Plurimath notations (concept-model FormulaNotation)', () => {
    expect(FORMULA_NOTATIONS).toEqual([
      'omml', 'html', 'latex', 'mathml', 'unitsml', 'unicode', 'asciimath',
      'pma', 'openmath', 'content_mathml', 'lean', 'metamath', 'typst',
    ]);
    expect(FORMULA_NOTATIONS).toContain('unitsml');
  });

  it('recognises notation names only', () => {
    for (const n of FORMULA_NOTATIONS) expect(isFormulaNotation(n)).toBe(true);
    expect(isFormulaNotation('klingon')).toBe(false);
    expect(isFormulaNotation('')).toBe(false);
    expect(isFormulaNotation(null)).toBe(false);
  });
});

describe('formulaFromJsonLd notation handling', () => {
  const doc = (notation?: string) => ({
    '@type': 'gl:Formula',
    'gl:id': 'eq-1',
    'gl:expression': { eng: 'x^2' },
    ...(notation !== undefined ? { 'gl:notation': notation } : {}),
  });

  it('accepts every Plurimath notation common to the formula schema', () => {
    for (const notation of FORMULA_NOTATIONS) {
      const formula = formulaFromJsonLd(doc(notation));
      expect(formula, notation).not.toBeNull();
      expect(formula!.notation).toBe(notation);
    }
  });

  it('preserves a unitsml formula instead of rewriting it to latex', () => {
    const formula = formulaFromJsonLd(doc('unitsml'));
    expect(formula!.notation).toBe('unitsml');
    expect((formula!.expression as Record<string, string>).eng).toBe('x^2');
  });

  it('normalises case and whitespace of the notation', () => {
    expect(formulaFromJsonLd(doc('  LaTeX '))!.notation).toBe('latex');
  });

  it('omits an unknown or missing notation instead of guessing latex', () => {
    expect(formulaFromJsonLd(doc('klingon'))!.notation).toBeNull();
    expect(formulaFromJsonLd(doc())!.notation).toBeNull();
  });
});

describe('FormulaExpression', () => {
  async function render(props: { expression: Record<string, string> | null; notation: FormulaNotation | null }) {
    const wrapper = mount(FormulaExpression, {
      props: { locale: 'eng', ...props },
    });
    await flushPromises();
    return wrapper;
  }

  it('renders a unitsml expression through Plurimath', async () => {
    const wrapper = await render({ expression: { eng: 'unitsml(N)' }, notation: 'unitsml' });
    expect(wrapper.html()).toContain('<math');
    expect(wrapper.find('code.formula-fallback').exists()).toBe(false);
  });

  it('renders the other plurimath-ts input formats (html, omml, unicode)', async () => {
    for (const notation of ['html', 'omml', 'unicode'] as const) {
      const wrapper = await render({ expression: { eng: 'x' }, notation });
      expect(wrapper.html(), notation).toContain('<math');
    }
  });

  it('shows the raw source in an escaped code element for a notation the JS runtime does not read', async () => {
    const wrapper = await render({ expression: { eng: 'x^2 + 1' }, notation: 'typst' });
    const code = wrapper.find('code.formula-fallback');
    expect(code.exists()).toBe(true);
    expect(code.text()).toBe('x^2 + 1');
    expect(wrapper.html()).not.toContain('<math');
  });

  it('escapes the raw fallback — no HTML injection from the expression', async () => {
    const payload = '<img src=x onerror=alert(1)>';
    const wrapper = await render({ expression: { eng: payload }, notation: 'openmath' });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.find('code.formula-fallback').text()).toBe(payload);
  });

  it('falls back to the escaped raw source when Plurimath fails and when notation is null', async () => {
    const failed = await render({ expression: { eng: 'ERROR' }, notation: 'latex' });
    expect(failed.find('code.formula-fallback').text()).toBe('ERROR');

    const missing = await render({ expression: { eng: 'raw expression' }, notation: null });
    expect(missing.find('code.formula-fallback').text()).toBe('raw expression');
  });
});
