<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'
import {
  DESIGNATION_TYPES,
  GRAMMAR_GENDERS,
  GRAMMAR_NUMBERS,
  GRAMMAR_PARTS_OF_SPEECH,
  isDirty,
  needsFallback,
  normalizeLocalization,
  normalizeRelations,
  NORMATIVE_STATUSES,
  primaryTerm,
  RELATIONSHIP_TYPES,
  SOURCE_STATUSES,
  SOURCE_TYPES,
  type ConceptForm,
} from '../../lib/editor/concept-form'
import { availableTranslationLanguages, outdatedAgainst, translationPayload, translationState } from '../../lib/editor/translate'
import { GL } from '../../adapters/wire-keys'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../../adapters/jsonld-types'
import { getFactory } from '../../adapters/factory'
import { useI18n } from '../../i18n'
import { renderContent } from '../../utils/content-renderer'
import { vMath } from '../../directives/v-math'

const { t, dir } = useI18n()

const props = defineProps<{ registerId: string; conceptId: string }>()

/** The editing source language (translate flow compares against it). */
const SOURCE_LANG = 'eng'

const loading = ref(true)
const loadError = ref('')
// Whole wire concept doc — carried so a NEW localization can be proposed
// as a concept-level change (whole doc in the payload's data).
const conceptWire = ref<JsonLdConcept | null>(null)
// Register manifest's declared languages (optional; wire keys are the fallback).
const manifestLanguages = ref<string[]>([])
// Original (pre-edit) source localization — exposed for the eng edit path
// and as the seed source for new localizations.
const engWire = ref<JsonLdLocalizedConcept | null>(null)
// The managed form model: the localization groups plus the concept-level
// relations (isDirty compares the whole composed model).
const form = ref<ConceptForm>({ designations: [], definitions: [], notes: [], examples: [], sources: [], relations: [] })

const requester = ref('')
const saving = ref(false)
const error = ref('')
const created = ref<{ id: string; state: string } | null>(null)

const selectedLang = ref(SOURCE_LANG)
const isTranslation = computed(() => selectedLang.value !== SOURCE_LANG)
const targetWire = computed<JsonLdLocalizedConcept | null>(() => conceptWire.value?.[GL.LOCALIZED_CONCEPT]?.[selectedLang.value] ?? null)
const languages = computed(() => availableTranslationLanguages(conceptWire.value, manifestLanguages.value))
const completeness = computed(() => (isTranslation.value ? translationState(conceptWire.value, selectedLang.value) : null))
const outdatedFlags = computed(() => (isTranslation.value ? outdatedAgainst(engWire.value, targetWire.value) : null))

// Dirty guard (#47 polish): the LAST-LOADED form snapshot — the managed
// projection of the localization as loaded. Unsaved edits are any
// managed-field divergence from it (isDirty on concept-form.ts).
const EMPTY_FORM: ConceptForm = { designations: [], definitions: [], notes: [], examples: [], sources: [], relations: [] }
const snapshotForm = ref<ConceptForm>(EMPTY_FORM)
function rebaseline(): void {
  // Plain-data deep clone: the snapshot must not alias the live form.
  snapshotForm.value = JSON.parse(JSON.stringify(form.value)) as ConceptForm
}
const dirty = computed(() => isDirty(snapshotForm.value, form.value))

// Pending, NOT-YET-APPLIED transitions the guard is holding: a language
// switch (select vetoed) or an in-app route leave (navigation blocked).
const pendingLang = ref<string | null>(null)
const pendingLeave = ref<string | null>(null)
let leaveAllowed = false

function onLangChange(event: Event): void {
  const select = event.target as HTMLSelectElement
  const lang = select.value
  if (!dirty.value || lang === selectedLang.value) {
    selectedLang.value = lang
    return
  }
  // Veto: keep the select on the current language while the inline
  // confirm row asks whether the edits may be discarded.
  select.value = selectedLang.value
  pendingLang.value = lang
}
function confirmSwitch(): void {
  const lang = pendingLang.value
  pendingLang.value = null
  if (lang) selectedLang.value = lang
}
function staySwitch(): void {
  pendingLang.value = null
}

