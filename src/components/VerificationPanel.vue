<script setup lang="ts">
/**
 * VerificationPanel — the dataset page's "how do I know this is trustworthy"
 * card (issue #338).
 *
 * Renders the build's own receipt (`data/{register}/verification.json`):
 * the SHACL shape set the register is held to and the gate's verdict, the
 * PROV run id, source repository/revision, generated date, counts, and the
 * sha256 of the published index + manifest.
 *
 * Three honest states, never a guess:
 *   - receipt present      → the facts above
 *   - receipt absent (404) → "no receipt was published" — datasets built
 *                             before the receipt existed
 *   - transport failure    → the failure message, with a retry
 *
 * The `/conformance` link appears only when `site-config.yml` names a
 * register API origin (`features.api_base`); a static deployment with no
 * server gets no link rather than a guessed hostname.
 */
import { computed } from 'vue';
import { useVerificationReceipt } from '../composables/use-verification-receipt';
import { useI18n } from '../i18n';
import { useSiteConfig } from '../config/use-site-config';
import { conformanceUrl } from '../utils/conformance-url';

const props = defineProps<{ registerId: string }>();

const { t } = useI18n();
const { config } = useSiteConfig();
const { receipt, loading, error, reload } = useVerificationReceipt(() => props.registerId);

const shacl = computed(() => receipt.value?.conformance?.shacl ?? null);

const verdictLabel = computed(() => {
  const s = shacl.value;
  if (!s || s.status === 'not_recorded') return t('verification.notRecorded');
  if (s.status === 'fail') return t('verification.verdictFail', { count: (s.violations ?? 0).toLocaleString() });
  return t('verification.verdictPass');
});

const verdictTone = computed(() => {
  const status = shacl.value?.status;
  if (status === 'pass') return 'text-green-700';
  if (status === 'fail') return 'text-red-700';
  return 'text-ink-300';
});

const validatedFilesLabel = computed(() => {
  const s = shacl.value;
  if (!s || s.status !== 'pass' || s.validatedFiles == null) return '';
  return t('verification.filesValidated', { count: String(s.validatedFiles) });
});

const conformance = computed(() => conformanceUrl(config.value?.features?.apiBase as string | undefined));

const generatedOn = computed(() => receipt.value?.generatedAt?.slice(0, 10) ?? '');

const sourceRows = computed(() => {
  const source = receipt.value?.source;
  if (!source) return [];
  return [
    {
      key: 'repository',
      label: t('verification.source'),
      value: source.repository,
      reason: source.repositoryReason,
      href: source.repository ?? undefined,
    },
    {
      key: 'revision',
      label: t('verification.revision'),
      value: source.revision,
      reason: source.revisionReason,
    },
  ];
});

const languageRows = computed(() =>
  Object.entries(receipt.value?.languageStats ?? {}).map(([code, stat]) => ({
    code,
    terms: stat?.terms ?? 0,
    definitions: stat?.definitions ?? 0,
  })),
);

function shortHash(hash: string): string {
  return `${hash.slice(0, 12)}…`;
}
</script>

<template>
  <section v-if="!loading" class="card p-4 mb-6" data-testid="verification-panel" :aria-label="t('verification.title')">
    <h3 class="text-xs font-semibold text-ink-400 uppercase tracking-wide mb-3">{{ t('verification.title') }}</h3>

    <p v-if="error" class="text-sm text-ink-400" data-testid="verification-failed">
      {{ t('verification.failed') }}
      <button class="text-sm concept-link ml-1" @click="reload()">{{ t('verification.retry') }}</button>
    </p>

    <p v-else-if="!receipt" class="text-sm text-ink-400" data-testid="verification-absent">
      {{ t('verification.absent') }}
    </p>

    <dl v-else class="grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-3 text-sm">
      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.shacl') }}</dt>
        <dd>
          <template v-if="shacl?.shapeCount != null">
            <span>{{ t('verification.shapeCount', { count: String(shacl.shapeCount) }) }}</span>
            <span :class="verdictTone" class="ml-2" data-testid="verification-verdict">· {{ verdictLabel }}</span>
            <span v-if="validatedFilesLabel" class="text-ink-400 ml-2">({{ validatedFilesLabel }})</span>
          </template>
          <span v-else :class="verdictTone" data-testid="verification-verdict">{{ verdictLabel }}</span>
          <p v-if="shacl?.reason" class="text-xs text-ink-300 mt-0.5">{{ shacl.reason }}</p>
        </dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.runId') }}</dt>
        <dd class="font-mono text-xs break-all">{{ receipt.runId }}</dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.generatedAt') }}</dt>
        <dd>
          <time :datetime="receipt.generatedAt" :title="receipt.generatedAt">{{ generatedOn }}</time>
        </dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.status') }}</dt>
        <dd>{{ receipt.status }}</dd>
      </div>

      <div v-for="row in sourceRows" :key="row.key">
        <dt class="text-xs text-ink-400 mb-0.5">{{ row.label }}</dt>
        <dd>
          <a v-if="row.href" :href="row.href" class="concept-link break-all">{{ row.value }}</a>
          <span v-else class="text-ink-300">{{ t('verification.notRecorded') }}</span>
          <p v-if="row.reason" class="text-xs text-ink-300 mt-0.5">{{ row.reason }}</p>
        </dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.concepts') }}</dt>
        <dd>{{ receipt.conceptCount.toLocaleString() }}</dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.relationships') }}</dt>
        <dd>{{ receipt.relationshipCount.toLocaleString() }}</dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.languages') }}</dt>
        <dd>
          <span v-for="lang in languageRows" :key="lang.code" class="mr-3">
            {{ lang.code }}: {{ lang.terms.toLocaleString() }} {{ t('verification.terms') }} · {{ lang.definitions.toLocaleString() }} {{ t('verification.definitions') }}
          </span>
        </dd>
      </div>

      <div>
        <dt class="text-xs text-ink-400 mb-0.5">{{ t('verification.hashes') }}</dt>
        <dd class="font-mono text-xs">
          <span :title="receipt.hashes.indexSha256">index.json {{ shortHash(receipt.hashes.indexSha256) }}</span>
          <span class="text-ink-300 mx-1">·</span>
          <span :title="receipt.hashes.manifestSha256">manifest.json {{ shortHash(receipt.hashes.manifestSha256) }}</span>
        </dd>
      </div>
    </dl>

    <a
      v-if="conformance"
      :href="conformance"
      class="inline-flex items-center gap-1.5 mt-4 text-sm concept-link"
      data-testid="verification-conformance-link"
    >
      {{ t('verification.conformance') }}
      <svg class="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
      </svg>
    </a>
  </section>
</template>
