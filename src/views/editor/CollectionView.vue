<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { UriRouter } from '../../adapters/UriRouter'
import type { ConceptIndex } from '../../adapters/types'
import { getFactory } from '../../adapters/factory'
import { GL } from '../../adapters/wire-keys'
import type { JsonLdConcept } from '../../adapters/jsonld-types'
import {
  addConceptRef,
  batchChanges,
  collectionsStorageKey,
  conceptRefKey,
  createCollection,
  deleteCollection,
  evaluateFilter,
  loadCollections,
  parseFilterExpression,
  removeConceptRef,
  renameCollection,
  saveCollections,
  setCollectionFilter,
  summarizeChanges,
  type BatchResult,
  type BatchTransform,
  type ChangeSummary,
  type Collection,
  type ConceptRef,
} from '../../lib/editor/collections'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'
import { RELATIONSHIP_TYPES, SOURCE_STATUSES } from '../../lib/editor/concept-form'
import { useI18n } from '../../i18n'
import taxonomyData from '../../data/taxonomies.json'

const { t, dir } = useI18n()

// `/collections` (list) and `/collections/:name` (detail) — one component for both.
const props = defineProps<{ name?: string }>()
const router = useRouter()

interface TaxonomyScheme {
  concepts: Record<string, { prefLabel?: string }>
}
const taxonomies = taxonomyData as unknown as Record<string, TaxonomyScheme>
const ENTRY_STATUSES = Object.keys(taxonomies.entryStatus?.concepts ?? {})

const BATCH_FIELD_PATHS = ['entryStatus', 'languageCode'] as const
const TRANSFORM_KINDS = [
  { kind: 'setEntryStatus', labelKey: 'editor.collections.transform.setEntryStatus' },
  { kind: 'addNote', labelKey: 'editor.collections.transform.addNote' },
  { kind: 'setField', labelKey: 'editor.collections.transform.setField' },
  { kind: 'setSourceStatus', labelKey: 'editor.collections.transform.setSourceStatus' },
  { kind: 'setRelationType', labelKey: 'editor.collections.transform.setRelationType' },
] as const

const collections = ref<Collection[]>([])
const storageError = ref('')
const loading = ref(true)

// ---------------------------------------------------------------------------
// Persistence helpers
// ---------------------------------------------------------------------------

function persist(): void {
  try {
    saveCollections(collections.value)
    storageError.value = ''
  } catch (e) {
    storageError.value = (e as Error).message
  }
}

function reload(): void {
  try {
    collections.value = loadCollections()
    storageError.value = ''
  } catch (e) {
    storageError.value = (e as Error).message
    collections.value = []
  }
}

onMounted(() => {
  reload()
  loading.value = false
})

// ---------------------------------------------------------------------------
// List mode — create
// ---------------------------------------------------------------------------

const newName = ref('')
const newLabel = ref('')
const newError = ref('')

function create(): void {
  newError.value = ''
  try {
    const name = newName.value.trim()
    collections.value = createCollection(collections.value, name, { label: newLabel.value })
    persist()
    newName.value = ''
    newLabel.value = ''
    router.push(`/collections/${encodeURIComponent(name)}`)
  } catch (e) {
    newError.value = (e as Error).message
  }
}

// ---------------------------------------------------------------------------
// Detail mode
// ---------------------------------------------------------------------------

const current = computed<Collection | null>(() => collections.value.find((c) => c.name === props.name) ?? null)

const renameValue = ref('')
const renameError = ref('')

watch(
  () => props.name,
  (name) => {
    renameValue.value = name ?? ''
    renameError.value = ''
    preview.value = null
    submitError.value = ''
    created.value = null
  },
  { immediate: true },
)

function rename(): void {
  if (!current.value) return
  renameError.value = ''
  const target = renameValue.value
  try {
    collections.value = renameCollection(collections.value, current.value.name, target)
    persist()
    router.replace(`/collections/${encodeURIComponent(target.trim())}`)
  } catch (e) {
    renameError.value = (e as Error).message
  }
}