const router = useRouter()
onBeforeRouteLeave((to) => {
  if (leaveAllowed || !dirty.value) return true
  pendingLeave.value = to.fullPath
  return false
})
async function confirmLeave(): Promise<void> {
  const target = pendingLeave.value
  pendingLeave.value = null
  if (target) {
    leaveAllowed = true
    await router.push(target)
  }
}
function stayLeave(): void {
  pendingLeave.value = null
}

const term = computed(() => primaryTerm(form.value))
const actionLabel = computed(() => (isTranslation.value ? `${selectedLang.value} translation edit` : 'editor edit'))
const proposalTitle = computed(() =>
  term.value ? `${props.conceptId}: ${term.value} (${actionLabel.value})` : `${props.conceptId} (${actionLabel.value})`)

/**
 * The managed model for one language: that localization's groups plus
 * the concept-level relations (shared by every localization, so they
 * reload with the form but compare against the same concept doc).
 */
function loadForm(lang: string): ConceptForm {
  return {
    ...normalizeLocalization(conceptWire.value?.[GL.LOCALIZED_CONCEPT]?.[lang] ?? null),
    relations: normalizeRelations(conceptWire.value),
  }
}

watch(selectedLang, (lang) => {
  // Language switches re-load the form from that localization; the
  // snapshot rebaselines so only edits made AFTER the switch count as
  // unsaved.
  form.value = loadForm(lang)
  rebaseline()
  error.value = ''
  created.value = null
})

onMounted(async () => {
  try {
    // Static data lives next to the SPA; the base comes from the adapter
    // registry (BASE_URL-derived), never a hardcoded host.
    const base = getFactory().getAdapter(props.registerId)?.dataUrl
      ?? `${import.meta.env.BASE_URL}data/${props.registerId}`
    const res = await fetch(`${base}/concepts/${props.conceptId}.json`)
    if (!res.ok) {
      loadError.value = t('editor.edit.notFound', { id: props.conceptId, register: props.registerId, status: String(res.status) })
      return
    }
    const json = (await res.json()) as JsonLdConcept
    const localized = json[GL.LOCALIZED_CONCEPT] ?? {}
    const wireLanguages = Object.keys(localized)
    const eng = localized[SOURCE_LANG]
    if (!eng) {
      loadError.value = t('editor.edit.noEngLocalization', { id: props.conceptId, langs: wireLanguages.join(', ') || 'none' })
      return
    }
    conceptWire.value = json
    engWire.value = eng
    form.value = loadForm(SOURCE_LANG)
    rebaseline()
    // Manifest languages extend the selector with declare-but-untranslated
    // languages; the manifest is optional — wire keys alone suffice.
    try {
      const mres = await fetch(`${base}/manifest.json`)
      if (mres.ok) {
        const manifest = (await mres.json()) as { languages?: unknown }
        if (Array.isArray(manifest.languages)) manifestLanguages.value = manifest.languages.map(String)
      }
    } catch {
      // manifest unavailable — selector falls back to the wire keys alone
    }
  } catch (e) {
    loadError.value = (e as Error).message
  } finally {
    loading.value = false
  }
})

function addDesignation(): void {
  form.value.designations.push({
    term: '',
    normativeStatus: NORMATIVE_STATUSES[0] ?? 'preferred',
    type: DESIGNATION_TYPES[0]?.type ?? 'gl:Expression',
    gender: '',
    number: '',
    partOfSpeech: '',
  })
}
function removeDesignation(i: number): void {
  form.value.designations.splice(i, 1)
}

const CONTENT_GROUPS = [
  { key: 'definitions', labelKey: 'editor.edit.definitions' },
  { key: 'notes', labelKey: 'editor.edit.notes' },
  { key: 'examples', labelKey: 'editor.edit.examples' },
] as const
type ContentGroupKey = (typeof CONTENT_GROUPS)[number]['key']

function groupLabel(key: ContentGroupKey): string {
  return t(CONTENT_GROUPS.find((g) => g.key === key)?.labelKey ?? key)
}

function addEntry(key: ContentGroupKey): void {
  form.value[key].push({ content: '' })
}
function removeEntry(key: ContentGroupKey, i: number): void {
  form.value[key].splice(i, 1)
}

function addSource(): void {
  form.value.sources.push({
    type: SOURCE_TYPES[0]?.type ?? 'authoritative',
    status: '',
    source: '',
    clause: '',
    link: '',
    modification: '',
  })
}
function removeSource(i: number): void {
  form.value.sources.splice(i, 1)
}

