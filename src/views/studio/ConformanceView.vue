// Conformance: the register's own machine-readable claim sheet — every class
// it claims to meet, pass or partial, with the evidence URL that proves it.
// This page renders the live /conformance document, not a copy of it.
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { conformance, ProblemError, type ConformanceReport } from '../../lib/register-api';

const { t } = useI18n();
const { config } = useSiteConfig();
const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));

const report = ref<ConformanceReport | null>(null);
const error = ref('');
const loading = ref(false);

const statusClass: Record<string, string> = {
  pass: 'text-emerald-600 bg-emerald-50 border-emerald-100',
  partial: 'text-amber-600 bg-amber-50 border-amber-100',
  fail: 'text-red-600 bg-red-50 border-red-100',
};

function isUrl(value: string): boolean {
  // A bare URL only: evidence that merely STARTS with a scheme but carries
  // text ("https://… — note") is a citation, not a link.
  return /^https?:\/\/\S+$/.test(value);
}

onMounted(async () => {
  loading.value = true;
  try {
    report.value = await conformance(base.value);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mb-2">{{ t('studio.conformance.title') }}</h1>
    <p class="text-sm text-ink-400 max-w-2xl leading-relaxed mb-6">{{ t('studio.conformance.intro') }}</p>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-5">{{ error }}</p>

    <template v-if="report">
      <div class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 mb-6 text-sm text-ink-500">
        <span class="font-mono text-xs">{{ report.service }}</span>
        <span class="mx-2">·</span>
        <span class="font-mono text-xs">{{ report.build }}</span>
        <span class="mx-2">·</span>
        <span class="text-xs">{{ t('studio.conformance.generated', { at: report.generatedAt }) }}</span>
      </div>

      <div class="space-y-2" data-testid="conformance-list">
        <div v-for="c in report.conformanceClasses" :key="c.id" class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3">
          <div class="flex items-start justify-between gap-3">
            <div>
              <p class="font-mono text-sm text-ink-800">{{ c.id }}</p>
              <p class="text-sm text-ink-400 mt-0.5 leading-relaxed">{{ c.description }}</p>
              <p v-if="c.evidence" class="text-xs mt-1 break-all">
                <a v-if="isUrl(c.evidence)" :href="c.evidence" target="_blank" rel="noopener" class="text-sky-600 hover:underline">{{ c.evidence }}</a>
                <span v-else class="text-ink-400">{{ c.evidence }}</span>
              </p>
              <p v-if="c.evidenceNote" class="text-xs text-ink-300 mt-1">{{ c.evidenceNote }}</p>
            </div>
            <span class="text-[11px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full border whitespace-nowrap" :class="statusClass[c.status] || 'text-ink-500 bg-ink-50 border-ink-100'">{{ c.status }}</span>
          </div>
        </div>
      </div>
      <p class="text-xs text-ink-300 mt-6">{{ t('studio.conformance.note') }}</p>
    </template>
    <div v-else-if="loading" class="text-sm text-ink-300">…</div>
  </div>
</template>
