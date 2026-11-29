<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { getProposal, type Proposal, type ProposalEvent } from '../../lib/editor/proposals-api'

const route = useRoute()
const proposal = ref<Proposal | null>(null)
const events = ref<ProposalEvent[]>([])
const error = ref('')

onMounted(async () => {
  try {
    const r = await getProposal(route.params.id as string)
    proposal.value = r.proposal
    events.value = r.events
  } catch (e) {
    error.value = (e as Error).message
  }
})
</script>

<template>
  <section class="proposal-detail">
    <p v-if="error" class="error">{{ error }}</p>
    <template v-else-if="proposal">
      <h1>{{ proposal.title }}</h1>
      <p class="meta">
        <RouterLink to="/proposals">← all proposals</RouterLink>
        · register <strong>{{ proposal.register }}</strong>
        · state <strong>{{ proposal.state }}</strong>
        <a v-if="proposal.prUrl" :href="proposal.prUrl">· pull request ↗</a>
      </p>
      <h2>Event log</h2>
      <ol class="events">
        <li v-for="(e, i) in events" :key="i">
          <span class="at">{{ e.at }}</span>
          <span class="state">{{ e.state }}</span>
          <span v-if="e.actor" class="actor">by {{ e.actor }}</span>
          <span v-if="e.note" class="note">{{ e.note }}</span>
        </li>
      </ol>
    </template>
  </section>
</template>

<style scoped>
.events li { margin: 0.3rem 0; }
.at { font-family: monospace; margin-right: 0.6rem; }
.state { font-weight: 600; margin-right: 0.6rem; }
.note { color: var(--muted-fg, #666); }
.error { color: var(--negative-fg, #a11); }
</style>
