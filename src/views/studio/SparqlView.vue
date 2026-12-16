// SPARQL over the whole register: a small console for the read-only endpoint,
// with three queries that each demonstrate something the register is for —
// one question answered across every edition, the same entry in every
// language, and one term across editions. Results come back as SPARQL JSON.
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { sparqlQuery, sparqlRows, ProblemError, type SparqlTable } from '../../lib/register-api';

const { t } = useI18n();
const { config } = useSiteConfig();
const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));
const route = useRoute();
const router = useRouter();

const PREFIXES = [
  'PREFIX skos: <http://www.w3.org/2004/02/skos/core#>',
  'PREFIX dcterms: <http://purl.org/dc/terms/>',
  'PREFIX gloss: <https://www.glossarist.org/ontologies/>',
  '',
].join('\n');

const examples = computed(() => [
  {
    label: t('studio.sparql.example.editions'),
    query: PREFIXES + 'SELECT ?entry ?definition WHERE {\n  ?entry gloss:identifier "1.1" ; gloss:hasLocalization ?eng .\n  ?eng dcterms:language "eng" ; skos:definition ?definition\n  FILTER(regex(STR(?entry), "vim-[0-9]{4}/concept"))\n} ORDER BY ?entry',
  },
  {
    label: t('studio.sparql.example.multilingual'),
    query: PREFIXES + 'SELECT ?lang ?label ?definition WHERE {\n  ?c gloss:identifier "1.01" ; gloss:hasLocalization ?lc .\n  ?lc dcterms:language ?lang ; skos:prefLabel ?label ; skos:definition ?definition\n  FILTER(regex(STR(?c), "viml-2022"))\n} ORDER BY ?lang',
  },
  {
    label: t('studio.sparql.example.crossTenant'),
    query: PREFIXES + 'SELECT ?entry ?definition WHERE {\n  ?lc skos:prefLabel "calibration"@eng ;\n     gloss:isLocalizationOf ?entry ; skos:definition ?definition\n  FILTER(regex(STR(?entry), "viml-"))\n} ORDER BY ?entry',
  },
]);

function incomingQuery(): string | null {
  const q = route.query.query;
  return typeof q === 'string' && q.trim() ? q : null;
}

const query = ref(incomingQuery() ?? examples.value[0].query);
const table = ref<SparqlTable | null>(null);
const error = ref('');
const running = ref(false);
const elapsed = ref(0);
const copied = ref(false);
const ROW_LIMIT = 200;

async function run() {
  error.value = '';
  table.value = null;
  running.value = true;
  // The URL is the permalink: every run publishes the current query as
  // /sparql?query=… so the address bar (or the copy button) is shareable.
  if (incomingQuery() !== query.value) {
    await router.replace({ path: route.path, query: { ...route.query, query: query.value } });
  }
  const started = performance.now();
  try {
    const json = await sparqlQuery(query.value, base.value);
    table.value = sparqlRows(json);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    elapsed.value = Math.round(performance.now() - started);
    running.value = false;
  }
}

function permalink(): string {
  const href = router.resolve({ path: route.path, query: { ...route.query, query: query.value } }).href;
  return new URL(href, window.location.href).href;
}

async function copyPermalink() {
  try {
    await navigator.clipboard.writeText(permalink());
    copied.value = true;
    setTimeout(() => { copied.value = false; }, 1800);
  } catch {
    // Clipboard is unavailable outside a secure context — the address bar
    // already carries the same permalink.
  }
}

// Deep link (/sparql?query=…): a shared query shows and runs at once.
onMounted(() => {
  if (incomingQuery()) run();
});

watch(() => route.query.query, (incoming) => {
  if (typeof incoming === 'string' && incoming !== query.value) {
    query.value = incoming;
    run();
  }
});

function cell(value: string): string {
  return value.replace(/^https?:\/\/[^/]+\/vocab\//, '');
}

const shownRows = computed(() => table.value?.rows.slice(0, ROW_LIMIT) ?? []);
</script>

<template>
  <div class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mb-2">{{ t('studio.sparql.title') }}</h1>
    <p class="text-sm text-ink-400 max-w-3xl leading-relaxed mb-6">{{ t('studio.sparql.intro') }}</p>

    <div class="flex flex-wrap gap-2 mb-4">
      <button
        v-for="ex in examples"
        :key="ex.label"
        class="text-xs px-3 py-1.5 rounded-full border border-ink-100 text-ink-500 hover:bg-ink-50 transition-colors"
        @click="query = ex.query"
      >{{ ex.label }}</button>
    </div>

    <textarea
      v-model="query"
      rows="10"
      spellcheck="false"
      class="w-full font-mono text-[12.5px] leading-relaxed bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 outline-none focus:ring-2 focus:ring-ink-200"
      data-testid="sparql-query"
    ></textarea>

    <div class="flex items-center gap-3 mt-3 mb-6">
      <button class="btn-primary disabled:opacity-50" :disabled="running" @click="run" data-testid="sparql-run">
        {{ running ? t('studio.sparql.running') : t('studio.sparql.run') }}
      </button>
      <button
        v-if="table"
        class="text-xs px-3 py-1.5 rounded-full border border-ink-100 text-ink-500 hover:bg-ink-50 transition-colors"
        @click="copyPermalink"
        data-testid="sparql-permalink"
      >{{ copied ? t('studio.sparql.copied') : t('studio.sparql.permalink') }}</button>
      <span v-if="table" class="text-xs text-ink-300">{{ t('studio.sparql.rows', { n: String(table.rows.length), ms: String(elapsed) }) }}</span>
    </div>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-5" data-testid="sparql-error">{{ error }}</p>

    <div v-if="table && table.rows.length" class="overflow-x-auto bg-surface-raised border border-ink-100 rounded-xl">
      <table class="w-full text-sm">
        <thead>
          <tr class="border-b border-ink-100">
            <th v-for="v in table.vars" :key="v" class="text-left font-semibold text-ink-500 px-3 py-2 whitespace-nowrap">{{ v }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in shownRows" :key="i" class="border-b border-ink-50 last:border-0">
            <td v-for="v in table.vars" :key="v" class="px-3 py-2 text-ink-600 align-top" :title="row[v]">{{ cell(row[v]) }}</td>
          </tr>
        </tbody>
      </table>
      <p v-if="table.rows.length > ROW_LIMIT" class="text-xs text-ink-300 px-3 py-2">{{ t('studio.sparql.limit', { n: String(ROW_LIMIT) }) }}</p>
    </div>
    <div v-else-if="table" class="text-sm text-ink-400 bg-surface-raised border border-ink-100 rounded-xl px-4 py-3" data-testid="sparql-empty">
      {{ t('studio.sparql.empty') }}
    </div>

    <p class="text-xs text-ink-300 mt-6">{{ t('studio.sparql.endpoint') }}</p>
  </div>
</template>
