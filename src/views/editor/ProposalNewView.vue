<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { createProposalDraft, ProblemError } from '../../lib/editor/proposals-api'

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
    error.value = 'Changes must be valid JSON.'
    return
  }
  try {
    created.value = await createProposalDraft({ register: register.value, title: title.value, requester: requester.value, changes: parsedChanges })
  } catch (e) {
    if (e instanceof ProblemError && e.status === 401) {
      error.value = `${e.message} — editor identity arrives with the OAuth role binding (owner-gated); drafts can be created via the API once bound.`
    } else {
      error.value = (e as Error).message
    }
  }
}
</script>

<template>
  <section class="proposal-new">
    <h1>New proposal</h1>
    <p class="hint">
      A proposal is a change request against a register's dataset repository. Submitting moves it
      to the control body's review queue (FERIN register procedure).
    </p>
    <form @submit.prevent="submit">
      <label>Register
        <select v-model="register" required>
          <option v-for="r in registers" :key="r" :value="r">{{ r }}</option>
        </select>
      </label>
      <label>Title <input v-model="title" type="text" required /></label>
      <label>Requester <input v-model="requester" type="text" required placeholder="your identity (e.g. name &lt;email&gt;)" /></label>
      <label>Changes (JSON array of {op, uuid, path?})
        <textarea v-model="changes" rows="8" required
          placeholder='[{"op":"update","uuid":"1.1","path":"concepts/1.1.yaml","content":"---\n…"}]'></textarea>
      </label>
      <button type="submit">Create draft</button>
    </form>
    <p v-if="error" class="error">{{ error }}</p>
    <p v-else-if="created" class="ok">
      Draft <RouterLink :to="`/proposals/${created.id}`">{{ created.id }}</RouterLink> created ({{ created.state }}).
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
