// Ask the register: plain-language questions, answered over the register's
// own entries with citations. Two steps on purpose — retrieval is free and
// deterministic (mode=search); generation is budgeted and explicit
// (mode=answer), so the page can never silently spend the daily budget.
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n, locale } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { askRegister, ProblemError, type AskResponse, type Citation } from '../../lib/register-api';

const { t } = useI18n();
const { config } = useSiteConfig();
const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));

const route = useRoute();
const q = ref('');
const askLang = ref<string | null>(null); // an example may carry its own answer language
const searching = ref(false);
const answering = ref(false);
const searchResult = ref<AskResponse | null>(null);
const answerResult = ref<AskResponse | null>(null);
const error = ref('');
const budgetSpent = ref(false);

function describe(e: unknown): string {
  if (e instanceof ProblemError) {
    if (e.status === 429) budgetSpent.value = true;
    return e.message;
  }
  return String(e);
}

async function findEntries() {
  const query = q.value.trim();
  if (!query) return;
  error.value = '';
  budgetSpent.value = false;
  searchResult.value = null;
  answerResult.value = null;
  searching.value = true;
  try {
    searchResult.value = await askRegister(query, { mode: 'search', base: base.value });
  } catch (e) {
    error.value = describe(e);
  } finally {
    searching.value = false;
  }
}

async function getAnswer() {
  const query = q.value.trim();
  if (!query) return;
  error.value = '';
  budgetSpent.value = false;
  answering.value = true;
  try {
    answerResult.value = await askRegister(query, { mode: 'answer', lang: askLang.value ?? locale.value, base: base.value });
  } catch (e) {
    error.value = describe(e);
  } finally {
    answering.value = false;
  }
}

function citationLink(c: Citation) {
  return { name: 'concept', params: { registerId: c.register, conceptId: c.uuid } };
}

const shown = computed(() => answerResult.value?.citations ?? searchResult.value?.citations ?? []);

// Deep link (/ask?q=…): the landing page hands over a question; retrieval
// (free) runs at once, the budgeted answer stays an explicit click.
onMounted(() => {
  const incoming = route.query.q;
  if (typeof incoming === 'string' && incoming.trim()) {
    q.value = incoming;
    findEntries();
  }
});

const examples = computed(() => [
  { label: t('studio.ask.example.legal'), q: 'What is legal metrology?', lang: null },
  { label: t('studio.ask.example.measurand'), q: "Qu'est-ce qu'un mesurande ?", lang: 'fra' },
  { label: t('studio.ask.example.refusal'), q: 'What is the capital of Australia?', lang: null },
]);

function useExample(ex: { q: string; lang: string | null }) {
  q.value = ex.q;
  askLang.value = ex.lang;
  findEntries();
}
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mb-2">{{ t('studio.ask.title') }}</h1>
    <p class="text-sm text-ink-400 max-w-2xl leading-relaxed mb-6">{{ t('studio.ask.intro') }}</p>

    <form class="mb-6" @submit.prevent="findEntries">
      <div class="flex flex-col sm:flex-row gap-3">
        <input
          v-model="q"
          type="text"
          :placeholder="t('studio.ask.placeholder')"
          data-testid="ask-input"
          class="flex-1 px-4 py-2.5 text-sm bg-surface-raised border border-ink-100 rounded-lg outline-none focus:ring-2 focus:ring-ink-200"
        />
        <button type="submit" :disabled="searching || !q.trim()" class="btn-primary flex items-center justify-center gap-2 disabled:opacity-50" data-testid="ask-find">
          <svg v-if="searching" class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24"><circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/><path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
          {{ searching ? t('studio.ask.finding') : t('studio.ask.find') }}
        </button>
      </div>
      <p class="text-xs text-ink-300 mt-2">{{ t('studio.ask.hint') }}</p>
    </form>

    <div v-if="!searchResult && !answerResult && !error" class="flex flex-wrap items-center gap-2 mb-6" data-testid="ask-examples">
      <span class="text-xs text-ink-300">{{ t('studio.ask.examples') }}</span>
      <button
        v-for="ex in examples"
        :key="ex.q"
        class="text-xs px-3 py-1.5 rounded-full border border-ink-100 text-ink-500 hover:bg-ink-50 transition-colors"
        @click="useExample(ex)"
      >{{ ex.label }}</button>
    </div>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-5" data-testid="ask-error">{{ error }}</p>
    <p v-if="budgetSpent" class="text-xs text-ink-400 mb-5">{{ t('studio.ask.budget') }}</p>

    <!-- Generated answer (explicit, budgeted) -->
    <div v-if="answerResult || (searchResult && searchResult.citations.length)" class="mb-6">
      <div v-if="!answerResult" class="flex items-center justify-between gap-4 bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 mb-4">
        <p class="text-sm text-ink-500">{{ t('studio.ask.entriesFound', { n: String(searchResult?.citations.length ?? 0) }) }}</p>
        <button class="btn-secondary text-sm disabled:opacity-50" :disabled="answering" @click="getAnswer" data-testid="ask-answer">
          {{ answering ? t('studio.ask.answering') : t('studio.ask.answer') }}
        </button>
      </div>

      <div v-else class="bg-surface-raised border border-ink-100 rounded-xl px-5 py-4 mb-4" data-testid="ask-answer-panel">
        <p v-if="answerResult.answer" class="text-base text-ink-700 leading-relaxed whitespace-pre-line">{{ answerResult.answer }}</p>
        <p v-else class="text-sm text-ink-500" data-testid="ask-no-answer">{{ t('studio.ask.noAnswer') }}</p>
        <p class="text-xs text-ink-300 mt-3">{{ t('studio.ask.answerNote', { n: String(answerResult.citations.length) }) }}</p>
      </div>
    </div>

    <!-- Retrieved entries -->
    <div v-if="searchResult && searchResult.citations.length === 0 && !error" class="bg-surface-raised border border-ink-100 rounded-xl px-5 py-4 text-sm text-ink-500" data-testid="ask-no-entries">
      {{ t('studio.ask.noEntries') }}
    </div>

    <div v-if="shown.length" class="space-y-3">
      <h2 class="text-xs font-semibold uppercase tracking-[0.14em] text-ink-300">{{ t('studio.ask.citations') }}</h2>
      <router-link
        v-for="(c, i) in shown"
        :key="`${i}-${c.register}/${c.uuid}`"
        :to="citationLink(c)"
        class="block card-hover px-4 py-3"
      >
        <div class="flex items-baseline justify-between gap-3">
          <span class="font-serif text-base text-ink-800">{{ c.designation || c.identifier || c.uuid }}</span>
          <span class="text-[11px] text-ink-300 whitespace-nowrap">{{ c.register }} · {{ c.identifier || c.uuid }}<template v-if="c.lang"> · {{ c.lang }}</template></span>
        </div>
        <p v-if="c.definition" class="text-sm text-ink-400 mt-1 leading-relaxed line-clamp-3">{{ c.definition }}</p>
      </router-link>
    </div>
  </div>
</template>