function remove(): void {
  if (!current.value) return
  const doomed = current.value.name
  if (!window.confirm(t('editor.collections.deleteConfirm', { name: doomed, count: String(doomedRefs.value.length) }))) return
  collections.value = deleteCollection(collections.value, doomed)
  persist()
  router.push('/collections')
}

const doomedRefs = computed<ConceptRef[]>(() => current.value?.refs ?? [])

// --- concept refs ----------------------------------------------------------

/** Static-data root for a register — the adapter derivation, no hardcoded host. */
function dataUrl(register: string): string {
  return getFactory().getAdapter(register)?.dataUrl ?? `${import.meta.env.BASE_URL}data/${register}`
}

const docs = ref(new Map<string, JsonLdConcept>())
const docErrors = ref(new Map<string, string>())
const docsLoading = ref(false)

async function loadDocs(): Promise<void> {
  if (!current.value) return
  docsLoading.value = true
  try {
    await Promise.all(
      current.value.refs.map(async (ref) => {
        const key = conceptRefKey(ref)
        if (docs.value.has(key) || docErrors.value.has(key)) return
        try {
          const res = await fetch(`${dataUrl(ref.register)}/concepts/${encodeURIComponent(ref.uuid)}.json`)
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          docs.value.set(key, (await res.json()) as JsonLdConcept)
        } catch (e) {
          docErrors.value.set(key, (e as Error).message)
        }
      }),
    )
  } finally {
    docsLoading.value = false
  }
}

function refTerm(ref: ConceptRef): string {
  const loc = docs.value.get(conceptRefKey(ref))?.[GL.LOCALIZED_CONCEPT]?.eng
  return loc?.[GL.DESIGNATION]?.[0]?.[GL.TERM] ?? ''
}

function filterMatches(ref: ConceptRef): boolean | null {
  const filter = current.value?.filter
  if (!filter || !filterValid.value) return null
  const doc = docs.value.get(conceptRefKey(ref))
  if (!doc) return null
  try {
    return evaluateFilter(doc, filter)
  } catch {
    return null
  }
}

const addPaste = ref('')
const addPasteError = ref('')

/** Registers known to this deployment — a convenience datalist; free text always allowed. */
const knownRegisters = getFactory()
  .getAdapters()
  .map((a) => a.registerId)

function addFromPaste(): void {
  addPasteError.value = ''
  if (!current.value) return
  const text = addPaste.value.trim()
  if (text === '') return
  let ref: ConceptRef | null = null
  // Concept URLs of any deployment parse via the UriRouter SSOT (no hardcoded hosts).
  const parsed = UriRouter.parseUri(text)
  if (parsed) {
    ref = { uuid: parsed.conceptId, register: parsed.registerId }
  } else if (!text.startsWith('http:') && !text.startsWith('https:') && !text.startsWith('urn:')) {
    // Bare concept id — needs the picker register to be filled in.
    const register = pickerRegister.value.trim()
    if (register === '') {
      addPasteError.value = t('editor.collections.notAUrl')
      return
    }
    ref = { uuid: text, register }
  } else {
    addPasteError.value = t('editor.collections.unrecognized')
    return
  }
  try {
    collections.value = addConceptRef(collections.value, current.value.name, ref)
    persist()
    addPaste.value = ''
  } catch (e) {
    addPasteError.value = (e as Error).message
  }
}

const pickerRegister = ref('')
const indexEntries = ref<{ id: string; term: string }[]>([])
const indexQuery = ref('')
const indexLoading = ref(false)
const indexError = ref('')
const INDEX_ROW_LIMIT = 50

