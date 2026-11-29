<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'
import {
  DESIGNATION_TYPES,
  normalizeLocalization,
  NORMATIVE_STATUSES,
  primaryTerm,
  type LocalizationForm,
} from '../../lib/editor/concept-form'
import { availableTranslationLanguages, outdatedAgainst, translationPayload, translationState } from '../../lib/editor/translate'
import { GL } from '../../adapters/wire-keys'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../../adapters/jsonld-types'
import { getFactory } from '../../adapters/factory'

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

const term = computed(() => primaryTerm(form.value))
const actionLabel = computed(() => (isTranslation.value ? `${selectedLang.value} translation edit` : 'editor edit'))
const proposalTitle = computed(() =>
  term.value ? `${props.conceptId}: ${term.value} (${actionLabel.value})` : `${props.conceptId} (${actionLabel.value})`)

watch(selectedLang, (lang) => {
  // Language switches re-load the form from that localization; unsaved
  // edits to the previous language are discarded.
  form.value = normalizeLocalization(conceptWire.value?.[GL.LOCALIZED_CONCEPT]?.[lang] ?? null)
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
      loadError.value = `Concept ${props.conceptId} not found in ${props.registerId} (HTTP ${res.status}).`
      return
    }
    const json = (await res.json()) as JsonLdConcept
    const localized = json[GL.LOCALIZED_CONCEPT] ?? {}
    const wireLanguages = Object.keys(localized)
    const eng = localized[SOURCE_LANG]
    if (!eng) {
      loadError.value = `Concept ${props.conceptId} has no English localization (languages: ${wireLanguages.join(', ') || 'none'}).`
      return
    }
    conceptWire.value = json
    engWire.value = eng
    form.value = normalizeLocalization(eng)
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
  { key: 'definitions', label: 'Definitions' },
  { key: 'notes', label: 'Notes' },
  { key: 'examples', label: 'Examples' },
] as const
type ContentGroupKey = (typeof CONTENT_GROUPS)[number]['key']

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
  } catch (e) {
    if (e instanceof ProblemError && e.status === 401) {
      error.value = `${e.message} — editor identity arrives with the OAuth role binding (owner-gated); drafts can be created via the API once bound.`
    } else {
      error.value = (e as Error).message
    }
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <section class="concept-edit">
    <h1>Edit concept {{ conceptId }}</h1>
    <p class="hint">
      Edits the
      <select v-model="selectedLang" class="lang-select" aria-label="Language to edit">
        <option v-for="lang in languages" :key="lang" :value="lang">{{ lang }}</option>
      </select>
      localization of
      <RouterLink :to="`/dataset/${registerId}/concept/${conceptId}`">{{ conceptId }}</RouterLink>
      in <strong>{{ registerId }}</strong> and submits them as an editorial proposal.
      <span v-if="languages.length > 0" class="meta">
        Languages: {{ languages.join(', ') }}. Switching languages resets the form.
      </span>
    </p>

    <p v-if="loading" class="hint">Loading…</p>
    <p v-else-if="loadError" class="error">{{ loadError }}</p>

    <template v-else>
      <form @submit.prevent="submit">
        <fieldset v-if="isTranslation && completeness" class="translation-status">
          <legend>Translation status — {{ selectedLang }}</legend>
          <p class="meta">
            {{
              completeness.exists
                ? 'This concept already carries a ' + selectedLang + ' localization.'
                : 'No ' + selectedLang + ' localization yet — saving seeds a new one from the English source.'
            }}
          </p>
          <ul class="completeness">
            <li v-for="c in completeness.completeness" :key="c.field" :class="c.state">
              {{ c.field }}: {{ c.state }}
            </li>
          </ul>
          <ul class="outdated">
            <li v-for="f in outdatedFlags ?? []" :key="f.field" :class="{ outdated: f.outdated }">
              <strong>{{ f.field }}{{ f.outdated ? ' — outdated' : '' }}</strong>: {{ f.note }}
            </li>
          </ul>
        </fieldset>

        <fieldset>
          <legend>Designations</legend>
          <div v-for="(d, i) in form.designations" :key="i" class="designation">
            <label>Term <input v-model="d.term" type="text" required /></label>
            <label>Normative status
              <select v-model="d.normativeStatus">
                <option v-for="s in NORMATIVE_STATUSES" :key="s" :value="s">{{ s }}</option>
              </select>
            </label>
            <label>Type
              <select v-model="d.type">
                <option v-for="t in DESIGNATION_TYPES" :key="t.type" :value="t.type">{{ t.label }}</option>
              </select>
            </label>
            <button type="button" class="remove" @click="removeDesignation(i)">Remove</button>
          </div>
          <button type="button" @click="addDesignation()">Add designation…</button>
        </fieldset>

        <fieldset v-for="group in CONTENT_GROUPS" :key="group.key">
          <legend>{{ group.label }}</legend>
          <div v-for="(entry, i) in form[group.key]" :key="i" class="content-entry">
            <textarea v-model="entry.content" rows="4" :aria-label="`${group.label} entry ${i + 1}`"></textarea>
            <button type="button" class="remove" @click="removeEntry(group.key, i)">Remove</button>
          </div>
          <button type="button" @click="addEntry(group.key)">Add {{ group.label.toLowerCase() }} entry…</button>
        </fieldset>

        <label>Requester <input v-model="requester" type="text" required placeholder="your identity (e.g. name &lt;email&gt;)" /></label>

        <button type="submit" :disabled="saving">{{ saving ? 'Submitting…' : 'Submit as proposal' }}</button>
      </form>

      <p v-if="error" class="error">{{ error }}</p>
      <p v-else-if="created" class="ok">
        Proposal <RouterLink :to="`/proposals/${created.id}`">{{ created.id }}</RouterLink> created ({{ created.state }}).
      </p>

      <p class="fine-print">
        Fine print: the structured <code>data</code> payload's translation into dataset YAML files is a
        server-side follow-up slice — the proposal stores the payload; nothing writes dataset files today.
      </p>
    </template>
  </section>
</template>

<style scoped>
.concept-edit { max-width: 860px; }
fieldset { border: 1px solid var(--border-color, #ddd); border-radius: 6px; margin: 1rem 0; padding: 0.8rem; }
legend { font-weight: 600; padding: 0 0.4rem; }
.designation { display: grid; grid-template-columns: 2fr 1fr 1fr auto; gap: 0.6rem; align-items: end; margin-bottom: 0.6rem; }
.content-entry { display: grid; grid-template-columns: 1fr auto; gap: 0.6rem; align-items: start; margin-bottom: 0.6rem; }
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
.fine-print { color: var(--muted-fg, #666); font-size: 0.85rem; border-top: 1px solid var(--border-color, #ddd); padding-top: 0.6rem; margin-top: 1rem; }
.remove { color: var(--negative-fg, #a11); }
</style>
