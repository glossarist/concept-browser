<script setup lang="ts">
import { mapWithConcurrency } from '../lib/concurrency';
/**
 * EditionDiffView (ROADMAP 2.7 P1 — concept-browser#261 third slice).
 *
 * Route: /dataset/:registerId/diff/:fromEdition/:toEdition — edition
 * params are register ids. Directly linkable; offered from the edition
 * series card on DatasetView for lineage groups.
 *
 * Data loading: both editions load through the adapter registry (the
 * from-edition via its own adapter + index + concept fetches — the SPA
 * only preloads the register you came from). lineage.json is read from
 * the to-edition first, falling back to the from-edition. Its rows are
 * the camelCase LineageEdge shape — written from the newer edition's
 * point of view, `toUuid` naming the older concept as `<register>:<id>`
 * — so `orientLineageEdges` turns them into older → newer pairs before
 * the diff resolves them. Honest degradation everywhere: an undeployed
 * from-edition, an absent lineage file, edges that belong to other
 * edition pairs, and unresolved edge endpoints each render their own
 * honest state — nothing is invented, empty stays empty.
 *
 * The field-level diff itself is pure (lib/edition-diff.ts) and reuses
 * the proposal-review projection; before/after cells render through the
 * shared content pipeline so math/tables read as on concept pages.
 */
import { computed, onMounted, ref } from 'vue';
import { useVocabularyStore } from '../stores/vocabulary';
import { getFactory } from '../adapters/factory';
import type { DatasetAdapter } from '../adapters/DatasetAdapter';
import type { Manifest } from '../adapters/types';
import type { JsonLdConcept } from '../adapters/jsonld-types';
import { GL } from '../adapters/wire-keys';
import {
  editionDiff,
  orientLineageEdges,
  parseLineageFile,
  type EditionDiffResult,
  type LineageEdge,
} from '../lib/edition-diff';
import { renderContent } from '../utils/content-renderer';
import { vMath } from '../directives/v-math';
import { useI18n } from '../i18n';

const props = defineProps<{ registerId: string; fromEdition: string; toEdition: string }>();

const { t, dir } = useI18n();
const store = useVocabularyStore();

const loading = ref(true);
const error = ref('');
/** From-edition absent from the deployment's registry — comparison impossible. */
const fromAvailable = ref(true);
const result = ref<EditionDiffResult | null>(null);
const fromManifest = ref<Manifest | null>(null);
const toManifest = ref<Manifest | null>(null);
const droppedRows = ref(0);
/** Lineage rows naming a third edition — another pair's edges, excluded. */
const excludedEdges = ref(0);
/** Index loaded partially on either side — unmatched counts may under-report. */
const indexIncomplete = ref(false);
/** Per side: concept id → primary designation, for unmatched labels. */
const fromLabels = ref<Map<string, string>>(new Map());
const toLabels = ref<Map<string, string>>(new Map());

/** Cap the unmatched lists — honest truncation note when hit. */
/** Document requests in flight at once per edition (two editions load in parallel). */
const CONCEPT_FETCH_CONCURRENCY = 12;
const UNMATCHED_SHOW_LIMIT = 200;

function editionLabel(m: Manifest | null, fallback: string): string {
  return m?.ref ?? m?.title ?? fallback;
}

const fromLabel = computed(() => editionLabel(fromManifest.value, props.fromEdition));
const toLabel = computed(() => editionLabel(toManifest.value, props.toEdition));
const primaryTitle = computed(() => editionLabel(store.manifests.get(props.registerId) ?? null, props.registerId));

/** Every lineage row excluded from the diff: other pairs + unresolvable. */
const excludedEdgeTotal = computed(() => excludedEdges.value + (result.value?.unrelatedEdgeCount ?? 0));

const unmatchedFromShown = computed(() => (result.value ? result.value.unmatchedFrom.slice(0, UNMATCHED_SHOW_LIMIT) : []));
const unmatchedToShown = computed(() => (result.value ? result.value.unmatchedTo.slice(0, UNMATCHED_SHOW_LIMIT) : []));

function isTruncated(list: string[]): boolean {
  return list.length > UNMATCHED_SHOW_LIMIT;
}