async function loadIndex(): Promise<void> {
  indexError.value = ''
  indexEntries.value = []
  const register = pickerRegister.value.trim()
  if (register === '') {
    indexError.value = t('editor.collections.registerFirst')
    return
  }
  indexLoading.value = true
  try {
    const res = await fetch(`${dataUrl(register)}/index.json`)
    if (!res.ok) {
      indexError.value = t('editor.collections.indexUnavailable', { register, status: String(res.status) })
      return
    }
    const index = (await res.json()) as ConceptIndex
    indexEntries.value = (index.concepts ?? [])
      .filter((c): c is NonNullable<ConceptIndex['concepts'][number]> => c != null)
      .map((c) => ({ id: c.id, term: c.eng || c.designations?.eng || Object.values(c.designations ?? {})[0] || '' }))
  } catch (e) {
    indexError.value = (e as Error).message
  } finally {
    indexLoading.value = false
  }
}

const filteredIndex = computed(() => {
  const q = indexQuery.value.trim().toLowerCase()
  const rows = indexEntries.value
  const matching = q === '' ? rows : rows.filter((r) => r.id.toLowerCase().includes(q) || r.term.toLowerCase().includes(q))
  return matching.slice(0, INDEX_ROW_LIMIT)
})

const indexTruncated = computed(() => {
  const q = indexQuery.value.trim().toLowerCase()
  const rows = indexEntries.value
  const matching = q === '' ? rows : rows.filter((r) => r.id.toLowerCase().includes(q) || r.term.toLowerCase().includes(q))
  return matching.length - filteredIndex.value.length
})

function addFromIndex(id: string): void {
  if (!current.value) return
  const register = pickerRegister.value.trim()
  addPasteError.value = ''
  try {
    collections.value = addConceptRef(collections.value, current.value.name, { uuid: id, register })
    persist()
  } catch (e) {
    addPasteError.value = (e as Error).message
  }
}

function removeRef(ref: ConceptRef): void {
  if (!current.value) return
  collections.value = removeConceptRef(collections.value, current.value.name, ref)
  persist()
}

// --- filter expression -----------------------------------------------------

const filterDraft = ref('')
const filterError = ref('')
const filterValid = ref(true)

watch(
  () => current.value?.filter,
  (filter) => {
    filterDraft.value = filter ?? ''
    filterError.value = ''
    filterValid.value = !filterDraft.value || safeParse(filterDraft.value)
  },
  { immediate: true },
)

function safeParse(expr: string): boolean {
  try {
    parseFilterExpression(expr)
    return true
  } catch (e) {
    filterError.value = (e as Error).message
    return false
  }
}

function applyFilter(): void {
  if (!current.value) return
  filterError.value = ''
  if (filterDraft.value.trim() !== '' && !safeParse(filterDraft.value.trim())) {
    filterValid.value = false
    return
  }
  filterValid.value = true
  collections.value = setCollectionFilter(collections.value, current.value.name, filterDraft.value.trim())
  persist()
}

// --- batch panel -----------------------------------------------------------

const batchRegister = ref('')
const batchError = ref('')
// Plain strings: select v-model assigns strings; the computed maps (and the
// pure module validates) the values.
const transformKind = ref('setEntryStatus')
const statusValue = ref(ENTRY_STATUSES[0] ?? 'valid')
const noteContent = ref('')
const fieldPath = ref('entryStatus')
const fieldValue = ref('')
const sourceStatusValue = ref(SOURCE_STATUSES[0]?.type ?? 'identical')
const relationTypeValue = ref(RELATIONSHIP_TYPES[0]?.type ?? 'related_concept')
const preview = ref<{ result: BatchResult; summary: ChangeSummary } | null>(null)
const requester = ref('')
const submitting = ref(false)
const submitError = ref('')
const created = ref<{ id: string; state: string } | null>(null)

const batchRegisters = computed<string[]>(() => [...new Set(doomedRefs.value.map((r) => r.register))])

watch(
  batchRegisters,
  (registers) => {
    if (!registers.includes(batchRegister.value)) batchRegister.value = registers[0] ?? ''
  },
  { immediate: true },
)

