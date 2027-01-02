<script setup lang="ts">
/**
 * FormulaExpression — renders one formula expression in its notation.
 *
 * Uses Plurimath (the project's existing math library, NOT KaTeX) to
 * render the notations the plurimath-ts runtime reads (asciimath, latex,
 * mathml, html, unicode, omml, unitsml). Plurimath output includes
 * semantic MathML for screen readers as a by-product of its internal
 * pipeline, so no extra a11y work is needed.
 *
 * The notation vocabulary is the concept-model FormulaNotation (the
 * Plurimath VALID_TYPES set: 13 notations). A notation the JS runtime does
 * not read (pma, openmath, content_mathml, lean, metamath, typst), a
 * missing notation, or a render failure displays the raw source in an
 * escaped <code> element — never injected as HTML.
 *
 * The expression is a LocalizedString — different locales can name
 * variables in their local language while keeping the same notation type.
 */
import { computed, ref, watch, onMounted } from 'vue';
import type { LocalizedString, FormulaNotation } from '../../adapters/non-verbal/types';
import { pickLocaleMap, localeToBcp47 } from '../../utils/locale';
import { loadPlurimath } from '../../utils/plurimath';

const props = defineProps<{
  expression: LocalizedString | null;
  notation: FormulaNotation | null;
  locale: string;
  fallbackChain?: readonly string[];
}>();

const resolved = computed(() => pickLocaleMap(props.expression ?? undefined, props.locale, props.fallbackChain));
const html = ref<string>('');
const raw = ref<string>('');
const lang = computed(() => resolved.value ? localeToBcp47(resolved.value.locale) : undefined);

/** The input formats @plurimath/plurimath reads (plurimath-ts FORMATS). */
const PLURIMATH_FORMATS: ReadonlySet<string> = new Set([
  'asciimath',
  'latex',
  'mathml',
  'html',
  'unicode',
  'omml',
  'unitsml',
]);

async function render() {
  const r = resolved.value;
  html.value = '';
  raw.value = '';
  if (!r) return;
  if (!props.notation || !PLURIMATH_FORMATS.has(props.notation)) {
    raw.value = r.text;
    return;
  }
  try {
    const Plurimath = await loadPlurimath();
    const p = new Plurimath(r.text, props.notation);
    html.value = p.toMathml().replace('display="block"', 'display="inline"').trim();
  } catch {
    raw.value = r.text;
  }
}

onMounted(render);
watch([resolved, () => props.notation], render);
</script>

<template>
  <span class="formula__expression" :lang="lang">
    <span v-if="html" v-html="html"></span>
    <code v-else-if="raw" class="formula-fallback">{{ raw }}</code>
  </span>
</template>

<style scoped>
.formula__expression {
  display: inline-block;
  font-family: 'Latin Modern Math', 'STIX Two Math', serif;
}
.formula-fallback {
  font-family: var(--font-mono, monospace);
  background: var(--surface-alt, #f5f5f5);
  padding: 0.125rem 0.375rem;
  border-radius: 0.25rem;
  font-size: 0.875rem;
}
</style>