function addRelation(): void {
  form.value.relations.push({
    type: RELATIONSHIP_TYPES[0]?.type ?? 'related_concept',
    source: '',
    id: '',
    target: '',
  })
}
function removeRelation(i: number): void {
  form.value.relations.splice(i, 1)
}

async function submit(): Promise<void> {
  error.value = ''
  created.value = null
  saving.value = true
  try {
    // All languages route through translationPayload: the eng selection
    // updates the eng localization (identical to the slice-2a path), a
    // translation selection updates the target localization, and a NEW
    // localization is seeded from eng and proposed as a concept-level
    // change (whole concept doc in the payload's data).
    const change = translationPayload({
      uuid: props.conceptId,
      lang: selectedLang.value,
      sourceLangWire: engWire.value,
      targetLangWire: targetWire.value,
      edits: form.value,
      conceptWire: conceptWire.value,
      relations: form.value.relations,
    })
    created.value = await createProposalDraft({
      register: props.registerId,
      title: proposalTitle.value,
      requester: requester.value,
      changes: [change],
    })
    // Submitted edits are no longer unsaved: rebaseline so the guard
    // only fires on edits made after the submission.
    rebaseline()
  } catch (e) {
    if (e instanceof ProblemError && e.status === 401) {
      error.value = t('editor.edit.identityNote', { message: e.message })
    } else {
      error.value = (e as Error).message
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="concept-edit" :dir="dir">
    <h1>{{ t('editor.edit.title', { id: conceptId }) }}</h1>
    <p class="hint">
      {{ t('editor.edit.editsThe') }}
      <!-- :value + @change (not v-model): the guard must be able to
           VETO the switch before it reaches the form model. -->
      <select :value="selectedLang" class="lang-select" :aria-label="t('editor.edit.langToEdit')" @change="onLangChange">
        <option v-for="lang in languages" :key="lang" :value="lang">{{ lang }}</option>
      </select>
      {{ t('editor.edit.localizationOf') }}
      <RouterLink :to="`/dataset/${registerId}/concept/${conceptId}`">{{ conceptId }}</RouterLink>
      {{ t('editor.edit.in') }} <strong>{{ registerId }}</strong>
      {{ t('editor.edit.andSubmits') }}
      <span v-if="languages.length > 0" class="meta">
        {{ t('editor.edit.languagesMeta', { langs: languages.join(', ') }) }}
      </span>
    </p>

    <p v-if="loading" class="hint">{{ t('editor.common.loading') }}</p>
    <p v-else-if="loadError" class="error">{{ loadError }}</p>

    <template v-else>
      <!-- Inline dirty-guard confirm rows (#47 polish): shown when a
           language switch or a route leave is being held because the
           form carries unsaved edits. -->
      <p v-if="pendingLang" class="dirty-confirm" role="alert">
        {{ t('editor.edit.dirtySwitchConfirm', { lang: pendingLang }) }}
        <button type="button" class="discard" @click="confirmSwitch">{{ t('editor.edit.dirtyDiscard') }}</button>
        <button type="button" @click="staySwitch">{{ t('editor.edit.dirtyStay') }}</button>
      </p>
      <p v-else-if="pendingLeave" class="dirty-confirm" role="alert">
        {{ t('editor.edit.dirtyLeaveConfirm') }}
        <button type="button" class="discard" @click="confirmLeave">{{ t('editor.edit.dirtyDiscard') }}</button>
        <button type="button" @click="stayLeave">{{ t('editor.edit.dirtyStay') }}</button>
      </p>

      <form @submit.prevent="submit">
        <fieldset v-if="isTranslation && completeness" class="translation-status">
          <legend>{{ t('editor.edit.translationStatus', { lang: selectedLang }) }}</legend>
          <p class="meta">
            {{
              completeness.exists
                ? t('editor.edit.exists', { lang: selectedLang })
                : t('editor.edit.seeds', { lang: selectedLang })
            }}
          </p>
          <ul class="completeness">
            <li v-for="c in completeness.completeness" :key="c.field" :class="c.state">
              {{ c.field }}: {{ c.state }}
            </li>
          </ul>
          <ul class="outdated">
            <li v-for="f in outdatedFlags ?? []" :key="f.field" :class="{ outdated: f.outdated }">
              <strong>{{ f.field }}{{ f.outdated ? ` — ${t('editor.edit.outdated')}` : '' }}</strong>: {{ f.note }}
            </li>
          </ul>
        </fieldset>

        <fieldset>
          <legend>{{ t('editor.edit.designations') }}</legend>
          <!-- Taxonomy selects carry a free-text fallback: a wire value
               outside the taxonomy renders the select PLUS a pre-filled
               inline input (see the sources group comment) — never a
               silently blank select. -->
          <div v-for="(d, i) in form.designations" :key="i" class="designation">
            <label>{{ t('editor.edit.term') }} <input v-model="d.term" type="text" required /></label>
            <label>{{ t('editor.edit.normativeStatus') }}
              <select v-model="d.normativeStatus">
                <option v-for="s in NORMATIVE_STATUSES" :key="s" :value="s">{{ s }}</option>
              </select>
              <template v-if="needsFallback(NORMATIVE_STATUSES, d.normativeStatus)">
                <input v-model="d.normativeStatus" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.normativeStatus')" />
                <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
              </template>
            </label>
            <label>{{ t('editor.edit.type') }}
              <select v-model="d.type">
                <option v-for="dt in DESIGNATION_TYPES" :key="dt.type" :value="dt.type">{{ dt.label }}</option>
              </select>
              <template v-if="needsFallback(DESIGNATION_TYPES, d.type)">
                <input v-model="d.type" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.type')" />
                <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
              </template>
            </label>
            <button type="button" class="remove" @click="removeDesignation(i)">{{ t('editor.common.remove') }}</button>
            <!-- Grammar fields (#47): the managed strings inside the
                 designation's gl:grammarInfo[0] entry — only the groups
                 the wire shape supports (gender/number/partOfSpeech;
                 the boolean POS flags and extra grammar entries stay
                 preserved-only). Unset fields render blank; a wire
                 value outside its taxonomy gets the #281 free-text
                 fallback like every other taxonomy select. -->
            <div class="designation-grammar">
              <label>{{ t('editor.edit.grammarGender') }}
                <select v-model="d.gender">
                  <option v-for="g in GRAMMAR_GENDERS" :key="g" :value="g">{{ g }}</option>
                </select>
                <template v-if="needsFallback(GRAMMAR_GENDERS, d.gender)">
                  <input v-model="d.gender" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.grammarGender')" />
                  <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
                </template>
              </label>
              <label>{{ t('editor.edit.grammarNumber') }}
                <select v-model="d.number">
                  <option v-for="n in GRAMMAR_NUMBERS" :key="n" :value="n">{{ n }}</option>
                </select>
                <template v-if="needsFallback(GRAMMAR_NUMBERS, d.number)">
                  <input v-model="d.number" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.grammarNumber')" />
                  <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
                </template>
              </label>
              <label>{{ t('editor.edit.partOfSpeech') }}
                <select v-model="d.partOfSpeech">
                  <option v-for="p in GRAMMAR_PARTS_OF_SPEECH" :key="p.type" :value="p.type">{{ p.label }}</option>
                </select>
                <template v-if="needsFallback(GRAMMAR_PARTS_OF_SPEECH, d.partOfSpeech)">
                  <input v-model="d.partOfSpeech" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.partOfSpeech')" />
                  <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
                </template>
              </label>
            </div>
          </div>
          <button type="button" @click="addDesignation()">{{ t('editor.edit.addDesignation') }}</button>
        </fieldset>

        <fieldset v-for="group in CONTENT_GROUPS" :key="group.key">
          <legend>{{ groupLabel(group.key) }}</legend>
          <div v-for="(entry, i) in form[group.key]" :key="i" class="content-entry">
            <textarea v-model="entry.content" rows="4" :aria-label="t('editor.edit.entryAria', { group: groupLabel(group.key), n: String(i + 1) })"></textarea>
            <!-- Read-only preview through the shared content pipeline: the
                 textarea stays plain text; math/tables/lists render exactly
                 as on the concept pages. -->
            <div
              v-if="entry.content.trim() !== ''"
              class="entry-preview"
              v-math
              :aria-label="t('editor.edit.previewAria', { group: groupLabel(group.key), n: String(i + 1) })"
            >
              <span class="preview-label">{{ t('editor.edit.previewLabel') }}</span>
              <!-- eslint-disable-next-line vue/no-v-html — renderContent output is the app's sanctioned HTML -->
              <div class="preview-body" v-html="renderContent(entry.content)"></div>
            </div>
            <button type="button" class="remove" @click="removeEntry(group.key, i)">{{ t('editor.common.remove') }}</button>
          </div>
          <button type="button" @click="addEntry(group.key)">{{ t('editor.edit.addEntry', { group: groupLabel(group.key).toLowerCase() }) }}</button>
        </fieldset>

        <!-- Sources (#47): one entry per gl:source item on the localization.
             The modification field is prose — it gets the same math/content
             preview as the content groups; the citation fields are structured.
             Free-text select fallback: when a wire value is outside its
             taxonomy (e.g. an emitter fallback type, a status the SSOT does
             not know), the select would render blank and the value could
             look lost. Instead the select stays AND an inline free-text
             input pre-filled with the current value is shown with a
             "(value not in taxonomy)" hint — both bind the same field, so
             the value round-trips either way. Nothing is dropped or coerced. -->
        <fieldset>
          <legend>{{ t('editor.edit.sources') }}</legend>
          <div v-for="(s, i) in form.sources" :key="i" class="source-entry">
            <label>{{ t('editor.edit.type') }}
              <select v-model="s.type">
                <option v-for="st in SOURCE_TYPES" :key="st.type" :value="st.type">{{ st.label }}</option>
              </select>
              <template v-if="needsFallback(SOURCE_TYPES, s.type)">
                <input v-model="s.type" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.type')" />
                <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
              </template>
            </label>
            <label>{{ t('editor.edit.sourceRef') }} <input v-model="s.source" type="text" /></label>
            <label>{{ t('editor.edit.sourceClause') }} <input v-model="s.clause" type="text" /></label>
            <label>{{ t('editor.edit.sourceStatus') }}
              <select v-model="s.status">
                <option v-for="st in SOURCE_STATUSES" :key="st.type" :value="st.type">{{ st.label }}</option>
              </select>
              <template v-if="needsFallback(SOURCE_STATUSES, s.status)">
                <input v-model="s.status" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.sourceStatus')" />
                <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
              </template>
            </label>
            <label>{{ t('editor.edit.sourceLink') }} <input v-model="s.link" type="text" /></label>
            <button type="button" class="remove" @click="removeSource(i)">{{ t('editor.common.remove') }}</button>
            <label class="source-modification">{{ t('editor.edit.sourceModification') }}
              <textarea v-model="s.modification" rows="2"></textarea>
            </label>
            <div
              v-if="s.modification.trim() !== ''"
              class="entry-preview"
              v-math
              :aria-label="t('editor.edit.previewAria', { group: t('editor.edit.sources'), n: String(i + 1) })"
            >
              <span class="preview-label">{{ t('editor.edit.previewLabel') }}</span>
              <!-- eslint-disable-next-line vue/no-v-html — renderContent output is the app's sanctioned HTML -->
              <div class="preview-body" v-html="renderContent(s.modification)"></div>
            </div>
          </div>
          <button type="button" @click="addSource()">{{ t('editor.edit.addSource') }}</button>
        </fieldset>

        <!-- Relations (#47): one entry per gl:related item on the CONCEPT.
             Structured fields only — no prose, no preview. -->
        <fieldset>
          <legend>{{ t('editor.edit.relations') }}</legend>
          <div v-for="(r, i) in form.relations" :key="i" class="relation-entry">
            <label>{{ t('editor.edit.type') }}
              <select v-model="r.type">
                <option v-for="rt in RELATIONSHIP_TYPES" :key="rt.type" :value="rt.type">{{ rt.label }}</option>
              </select>
              <template v-if="needsFallback(RELATIONSHIP_TYPES, r.type)">
                <input v-model="r.type" type="text" class="taxonomy-fallback" :aria-label="t('editor.edit.type')" />
                <span class="taxonomy-note">{{ t('editor.edit.notInTaxonomy') }}</span>
              </template>
            </label>
            <label>{{ t('editor.edit.relationRefSource') }} <input v-model="r.source" type="text" /></label>
            <label>{{ t('editor.edit.relationRefId') }} <input v-model="r.id" type="text" /></label>
            <label>{{ t('editor.edit.relationTarget') }} <input v-model="r.target" type="text" /></label>
            <button type="button" class="remove" @click="removeRelation(i)">{{ t('editor.common.remove') }}</button>
          </div>
          <button type="button" @click="addRelation()">{{ t('editor.edit.addRelation') }}</button>
        </fieldset>

        <label>{{ t('editor.common.requester') }} <input v-model="requester" type="text" required :placeholder="t('editor.common.requesterPlaceholder')" /></label>

        <button type="submit" :disabled="saving">{{ saving ? t('editor.common.submitting') : t('editor.edit.submit') }}</button>
      </form>

      <p v-if="error" class="error">{{ error }}</p>
      <p v-else-if="created" class="ok">
        {{ t('editor.edit.createdProposal') }}
        <RouterLink :to="`/proposals/${created.id}`">{{ created.id }}</RouterLink>
        {{ t('editor.common.created') }} ({{ created.state }}).
      </p>

      <p class="fine-print">{{ t('editor.edit.finePrint') }}</p>
    </template>
  </section>
</template>

<style scoped>
.concept-edit { max-width: 860px; }
fieldset { border: 1px solid var(--border-color, #ddd); border-radius: 6px; margin: 1rem 0; padding: 0.8rem; }
legend { font-weight: 600; padding: 0 0.4rem; }
.designation { display: grid; grid-template-columns: 2fr 1fr 1fr auto; gap: 0.6rem; align-items: end; margin-bottom: 0.6rem; }
.designation-grammar { grid-column: 1 / -1; display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 0.6rem; align-items: end; }
.content-entry { display: grid; grid-template-columns: 1fr auto; grid-template-rows: auto auto; gap: 0.6rem; align-items: start; margin-bottom: 0.6rem; }
.content-entry textarea { grid-column: 1; grid-row: 1; }
.content-entry .entry-preview { grid-column: 1; grid-row: 2; }
.content-entry .remove { grid-column: 2; grid-row: 1 / span 2; }
.source-entry { display: grid; grid-template-columns: 2fr 1fr 1fr 1fr 2fr auto; gap: 0.6rem; align-items: end; margin-bottom: 0.6rem; }
.source-entry .source-modification { grid-column: 1 / span 5; }
.source-entry .source-modification textarea { width: 100%; }
.source-entry .entry-preview { grid-column: 1 / span 5; }
.source-entry .remove { grid-column: 6; grid-row: 1 / span 3; }
.relation-entry { display: grid; grid-template-columns: 2fr 1fr 1fr 2fr auto; gap: 0.6rem; align-items: end; margin-bottom: 0.6rem; }
.relation-entry .remove { grid-column: 5; }
.taxonomy-note { display: block; font-size: 0.75rem; color: var(--warning-fg, #b80); }
.taxonomy-fallback { width: 100%; font: inherit; }
.entry-preview { border: 1px dashed var(--border-color, #ddd); border-radius: 4px; padding: 0.5rem 0.7rem; background: var(--preview-bg, #fafafa); }
.preview-label { display: block; font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted-fg, #666); margin-bottom: 0.3rem; }
.preview-body :deep(.concept-table) { border-collapse: collapse; }
.preview-body :deep(.concept-table th), .preview-body :deep(.concept-table td) { border: 1px solid var(--border-color, #ddd); padding: 0.2rem 0.5rem; }
textarea { font-family: inherit; width: 100%; }
form { display: grid; gap: 0.8rem; }
.hint, .meta { color: var(--muted-fg, #666); }
.lang-select { font: inherit; }
.completeness, .outdated { list-style: none; margin: 0.4rem 0; padding: 0; font-size: 0.9rem; }
.completeness .present { color: var(--positive-fg, #171); }
.completeness .missing { color: var(--muted-fg, #666); }
.outdated .outdated { color: var(--negative-fg, #a11); }
.error { color: var(--negative-fg, #a11); }
.ok { color: var(--positive-fg, #171); }
.dirty-confirm { border: 1px solid var(--warning-fg, #b80); border-radius: 6px; background: var(--warning-bg, #fdf3d7); color: var(--warning-fg, #7a5b00); padding: 0.6rem 0.8rem; margin: 0.8rem 0; display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center; }
.dirty-confirm .discard { color: var(--negative-fg, #a11); }
.fine-print { color: var(--muted-fg, #666); font-size: 0.85rem; border-top: 1px solid var(--border-color, #ddd); padding-top: 0.6rem; margin-top: 1rem; }
.remove { color: var(--negative-fg, #a11); }
</style>
