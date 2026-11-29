<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { listProposals, type Proposal } from '../../lib/editor/proposals-api'
import { useI18n } from '../../i18n'

const { t, dir } = useI18n()

const proposals = ref<Proposal[]>([])
const error = ref('')
const loading = ref(true)

onMounted(async () => {
  try {
    proposals.value = await listProposals()
  } catch (e) {
    error.value = (e as Error).message
  } finally {
    loading.value = false
  }
})

const stateTone = (state: string) =>
  state === 'accepted' ? 'positive' : state === 'rejected' ? 'negative' : state === 'draft' ? 'neutral' : 'info'
</script>

<template>
  <section class="proposals" :dir="dir">
    <h1>{{ t('editor.proposals.title') }}</h1>
    <p class="hint">{{ t('editor.proposals.hint') }}</p>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="loading" class="hint">{{ t('editor.common.loading') }}</p>
    <p v-else-if="proposals.length === 0" class="hint">{{ t('editor.proposals.empty') }}</p>
    <table v-else class="proposal-table">
      <thead>
        <tr>
          <th>{{ t('editor.proposals.colId') }}</th>
          <th>{{ t('editor.proposals.colRegister') }}</th>
          <th>{{ t('editor.proposals.colState') }}</th>
          <th>{{ t('editor.proposals.colTitle') }}</th>
          <th>{{ t('editor.proposals.colUpdated') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="p in proposals" :key="p.id">
          <td><RouterLink :to="`/proposals/${p.id}`">{{ p.id }}</RouterLink></td>
          <td>{{ p.register }}</td>
          <td><span :class="['badge', stateTone(p.state)]">{{ p.state }}</span></td>
          <td>{{ p.title }}</td>
          <td>{{ p.updatedAt }}</td>
        </tr>
      </tbody>
    </table>
    <RouterLink class="new-link" to="/proposals/new">{{ t('editor.proposals.newLink') }}</RouterLink>
    <RouterLink class="help-link" to="/editor/help">{{ t('editor.proposals.helpLink') }}</RouterLink>
  </section>
</template>

<style scoped>
.proposal-table { width: 100%; border-collapse: collapse; margin: 1rem 0; }
.proposal-table th, .proposal-table td { text-align: start; padding: 0.4rem 0.6rem; border-bottom: 1px solid var(--border-color, #ddd); }
.badge { padding: 0.1rem 0.5rem; border-radius: 999px; font-size: 0.85rem; }
.badge.positive { background: var(--positive-bg, #d1f2d1); }
.badge.negative { background: var(--negative-bg, #f2d1d1); }
.badge.info { background: var(--info-bg, #d1e3f2); }
.error { color: var(--negative-fg, #a11); }
.new-link { display: inline-block; margin-top: 1rem; }
.help-link { display: inline-block; margin-top: 1rem; margin-inline-start: 1rem; }
</style>