/** Pair-header label: resolved identifier, plus the index designation when one exists. */
function pairLabel(pair: { fromIdentifier: string; toIdentifier: string; fromUuid: string; toUuid: string }, side: 'from' | 'to'): string {
  const identifier = side === 'from' ? pair.fromIdentifier : pair.toIdentifier;
  const uuid = side === 'from' ? pair.fromUuid : pair.toUuid;
  const labels = side === 'from' ? fromLabels.value : toLabels.value;
  const term = labels.get(uuid) ?? '';
  const base = identifier !== '' ? identifier : uuid;
  return term !== '' ? `${base} ${term}` : base;
}

async function loadLineageEdges(toBase: string, fromBase: string): Promise<{ edges: LineageEdge[]; found: boolean; dropped: number }> {
  // Prefer the to-edition's file; fall back to the from-edition's.
  for (const base of [toBase, fromBase]) {
    try {
      const res = await fetch(`${base}/lineage.json`);
      if (!res.ok) continue;
      const parsed = parseLineageFile(await res.json());
      return { edges: parsed.edges, found: true, dropped: parsed.dropped };
    } catch {
      // Unparseable body — treat as absent, try the other side.
    }
  }
  return { edges: [], found: false, dropped: 0 };
}

/**
 * Full concept-key set for one edition, as wire concepts: stubs
 * (`gl:identifier` only) from the index for presence/unmatched
 * reporting, with full wire documents fetched for every uuid the
 * lineage edges reference (the diff needs the real localizations).
 */
async function loadConceptSet(
  adapter: DatasetAdapter,
  edgeUuids: ReadonlySet<string>,
): Promise<{ concepts: Map<string, JsonLdConcept>; labels: Map<string, string>; incomplete: boolean }> {
  const concepts = new Map<string, JsonLdConcept>();
  const labels = new Map<string, string>();
  let incomplete = false;

  try {
    await adapter.ensureAllChunksLoaded();
  } catch {
    incomplete = true;
  }

  const summaries = adapter.getConcepts();
  for (const summary of summaries) {
    if (!summary) continue;
    concepts.set(summary.id, { [GL.IDENTIFIER]: summary.id });
    const term = summary.eng || Object.values(summary.designations ?? {})[0] || '';
    if (term !== '') labels.set(summary.id, term);
  }
  if (summaries.some((s) => s == null) || adapter.getConceptCount() > concepts.size) {
    incomplete = true;
  }

  const base = adapter.dataUrl;
  // Bounded: a 1,312-pair comparison is 2,600+ document requests, and an
  // unbounded fan-out made Chromium refuse most of them
  // (ERR_INSUFFICIENT_RESOURCES) — pairs that exist could not be diffed.
  await mapWithConcurrency(
    [...edgeUuids],
    CONCEPT_FETCH_CONCURRENCY,
    async (uuid) => {
      try {
        const res = await fetch(`${base}/concepts/${encodeURIComponent(uuid)}.json`);
        if (!res.ok) return; // stays absent → the pair resolves as missing-*
        concepts.set(uuid, (await res.json()) as JsonLdConcept);
      } catch {
        // Network failure — stays absent, honestly unresolved.
      }
    },
  );

  return { concepts, labels, incomplete };
}

