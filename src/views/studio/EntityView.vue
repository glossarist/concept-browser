// One recognized entity, with its credentials and an anonymous verification
// anyone can run. Verification results come from the register's read model:
// valid / invalid / stale / unresolvable — never a silent pass.
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { getEntity, verifyItem, formatSummary, roleLabel, ProblemError, type EntityDetail, type VerifyResponse } from '../../lib/register-api';

const props = defineProps<{ entityId: string }>();
const route = useRoute();
const { t } = useI18n();
const { config } = useSiteConfig();

const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));
const register = computed(() => {
  const q = route.query.register;
  if (typeof q === 'string' && q) return q;
  const f = config.value?.features?.entities;
  if (typeof f === 'string') return f;
  return (config.value?.datasets ?? [])[0] ?? '';
});

const entity = ref<EntityDetail | null>(null);
const verification = ref<VerifyResponse | null>(null);
const loading = ref(false);
const verifying = ref(false);
const error = ref('');

async function load() {
  if (!register.value) return;
  loading.value = true;
  error.value = '';
  try {
    entity.value = await getEntity(register.value, props.entityId, base.value);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}

async function verify() {
  verifying.value = true;
  error.value = '';
  try {
    verification.value = await verifyItem(register.value, props.entityId, base.value);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    verifying.value = false;
  }
}

function resultFor(id: string) {
  return verification.value?.attestations.find((a) => a.id === id) ?? null;
}

onMounted(load);
</script>

<template>
  <div class="max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <router-link :to="{ name: 'entities', query: { register } }" class="text-xs text-ink-300 hover:text-ink-500">← {{ t('studio.entities.title') }}</router-link>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 my-4" data-testid="entity-error">{{ error }}</p>

    <template v-if="entity">
      <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mt-2 mb-1">{{ entity.name }}</h1>
      <p class="text-sm text-ink-400 mb-6">{{ entity.kind }} · {{ register }}<template v-if="entity.status"> · {{ entity.status }}</template></p>
      <p v-if="entity.roles?.length" class="text-sm text-ink-500 mb-6" data-testid="entity-roles">{{ t('studio.entities.recognizedAs') }} <span class="text-ink-700">{{ entity.roles.map(roleLabel).join(', ') }}</span></p>

      <div v-if="verification" class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 mb-6" data-testid="entity-verify-result">
        <p class="text-sm font-medium text-ink-700">{{ t('studio.entity.summary') }}</p>
        <p class="text-sm mt-1" :class="verification.summary.verified > 0 && verification.summary.invalid === 0 ? 'text-emerald-600' : 'text-ink-600'">
          {{ formatSummary(verification.summary) }}
        </p>
        <p class="text-xs text-ink-300 mt-1">{{ t('studio.entity.checkedAt', { at: verification.checkedAt }) }}</p>
      </div>

      <div v-if="entity.attestations.length" class="space-y-3">
        <h2 class="text-xs font-semibold uppercase tracking-[0.14em] text-ink-300">{{ t('studio.entities.credentials') }}</h2>
        <div v-for="a in entity.attestations" :key="a.id" class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3" data-testid="entity-attestation">
          <div class="flex items-baseline justify-between gap-3">
            <span class="font-serif text-base text-ink-800">{{ a.type }}</span>
            <span class="text-[11px] text-ink-300">{{ a.proofSuite }}</span>
          </div>
          <p class="text-xs text-ink-400 mt-1 break-all">{{ a.issuer }}</p>
          <p v-if="a.source" class="text-xs text-ink-400 mt-1">{{ a.source }}</p>
          <template v-if="resultFor(a.id)">
            <p class="text-xs mt-2" :class="resultFor(a.id)?.valid ? 'text-emerald-600' : 'text-amber-600'">
              {{ resultFor(a.id)?.valid ? t('studio.entity.valid') : t('studio.entity.notValid') }}<template v-if="resultFor(a.id)?.reason"> — {{ resultFor(a.id)?.reason }}</template>
            </p>
          </template>
        </div>
      </div>
      <div v-else class="text-sm text-ink-400 bg-surface-raised border border-ink-100 rounded-xl px-4 py-3" data-testid="entity-no-attestations">
        {{ t('studio.entity.noAttestations') }}
      </div>

      <button class="btn-primary mt-6 disabled:opacity-50" :disabled="verifying || !entity.attestations.length" @click="verify" data-testid="entity-verify">
        {{ verifying ? t('studio.entity.verifying') : t('studio.entity.verify') }}
      </button>
    </template>
    <div v-else-if="loading" class="text-sm text-ink-300 mt-4">…</div>
  </div>
</template>
