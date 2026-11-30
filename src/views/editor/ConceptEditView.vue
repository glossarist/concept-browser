<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter } from 'vue-router'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'
import {
  DESIGNATION_TYPES,
  isDirty,
  normalizeLocalization,
  NORMATIVE_STATUSES,
  primaryTerm,
  type LocalizationForm,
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
const form = ref<LocalizationForm>({ designations: [], definitions: [], notes: [], examples: [] })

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
const EMPTY_FORM: LocalizationForm = { designations: [], definitions: [], notes: [], examples: [] }
const snapshotForm = ref<LocalizationForm>(EMPTY_FORM)
function rebaseline(): void {
  // Plain-data deep clone: the snapshot must not alias the live form.
  snapshotForm.value = JSON.parse(JSON.stringify(form.value)) as LocalizationForm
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

watch(selectedLang, (lang) => {
  // Language switches re-load the form from that localization; the
  // snapshot rebaselines so only edits made AFTER the switch count as
  // unsaved.
  form.value = normalizeLocalization(conceptWire.value?.[GL.LOCALIZED_CONCEPT]?.[lang] ?? null)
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
    form.value = normalizeLocalization(eng)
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
          <div v-for="(d, i) in form.designations" :key="i" class="designation">
            <label>{{ t('editor.edit.term') }} <input v-model="d.term" type="text" required /></label>
            <label>{{ t('editor.edit.normativeStatus') }}
              <select v-model="d.normativeStatus">
                <option v-for="s in NORMATIVE_STATUSES" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <label>{{ t('editor.edit.type') }}
              <select v-model="d.type">
                <option v-for="dt in DESIGNATION_TYPES" :key="dt.type" :value="dt.type">{{ dt.label }}</option>
              </select>
            </label>
            <button type="button" class="remove" @click="removeDesignation(i)">{{ t('editor.common.remove') }}</button>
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
.content-entry { display: grid; grid-template-columns: 1fr auto; grid-template-rows: auto auto; gap: 0.6rem; align-items: start; margin-bottom: 0.6rem; }
.content-entry textarea { grid-column: 1; grid-row: 1; }
.content-entry .entry-preview { grid-column: 1; grid-row: 2; }
.content-entry .remove { grid-column: 2; grid-row: 1 / span 2; }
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
