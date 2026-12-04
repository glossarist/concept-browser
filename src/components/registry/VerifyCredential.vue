// "Check credentials" for one concept: asks the register's anonymous verify
// read model whether the entry's recorded credentials still hold. Renders
// only for registers the site config opts in, and always states the outcome
// it got — valid, invalid, stale or unresolvable.
<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { verifyItem, formatSummary, ProblemError, type VerifyResponse } from '../../lib/register-api';

const props = defineProps<{ registerId: string; conceptId: string }>();
const { t } = useI18n();
const { config } = useSiteConfig();

const features = computed(() => config.value?.features);
const eligible = computed(() => {
  const f = features.value?.verification;
  if (f === true) return true;
  return Array.isArray(f) && f.includes(props.registerId);
});
const base = computed(() => String((features.value?.apiBase as string | undefined) ?? ''));

const result = ref<VerifyResponse | null>(null);
const checking = ref(false);
const error = ref('');

async function check() {
  checking.value = true;
  error.value = '';
  try {
    result.value = await verifyItem(props.registerId, props.conceptId, base.value);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    checking.value = false;
  }
}
</script>

<template>
  <div v-if="eligible" class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 mb-4" data-testid="verify-card">
    <div class="flex items-center justify-between gap-3">
      <div>
        <p class="text-sm font-medium text-ink-700">{{ t('verify.title') }}</p>
        <p class="text-xs text-ink-400">{{ t('verify.intro') }}</p>
      </div>
      <button class="btn-secondary text-sm disabled:opacity-50" :disabled="checking" @click="check" data-testid="verify-button">
        {{ checking ? t('verify.checking') : t('verify.button') }}
      </button>
    </div>
    <div v-if="result" class="mt-3 text-sm" data-testid="verify-result">
      <p v-if="!result.attestations.length" class="text-ink-500">{{ t('verify.none') }}</p>
      <template v-else>
        <p :class="result.summary.verified > 0 && result.summary.invalid === 0 && result.summary.unresolvable === 0 ? 'text-emerald-600' : 'text-ink-600'">
          {{ formatSummary(result.summary) }}
        </p>
        <p v-for="a in result.attestations" :key="a.id" class="text-xs text-ink-400 mt-1">
          {{ a.type }} · {{ a.proofSuite }} · {{ a.issuer }} — <span :class="a.valid ? 'text-emerald-600' : 'text-amber-600'">{{ a.valid ? t('verify.valid') : t('verify.notValid') }}</span>
        </p>
      </template>
      <p class="text-xs text-ink-300 mt-1">{{ t('verify.checkedAt', { at: result.checkedAt }) }}</p>
    </div>
    <p v-if="error" class="mt-2 text-xs text-red-600">{{ error }}</p>
  </div>
</template>
