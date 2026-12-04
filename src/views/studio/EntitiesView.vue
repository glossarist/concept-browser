// Recognized entities: the organizations and role classes a register's
// published procedure recognizes — read from its workflow configuration,
// not invented — each with its recognition credential.
<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { listEntities, roleLabel, ProblemError, type EntitySummary } from '../../lib/register-api';

const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const { config } = useSiteConfig();

const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));
const registers = computed(() => [...(config.value?.datasets ?? [])]);

const defaultRegister = computed(() => {
  const f = config.value?.features?.entities;
  if (typeof f === 'string') return f;
  return registers.value[0] ?? 'vim-2012';
});

const register = ref(String(route.query.register ?? defaultRegister.value));
const entities = ref<EntitySummary[]>([]);
const loading = ref(false);
const error = ref('');
const loaded = ref(false);

async function load() {
  loading.value = true;
  error.value = '';
  loaded.value = false;
  try {
    const body = await listEntities(register.value, base.value);
    entities.value = body.entities;
    loaded.value = true;
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

function selectRegister(value: string) {
  register.value = value;
  router.replace({ query: { ...route.query, register: value } });
}

watch(register, load);
onMounted(load);

function entityLink(e: EntitySummary) {
  return { name: 'entity', params: { entityId: e.uuid }, query: { register: register.value } };
}
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mb-2">{{ t('studio.entities.title') }}</h1>
    <p class="text-sm text-ink-400 max-w-2xl leading-relaxed mb-6">{{ t('studio.entities.intro') }}</p>

    <label class="flex items-center gap-2 mb-6 text-sm text-ink-500">
      {{ t('studio.entities.register') }}
      <select
        :value="register"
        class="px-3 py-1.5 text-sm bg-surface-raised border border-ink-100 rounded-lg outline-none"
        @change="selectRegister(($event.target as HTMLSelectElement).value)"
        data-testid="entities-register"
      >
        <option v-for="r in registers" :key="r" :value="r">{{ r }}</option>
      </select>
    </label>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-5" data-testid="entities-error">{{ error }}</p>

    <div v-if="entities.length" class="space-y-3">
      <router-link
        v-for="e in entities"
        :key="e.uuid"
        :to="entityLink(e)"
        class="block card-hover px-4 py-3"
        data-testid="entity-card"
      >
        <div class="flex items-baseline justify-between gap-3">
          <span class="font-serif text-base text-ink-800">{{ e.name }}</span>
          <span class="text-[11px] text-ink-300 whitespace-nowrap">{{ e.kind }}</span>
        </div>
        <p v-if="e.roles?.length" class="text-xs text-ink-500 mt-1">{{ t('studio.entities.recognizedAs') }} {{ e.roles.map(roleLabel).join(', ') }}</p>
        <div class="flex items-center gap-3 mt-1 text-xs text-ink-400">
          <span>{{ e.attestations }} {{ t('studio.entities.credentials') }}</span>
          <span v-if="e.last_verification?.verified != null" class="text-emerald-600">{{ t('studio.entities.verified', { n: String(e.last_verification.verified) }) }}</span>
        </div>
      </router-link>
    </div>
    <div v-else-if="loaded" class="text-sm text-ink-400 bg-surface-raised border border-ink-100 rounded-xl px-4 py-3" data-testid="entities-none">
      {{ t('studio.entities.none') }}
    </div>
    <div v-else-if="loading" class="text-sm text-ink-300">…</div>
  </div>
</template>
