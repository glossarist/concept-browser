<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'
import { useI18n } from '../../i18n'

const { t, dir } = useI18n()

const router = useRouter()
const registers = ref<string[]>([])
const register = ref('')
const title = ref('')
const requester = ref('')
const changes = ref('')
const error = ref('')
const created = ref<{ id: string; state: string } | null>(null)

onMounted(async () => {
  try {
    const body = (await (await fetch('/v1/registers', { headers: { accept: 'application/json' } })).json()) as { registers?: { id: string }[] }
    registers.value = (body.registers ?? []).map((r) => r.id)
  } catch {
    // register list is a convenience; the API validates on submit anyway
  }
})

async function submit() {
  error.value = ''
  let parsedChanges: unknown
  try {
    parsedChanges = JSON.parse(changes.value)
  } catch {
    error.value = t('editor.new.invalidJson')
    return
  }
  try {
    created.value = await createProposalDraft({ register: register.value, title: title.value, requester: requester.value, changes: parsedChanges })
  } catch (e) {
    if (e instanceof ProblemError && e.status === 401) {
      error.value = t('editor.edit.identityNote', { message: e.message })
    } else {
      error.value = (e as Error).message
    }
  }
}
</script>

<template>
  <section class="proposal-new" :dir="dir">
    <h1>{{ t('editor.new.title') }}</h1>
    <p class="hint">{{ t('editor.new.hint') }}</p>
    <form @submit.prevent="submit">
      <label>{{ t('editor.new.register') }}
        <select v-model="register" required>
          <option v-for="r in registers" :key="r" :value="r">{{ r }}</option>
        </select>
      </label>
      <label>{{ t('editor.new.docTitle') }} <input v-model="title" type="text" required /></label>
      <label>{{ t('editor.common.requester') }} <input v-model="requester" type="text" required :placeholder="t('editor.common.requesterPlaceholder')" /></label>
      <label>{{ t('editor.new.changes') }}
        <textarea v-model="changes" rows="8" required :placeholder="t('editor.new.changesPlaceholder')"></textarea>
      </label>
      <button type="submit">{{ t('editor.new.createDraft') }}</button>
    </form>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="created" class="ok">
      {{ t('editor.new.draft') }}
      <RouterLink :to="`/proposals/${created.id}`">{{ created.id }}</RouterLink>
      {{ t('editor.common.created') }} ({{ created.state }}).
    </p>
  </section>
</template>

<style scoped>
form { display: grid; gap: 0.8rem; max-width: 640px; }
label { display: grid; gap: 0.2rem; }
textarea { font-family: monospace; }
.error { color: var(--negative-fg, #a11); }
.ok { color: var(--positive-fg, #171); }
</style>