const batchTransform = computed<BatchTransform>(() => {
  switch (transformKind.value) {
    case 'addNote':
      return { kind: 'addNote', content: noteContent.value }
    case 'setField':
      return { kind: 'setField', path: fieldPath.value, value: fieldValue.value }
    case 'setSourceStatus':
      return { kind: 'setSourceStatus', value: sourceStatusValue.value }
    case 'setRelationType':
      return { kind: 'setRelationType', value: relationTypeValue.value }
    default:
      return { kind: 'setEntryStatus', value: statusValue.value }
  }
})

const proposalTitle = computed(() => {
  if (!preview.value || !current.value) return ''
  return `${current.value.label || current.value.name} batch: ${preview.value.result.summary}`
})

async function runPreview(): Promise<void> {
  if (!current.value) return
  batchError.value = ''
  preview.value = null
  submitError.value = ''
  created.value = null
  try {
    await loadDocs()
    const result = batchChanges(current.value, batchTransform.value, {
      docs: (ref: ConceptRef) => docs.value.get(conceptRefKey(ref)),
      register: batchRegister.value || undefined,
    })
    // Before-state keyed by uuid → true per-field deltas in the confirmation panel.
    const before = new Map<string, JsonLdConcept | null>()
    for (const ref of current.value.refs) {
      if (batchRegister.value && ref.register !== batchRegister.value) continue
      before.set(ref.uuid, docs.value.get(conceptRefKey(ref)) ?? null)
    }
    const summary = summarizeChanges(result.changes, { before })
    preview.value = { result, summary }
  } catch (e) {
    batchError.value = (e as Error).message
  }
}