async function load(): Promise<void> {
  loading.value = true;
  error.value = '';
  fromAvailable.value = true;
  result.value = null;
  droppedRows.value = 0;
  excludedEdges.value = 0;
  indexIncomplete.value = false;

  try {
    if (!store.initialized) await store.discoverDatasets();

    // The to-edition is the diff's subject — failing to load it is fatal.
    await store.loadDataset(props.toEdition);
    const toAdapter = store.datasets.get(props.toEdition);
    if (!toAdapter) throw new Error(`Dataset ${props.toEdition} did not load`);
    toManifest.value = toAdapter.manifest;

    // The from-edition degrades honestly when not deployed here.
    let fromAdapter: DatasetAdapter | null = null;
    try {
      await store.loadDataset(props.fromEdition);
      fromAdapter = store.datasets.get(props.fromEdition) ?? null;
      fromManifest.value = fromAdapter?.manifest ?? null;
    } catch {
      fromAvailable.value = false;
    }

    if (!fromAdapter) return;

    const toBase = getFactory().getAdapter(props.toEdition)?.dataUrl ?? `${import.meta.env.BASE_URL}data/${props.toEdition}`;
    const fromBase = getFactory().getAdapter(props.fromEdition)?.dataUrl ?? `${import.meta.env.BASE_URL}data/${props.fromEdition}`;

    const lineage = await loadLineageEdges(toBase, fromBase);
    droppedRows.value = lineage.dropped;

    // Emitted rows are written from the newer edition's side; turn them
    // into older → newer pairs for this diff. Rows naming a third edition
    // belong to another pair and are counted, never paired.
    const oriented = orientLineageEdges(lineage.edges, props.fromEdition, props.toEdition);
    excludedEdges.value = oriented.excludedCount;

    const edgeUuidsFrom = new Set(oriented.edges.map((e) => e.fromUuid));
    const edgeUuidsTo = new Set(oriented.edges.map((e) => e.toUuid));

    const [fromSet, toSet] = await Promise.all([
      loadConceptSet(fromAdapter, edgeUuidsFrom),
      loadConceptSet(toAdapter, edgeUuidsTo),
    ]);
    fromLabels.value = fromSet.labels;
    toLabels.value = toSet.labels;
    indexIncomplete.value = fromSet.incomplete || toSet.incomplete;

    result.value = editionDiff(props.fromEdition, props.toEdition, oriented.edges, fromSet.concepts, toSet.concepts);
  } catch (e) {
    error.value = (e as Error).message;
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8" :dir="dir">
    <!-- Breadcrumb -->
    <nav aria-label="Breadcrumb" class="flex items-center gap-1.5 text-sm text-ink-400 mb-6">
      <router-link :to="{ name: 'home' }" class="hover:text-ink-700 transition-colors">{{ t('nav.home') }}</router-link>
      <span class="text-ink-200">/</span>
      <router-link :to="{ name: 'dataset', params: { registerId } }" class="hover:text-ink-700 transition-colors">{{ primaryTitle }}</router-link>
      <span class="text-ink-200">/</span>
      <span class="text-ink-700">{{ t('editionDiff.breadcrumb') }}</span>
    </nav>

    <!-- Loading -->
    <div v-if="loading" class="space-y-4 py-8">
      <div class="skeleton h-8 w-96"></div>
      <div class="skeleton h-4 w-64"></div>
      <div class="skeleton h-40 w-full"></div>
      <p class="text-sm text-ink-400">{{ t('editionDiff.loading') }}</p>
    </div>

    <!-- Error -->
    <div v-else-if="error" class="max-w-xl mx-auto text-center py-20">
      <div class="card p-8 border-red-200 bg-red-50/50">
        <p class="text-red-700 font-medium mb-1">{{ t('editionDiff.failedToLoad') }}</p>
        <p class="text-sm text-red-600/80">{{ error }}</p>
      </div>
    </div>

    <template v-else>
      <!-- Header -->
      <h1 class="font-title text-3xl text-ink-800 mb-2">{{ t('editionDiff.heading', { from: fromLabel, to: toLabel }) }}</h1>
      <div class="flex flex-wrap items-center gap-2 mb-6 text-sm">
        <router-link :to="{ name: 'dataset', params: { registerId: fromEdition } }" class="badge badge-gray hover:opacity-80 transition-opacity">
          {{ fromLabel }} ({{ fromEdition }})
        </router-link>
        <span class="text-ink-300">&rarr;</span>
        <router-link :to="{ name: 'dataset', params: { registerId: toEdition } }" class="badge badge-gray hover:opacity-80 transition-opacity">
          {{ toLabel }} ({{ toEdition }})
        </router-link>
        <span v-if="toManifest?.conceptCount != null" class="badge badge-blue">{{ toManifest.conceptCount.toLocaleString() }} {{ t('dataset.concepts') }}</span>
      </div>

      <!-- From-edition not deployed: comparison impossible, say so. -->
      <div v-if="!fromAvailable" class="card p-6 mb-6 border-amber-200 bg-amber-50/60">
        <p class="font-medium text-ink-700 mb-1">{{ t('editionDiff.fromNotDeployedTitle') }}</p>
        <p class="text-sm text-ink-500">{{ t('editionDiff.fromNotDeployed', { edition: fromEdition }) }}</p>
      </div>

      <!-- Honest empty state: no lineage edges exist for this dataset. -->
      <div v-else-if="result && !result.hasLineage && excludedEdgeTotal === 0" class="card p-8 text-center">
        <div class="text-ink-200 text-5xl mb-4 font-serif">&empty;</div>
        <p class="text-ink-600 font-medium mb-2">{{ t('editionDiff.noLineage') }}</p>
        <p class="text-sm text-ink-400 max-w-xl mx-auto">
          {{ t('editionDiff.noLineageNote', { register: toEdition }) }}
        </p>
      </div>

      <template v-else-if="result">
        <!-- Honest data-quality hints -->
        <div v-if="droppedRows > 0 || excludedEdgeTotal > 0 || indexIncomplete" class="mb-6 space-y-1">
          <p v-if="droppedRows > 0" class="text-xs text-ink-400">{{ t('editionDiff.droppedRows', { count: String(droppedRows) }) }}</p>
          <p v-if="excludedEdgeTotal > 0" class="text-xs text-ink-400">{{ t('editionDiff.otherEdges', { count: String(excludedEdgeTotal) }) }}</p>
          <p v-if="indexIncomplete" class="text-xs text-ink-400">{{ t('editionDiff.indexIncomplete') }}</p>
        </div>

        <!-- Paired concepts -->
        <section class="mb-10">
          <h2 class="text-xl font-title text-ink-800 mb-4">{{ t('editionDiff.pairsHeading', { count: String(result.pairs.length) }) }}</h2>
          <p v-if="result.pairs.length === 0" class="text-sm text-ink-400">
            {{ t('editionDiff.noResolvablePairs') }}
          </p>
          <div v-for="pair in result.pairs" :key="`${pair.fromUuid}->${pair.toUuid}`" class="card p-4 mb-4">
            <div class="flex flex-wrap items-center gap-2 mb-1">
              <span class="font-medium text-ink-800">{{ pairLabel(pair, 'from') }}</span>
              <span class="text-ink-300">&rarr;</span>
              <router-link
                v-if="pair.status === 'diffed'"
                :to="{ name: 'concept', params: { registerId: toEdition, conceptId: pair.toUuid } }"
                class="concept-link"
              >
                {{ pairLabel(pair, 'to') }}
              </router-link>
              <span v-else class="font-medium text-ink-800">{{ pairLabel(pair, 'to') }}</span>
              <span v-if="pair.kind" class="badge badge-purple">{{ pair.kind }}</span>
            </div>
            <p v-if="pair.note" class="text-sm text-ink-400 mb-2">{{ t('editionDiff.noteLabel') }}: {{ pair.note }}</p>

            <p v-if="pair.status === 'missing-from'" class="text-sm text-amber-700">{{ t('editionDiff.pairMissingFrom', { edition: fromEdition }) }}</p>
            <p v-else-if="pair.status === 'missing-to'" class="text-sm text-amber-700">{{ t('editionDiff.pairMissingTo', { edition: toEdition }) }}</p>

            <template v-else>
              <div v-for="lang in pair.languages" :key="lang.language" class="mb-2">
                <div class="flex items-center gap-2 mb-1">
                  <span class="text-xs font-semibold px-1.5 py-0.5 rounded bg-ink-50 text-ink-500 uppercase">{{ lang.language }}</span>
                  <span v-if="lang.isNewLanguage" class="text-xs text-ink-400">{{ t('editionDiff.addedLanguage') }}</span>
                </div>
                <p v-if="lang.entries.length === 0" class="text-sm text-ink-400">{{ t('editionDiff.noFieldChanges') }}</p>
                <table v-else class="diff" v-math>
                  <thead>
                    <tr>
                      <th>{{ t('editionDiff.colField') }}</th>
                      <th>{{ t('editionDiff.colKind') }}</th>
                      <th>{{ t('editionDiff.colFrom', { edition: fromLabel }) }}</th>
                      <th>{{ t('editionDiff.colFrom', { edition: toLabel }) }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr v-for="(entry, j) in lang.entries" :key="j" :class="['entry', entry.kind]">
                      <td class="field"><code>{{ entry.field }}</code></td>
                      <td><span :class="['badge', entry.kind]">{{ entry.kind }}</span></td>
                      <td class="value" v-html="renderContent(entry.before)"></td>
                      <td class="value" v-html="renderContent(entry.after)"></td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </template>
          </div>
        </section>

        <!-- Unmatched concepts (honest: staged coverage is partial until #39 lands) -->
        <section v-if="result.hasLineage">
          <h2 class="text-xl font-title text-ink-800 mb-1">{{ t('editionDiff.unmatchedHeading') }}</h2>
          <p class="text-sm text-ink-400 mb-4">{{ t('editionDiff.unmatchedNote') }}</p>
          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="card p-4">
              <h3 class="text-sm font-semibold text-ink-600 mb-2">{{ t('editionDiff.unmatchedSide', { edition: fromLabel, count: String(result.unmatchedFrom.length) }) }}</h3>
              <p v-if="result.unmatchedFrom.length === 0" class="text-sm text-ink-400">{{ t('editionDiff.unmatchedNone') }}</p>
              <ul v-else class="unmatched-list">
                <li v-for="uuid in unmatchedFromShown" :key="uuid">
                  <router-link :to="{ name: 'concept', params: { registerId: fromEdition, conceptId: uuid } }" class="concept-link">
                    <code>{{ uuid }}</code>
                    <span v-if="fromLabels.get(uuid)" class="text-ink-400"> {{ fromLabels.get(uuid) }}</span>
                  </router-link>
                </li>
              </ul>
              <p v-if="isTruncated(result.unmatchedFrom)" class="text-xs text-ink-400 mt-2">
                {{ t('editionDiff.unmatchedTruncated', { shown: String(unmatchedFromShown.length), total: String(result.unmatchedFrom.length) }) }}
              </p>
            </div>
            <div class="card p-4">
              <h3 class="text-sm font-semibold text-ink-600 mb-2">{{ t('editionDiff.unmatchedSide', { edition: toLabel, count: String(result.unmatchedTo.length) }) }}</h3>
              <p v-if="result.unmatchedTo.length === 0" class="text-sm text-ink-400">{{ t('editionDiff.unmatchedNone') }}</p>
              <ul v-else class="unmatched-list">
                <li v-for="uuid in unmatchedToShown" :key="uuid">
                  <router-link :to="{ name: 'concept', params: { registerId: toEdition, conceptId: uuid } }" class="concept-link">
                    <code>{{ uuid }}</code>
                    <span v-if="toLabels.get(uuid)" class="text-ink-400"> {{ toLabels.get(uuid) }}</span>
                  </router-link>
                </li>
              </ul>
              <p v-if="isTruncated(result.unmatchedTo)" class="text-xs text-ink-400 mt-2">
                {{ t('editionDiff.unmatchedTruncated', { shown: String(unmatchedToShown.length), total: String(result.unmatchedTo.length) }) }}
              </p>
            </div>
          </div>
        </section>
      </template>
    </template>
  </div>
</template>

<style scoped>
.diff { width: 100%; border-collapse: collapse; margin: 0.4rem 0; }
.diff th, .diff td { text-align: left; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--border-color, #ddd); vertical-align: top; }
.diff .value { max-width: 34rem; white-space: pre-wrap; word-break: break-word; }
.diff .field { word-break: break-word; }
.entry.added { background: var(--positive-bg, #e6f6e6); }
.entry.removed { background: var(--negative-bg, #fbe6e6); }
.entry.changed { background: var(--warning-bg, #fdf3d7); }
.badge { padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.85rem; }
.badge.added { background: var(--positive-bg, #d1f2d1); }
.badge.removed { background: var(--negative-bg, #f2d1d1); }
.badge.changed { background: var(--warning-bg, #f2e3bd); }
.unmatched-list { list-style: none; padding: 0; margin: 0; max-height: 24rem; overflow-y: auto; }
.unmatched-list li { margin: 0.15rem 0; }
.unmatched-list code { font-size: 0.85rem; }
</style>
