<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import {
  getProposal,
  type Proposal,
  type ProposalChange,
  type ProposalEvent,
} from '../../lib/editor/proposals-api'
import { diffProposalChange, type ProposalChangeDiff } from '../../lib/editor/proposal-diff'
import { GL } from '../../adapters/wire-keys'
import type { JsonLdConcept, JsonLdLocalizedConcept } from '../../adapters/jsonld-types'
import { getFactory } from '../../adapters/factory'
import { useI18n } from '../../i18n'
import { renderContent } from '../../utils/content-renderer'
import { vMath } from '../../directives/v-math'

const { t, dir } = useI18n()

const route = useRoute()
const proposal = ref<Proposal | null>(null)
const events = ref<ProposalEvent[]>([])
const error = ref('')

/** Per-change review state — the diff is fetched lazily, one change at a time. */
interface ChangeReview {
  change: ProposalChange
  loading: boolean
  note: string
  diff: ProposalChangeDiff | null
}
const changeReviews = ref<ChangeReview[]>([])

async function loadChangeReview(review: ChangeReview): Promise<void> {
  const register = proposal.value?.register ?? ''
  // Static data lives next to the SPA; the base comes from the adapter
  // registry (BASE_URL-derived), never a hardcoded host.
  const base = getFactory().getAdapter(register)?.dataUrl
    ?? `${import.meta.env.BASE_URL}data/${register}`
  try {
    const res = await fetch(`${base}/concepts/${encodeURIComponent(review.change.uuid)}.json`)
    if (!res.ok) {
      // Current concept absent — the whole change reads as an addition.
      review.diff = diffProposalChange(review.change, null)
      review.note = t('editor.detail.newConceptNote')
      return
    }
    const json = (await res.json()) as JsonLdConcept
    // The proposed payload names its own language; fall back to English.
    const data = (review.change.data ?? null) as JsonLdLocalizedConcept | null
    const lang = String(data?.[GL.LANGUAGE_CODE] ?? 'eng')
    const current = json[GL.LOCALIZED_CONCEPT]?.[lang] ?? null
    review.diff = diffProposalChange(review.change, current)
  } catch (e) {
    review.note = t('editor.detail.loadFailedNote', { message: (e as Error).message })
  } finally {
    review.loading = false
  }
}

onMounted(async () => {
  try {
    const r = await getProposal(route.params.id as string)
    proposal.value = r.proposal
    events.value = r.events
    changeReviews.value = r.proposal.changes.map((change) => ({ change, loading: true, note: '', diff: null }))
    for (const review of changeReviews.value) {
      void loadChangeReview(review)
    }
  } catch (e) {
    error.value = (e as Error).message
  }
})
</script>

<template>
  <section class="proposal-detail" :dir="dir">
    <p v-if="error" class="error">{{ error }}</p>
    <template v-else-if="proposal">
      <h1>{{ proposal.title }}</h1>
      <p class="meta">
        <RouterLink to="/proposals">{{ t('editor.detail.backLink') }}</RouterLink>
        · {{ t('editor.detail.register') }} <strong>{{ proposal.register }}</strong>
        · {{ t('editor.detail.state') }} <strong>{{ proposal.state }}</strong>
        <a v-if="proposal.prUrl" :href="proposal.prUrl">{{ t('editor.detail.prLink') }}</a>
      </p>
      <h2>{{ t('editor.detail.eventLog') }}</h2>
      <ol class="events">
        <li v-for="(e, i) in events" :key="i">
          <span class="at">{{ e.at }}</span>
          <span class="state">{{ e.state }}</span>
          <span v-if="e.actor" class="actor">{{ t('editor.detail.by', { actor: e.actor }) }}</span>
          <span v-if="e.note" class="note">{{ e.note }}</span>
        </li>
      </ol>

      <h2>{{ t('editor.detail.proposedChanges') }}</h2>
      <p v-if="changeReviews.length === 0" class="hint">{{ t('editor.detail.noChanges') }}</p>
      <div v-for="(r, i) in changeReviews" :key="i" class="change">
        <h3><code>{{ r.change.uuid }}</code> <span class="op">{{ r.change.op }}</span></h3>
        <p v-if="r.loading" class="hint">{{ t('editor.detail.loadingCurrent') }}</p>
        <p v-else-if="r.note" class="note">{{ r.note }}</p>
        <p v-else-if="r.diff && r.diff.entries.length === 0" class="hint">
          {{ t('editor.detail.noDiffs') }}
        </p>
        <!-- Before/After render through the shared content pipeline so math,
             tables, and lists read exactly as on the concept pages. -->
        <table v-else-if="r.diff" class="diff" v-math>
          <thead>
            <tr>
              <th>{{ t('editor.detail.colField') }}</th>
              <th>{{ t('editor.detail.colKind') }}</th>
              <th>{{ t('editor.detail.colBefore') }}</th>
              <th>{{ t('editor.detail.colAfter') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(entry, j) in r.diff.entries" :key="j" :class="['entry', entry.kind]">
              <td class="field"><code>{{ entry.field }}</code></td>
              <td><span :class="['badge', entry.kind]">{{ entry.kind }}</span></td>
              <td class="value" v-html="renderContent(entry.before)"></td>
              <td class="value" v-html="renderContent(entry.after)"></td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>

<style scoped>
.events li { margin: 0.3rem 0; }
.at { font-family: monospace; margin-right: 0.6rem; }
.state { font-weight: 600; margin-right: 0.6rem; }
.note { color: var(--muted-fg, #666); }
.error { color: var(--negative-fg, #a11); }
.hint { color: var(--muted-fg, #666); }
.change { margin: 1rem 0; }
.change h3 .op { font-weight: 400; color: var(--muted-fg, #666); margin-left: 0.4rem; }
.diff { width: 100%; border-collapse: collapse; margin: 0.6rem 0; }
.diff th, .diff td { text-align: left; padding: 0.35rem 0.6rem; border-bottom: 1px solid var(--border-color, #ddd); vertical-align: top; }
.diff .value { max-width: 34rem; white-space: pre-wrap; word-break: break-word; }
.entry.added { background: var(--positive-bg, #e6f6e6); }
.entry.removed { background: var(--negative-bg, #fbe6e6); }
.entry.changed { background: var(--warning-bg, #fdf3d7); }
.badge { padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.85rem; }
.badge.added { background: var(--positive-bg, #d1f2d1); }
.badge.removed { background: var(--negative-bg, #f2d1d1); }
.badge.changed { background: var(--warning-bg, #f2e3bd); }
</style>