async function submitBatch(): Promise<void> {
  if (!preview.value || !current.value) return
  submitError.value = ''
  created.value = null
  if (batchRegister.value === '') {
    submitError.value = t('editor.collections.pickRegister')
    return
  }
  submitting.value = true
  try {
    created.value = await createProposalDraft({
      register: batchRegister.value,
      title: proposalTitle.value,
      requester: requester.value,
      changes: preview.value.result.changes,
    })
  } catch (e) {
    if (e instanceof ProblemError && e.status === 401) {
      submitError.value = t('editor.edit.identityNote', { message: e.message })
    } else if (e instanceof ProblemError && e.status === 409) {
      submitError.value = t('editor.collections.conflictNote', { message: e.message })
    } else {
      submitError.value = (e as Error).message
    }
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="collections" :dir="dir">
    <h1>{{ t('editor.collections.title') }}</h1>
    <p class="hint">
      {{ t('editor.collections.hint', { key: collectionsStorageKey() }) }}
    </p>
    <p v-if="storageError" class="error">{{ storageError }}</p>
    <p v-if="loading" class="hint">{{ t('editor.common.loading') }}</p>

    <template v-else-if="!props.name">
      <form class="create" @submit.prevent="create">
        <label>{{ t('editor.collections.name') }} <input v-model="newName" type="text" required :placeholder="t('editor.collections.namePlaceholder')" /></label>
        <label>{{ t('editor.collections.label') }} <input v-model="newLabel" type="text" :placeholder="t('editor.collections.labelPlaceholder')" /></label>
        <button type="submit">{{ t('editor.collections.create') }}</button>
      </form>
      <p v-if="newError" class="error">{{ newError }}</p>

      <p v-if="collections.length === 0" class="hint">{{ t('editor.collections.empty') }}</p>
      <table v-else class="collection-table">
        <thead>
          <tr>
            <th>{{ t('editor.collections.colName') }}</th>
            <th>{{ t('editor.collections.colLabel') }}</th>
            <th>{{ t('editor.collections.colConcepts') }}</th>
            <th>{{ t('editor.collections.colFilter') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="c in collections" :key="c.name">
            <td><RouterLink :to="`/collections/${encodeURIComponent(c.name)}`">{{ c.name }}</RouterLink></td>
            <td>{{ c.label }}</td>
            <td>{{ c.refs.length }}</td>
            <td><code>{{ c.filter ?? '—' }}</code></td>
          </tr>
        </tbody>
      </table>
    </template>

    <template v-else-if="!current">
      <p class="error">{{ t('editor.collections.notFound', { name: props.name ?? '' }) }}</p>
      <RouterLink to="/collections">{{ t('editor.collections.backToList') }}</RouterLink>
    </template>

    <template v-else>
      <h2>{{ current.label || current.name }}</h2>

      <form class="rename" @submit.prevent="rename">
        <label>{{ t('editor.collections.rename') }} <input v-model="renameValue" type="text" required /></label>
        <button type="submit">{{ t('editor.collections.rename') }}</button>
        <button type="button" class="remove" @click="remove()">{{ t('editor.collections.delete') }}</button>
      </form>
      <p v-if="renameError" class="error">{{ renameError }}</p>

      <fieldset>
        <legend>{{ t('editor.collections.conceptsLegend', { count: String(current.refs.length) }) }}</legend>
        <p v-if="current.refs.length === 0" class="hint">{{ t('editor.collections.noRefs') }}</p>
        <table v-else class="ref-table">
          <thead>
            <tr>
              <th>{{ t('editor.collections.colRegister') }}</th>
              <th>{{ t('editor.collections.colConcept') }}</th>
              <th>{{ t('editor.collections.colTerm') }}</th>
              <th>{{ t('editor.collections.colFilter') }}</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="cref in current.refs" :key="conceptRefKey(cref)">
              <td>{{ cref.register }}</td>
              <td>
                <RouterLink :to="`/dataset/${encodeURIComponent(cref.register)}/concept/${encodeURIComponent(cref.uuid)}`">
                  {{ cref.uuid }}
                </RouterLink>
                <span v-if="docErrors.get(conceptRefKey(cref))" class="meta"> {{ t('editor.collections.notLoaded', { message: docErrors.get(conceptRefKey(cref)) ?? '' }) }}</span>
              </td>
              <td>{{ refTerm(cref) || '—' }}</td>
              <td>
                <span v-if="current.filter && !filterValid" class="meta">{{ t('editor.collections.filterInvalid') }}</span>
                <span v-else-if="filterMatches(cref) === true" class="match">{{ t('editor.collections.match') }}</span>
                <span v-else-if="filterMatches(cref) === false" class="meta">{{ t('editor.collections.excluded') }}</span>
                <span v-else>—</span>
              </td>
              <td><button type="button" class="remove" @click="removeRef(cref)">{{ t('editor.common.remove') }}</button></td>
            </tr>
          </tbody>
        </table>
        <p class="meta">
          <button type="button" :disabled="docsLoading" @click="loadDocs()">
            {{ docsLoading ? t('editor.common.loading') : t('editor.collections.loadDocs') }}
          </button>
          {{ t('editor.collections.loadDocsNote') }}
        </p>
      </fieldset>

      <fieldset>
        <legend>{{ t('editor.collections.addLegend') }}</legend>
        <form class="add" @submit.prevent="addFromPaste">
          <label>{{ t('editor.collections.pasteLabel') }}
            <input v-model="addPaste" type="text" :placeholder="t('editor.collections.pastePlaceholder')" />
          </label>
          <label>{{ t('editor.collections.registerForIds') }}
            <input v-model="pickerRegister" type="text" list="known-registers" :placeholder="t('editor.collections.registerPlaceholder')" />
          </label>
          <datalist id="known-registers">
            <option v-for="r in knownRegisters" :key="r" :value="r" />
          </datalist>
          <div class="row">
            <button type="submit">{{ t('editor.collections.addRef') }}</button>
            <button type="button" :disabled="indexLoading" @click="loadIndex()">
              {{ indexLoading ? t('editor.collections.loadingIndex') : t('editor.collections.loadIndex') }}
            </button>
          </div>
        </form>
        <p v-if="addPasteError" class="error">{{ addPasteError }}</p>
        <p v-if="indexError" class="error">{{ indexError }}</p>
        <template v-if="indexEntries.length > 0">
          <label class="index-query">{{ t('editor.collections.filterIndex') }} <input v-model="indexQuery" type="text" :placeholder="t('editor.collections.indexQueryPlaceholder')" /></label>
          <ul class="index-list">
            <li v-for="entry in filteredIndex" :key="entry.id">
              <span>{{ entry.id }} — {{ entry.term }}</span>
              <button type="button" @click="addFromIndex(entry.id)">{{ t('editor.collections.add') }}</button>
            </li>
          </ul>
          <p v-if="indexTruncated > 0" class="meta">{{ t('editor.collections.indexTruncated', { count: String(indexTruncated) }) }}</p>
        </template>
      </fieldset>

      <fieldset>
        <legend>{{ t('editor.collections.filterLegend') }}</legend>
        <form class="filter" @submit.prevent="applyFilter">
          <label>{{ t('editor.collections.expression') }}
            <input v-model="filterDraft" type="text" :placeholder="t('editor.collections.filterPlaceholder')" />
          </label>
          <p class="meta">{{ t('editor.collections.grammarNote') }}</p>
          <button type="submit">{{ t('editor.collections.applyFilter') }}</button>
        </form>
        <p v-if="filterError" class="error">{{ filterError }}</p>
        <p v-else-if="current.filter" class="meta">
          {{ t('editor.collections.activeFilter') }} <code>{{ current.filter }}</code>
        </p>
      </fieldset>

      <fieldset class="batch">
        <legend>{{ t('editor.collections.batchLegend') }}</legend>
        <p v-if="batchRegisters.length === 0" class="hint">{{ t('editor.collections.addFirst') }}</p>
        <form v-else class="batch-form" @submit.prevent="runPreview">
          <label>{{ t('editor.collections.colRegister') }}
            <select v-model="batchRegister">
              <option v-for="r in batchRegisters" :key="r" :value="r">{{ r }}</option>
            </select>
          </label>
          <label>{{ t('editor.collections.transform') }}
            <select v-model="transformKind">
              <option v-for="tk in TRANSFORM_KINDS" :key="tk.kind" :value="tk.kind">{{ t(tk.labelKey) }}</option>
            </select>
          </label>
          <label v-if="transformKind === 'setEntryStatus'">{{ t('editor.collections.entryStatus') }}
            <select v-model="statusValue">
              <option v-for="s in ENTRY_STATUSES" :key="s" :value="s">{{ s }}</option>
            </select>
          </label>
          <label v-else-if="transformKind === 'setSourceStatus'">{{ t('editor.collections.sourceStatus') }}
            <select v-model="sourceStatusValue">
              <option v-for="s in SOURCE_STATUSES" :key="s.type" :value="s.type">{{ s.label }}</option>
            </select>
          </label>
          <label v-else-if="transformKind === 'setRelationType'">{{ t('editor.collections.relationType') }}
            <select v-model="relationTypeValue">
              <option v-for="rt in RELATIONSHIP_TYPES" :key="rt.type" :value="rt.type">{{ rt.label }}</option>
            </select>
          </label>
          <label v-else-if="transformKind === 'addNote'">{{ t('editor.collections.noteContent') }}
            <textarea v-model="noteContent" rows="3"></textarea>
          </label>
          <template v-else>
            <label>{{ t('editor.collections.field') }}
              <select v-model="fieldPath">
                <option v-for="p in BATCH_FIELD_PATHS" :key="p" :value="p">{{ p }}</option>
              </select>
            </label>
            <label>{{ t('editor.collections.value') }} <input v-model="fieldValue" type="text" /></label>
          </template>
          <div class="row">
            <button type="submit">{{ t('editor.collections.previewChanges') }}</button>
          </div>
        </form>
        <p v-if="batchError" class="error">{{ batchError }}</p>

        <template v-if="preview">
          <div class="preview">
            <p>
              {{ t('editor.collections.previewSummary', { changes: String(preview.summary.total), concepts: String(preview.summary.concepts), summary: preview.result.summary, register: batchRegister }) }}
            </p>
            <table v-if="preview.summary.perField.length > 0" class="summary-table">
              <thead>
                <tr>
                  <th>{{ t('editor.detail.colField') }}</th>
                  <th>{{ t('editor.collections.colConceptsTouched') }}</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in preview.summary.perField" :key="row.field">
                  <td>{{ row.field }}</td>
                  <td>{{ row.count }}</td>
                </tr>
              </tbody>
            </table>
            <p v-else class="hint">{{ t('editor.collections.noPerField') }}</p>
            <div v-if="preview.result.skipped.length > 0">
              <p class="meta">{{ t('editor.collections.skipped', { count: String(preview.result.skipped.length) }) }}</p>
              <ul class="skipped">
                <li v-for="s in preview.result.skipped" :key="conceptRefKey({ uuid: s.uuid, register: s.register })">
                  {{ s.register }}/{{ s.uuid }} — {{ s.reason }}
                </li>
              </ul>
            </div>
            <form class="submit" @submit.prevent="submitBatch">
              <label>{{ t('editor.common.requester') }} <input v-model="requester" type="text" required :placeholder="t('editor.common.requesterPlaceholder')" /></label>
              <p class="meta">{{ t('editor.collections.titleIs') }} <code>{{ proposalTitle }}</code></p>
              <button type="submit" :disabled="submitting || preview.result.changes.length === 0">
                {{ submitting ? t('editor.common.submitting') : t('editor.collections.submitDraft', { count: String(preview.result.changes.length) }) }}
              </button>
            </form>
          </div>
        </template>
      </fieldset>

      <p class="fine-print">{{ t('editor.collections.finePrint') }}</p>
    </template>
  </section>
</template>

<style scoped>
.collections { max-width: 960px; }
.hint, .meta { color: var(--muted-fg, #666); font-size: 0.95rem; }
.error { color: var(--negative-fg, #a11); }
.fine-print { color: var(--muted-fg, #666); font-size: 0.85rem; border-top: 1px solid var(--border-color, #ddd); padding-top: 0.6rem; margin-top: 1rem; }
.create, .rename, .add, .filter, .batch-form, .submit { display: grid; gap: 0.6rem; margin: 0.6rem 0; }
label { display: grid; gap: 0.2rem; }
.row { display: flex; gap: 0.6rem; }
.collection-table, .ref-table, .summary-table { width: 100%; border-collapse: collapse; margin: 0.6rem 0; }
.collection-table th, .collection-table td, .ref-table th, .ref-table td, .summary-table th, .summary-table td {
  text-align: start; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--border-color, #ddd);
}
fieldset { border: 1px solid var(--border-color, #ddd); border-radius: 6px; margin: 1rem 0; padding: 0.8rem; }
legend { font-weight: 600; padding: 0 0.4rem; }
.index-list { list-style: none; margin: 0.4rem 0; padding: 0; }
.index-list li { display: flex; justify-content: space-between; align-items: center; gap: 0.6rem; padding: 0.25rem 0; border-bottom: 1px dotted var(--border-color, #ddd); }
.skipped { font-size: 0.9rem; color: var(--muted-fg, #666); }
.match { color: var(--positive-fg, #171); font-weight: 600; }
.remove { color: var(--negative-fg, #a11); }
.preview { border-top: 1px dashed var(--border-color, #ddd); margin-top: 0.8rem; padding-top: 0.6rem; }
</style>
