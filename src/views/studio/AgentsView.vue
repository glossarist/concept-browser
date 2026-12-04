// For AI agents: the register speaks the Model Context Protocol, so an agent
// consults it instead of guessing. The tool list is fetched live over MCP.
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from '../../i18n';
import { useSiteConfig } from '../../config/use-site-config';
import { mcpTools, ProblemError, type McpTool } from '../../lib/register-api';

const { t } = useI18n();
const { config } = useSiteConfig();
const base = computed(() => String((config.value?.features?.apiBase as string | undefined) ?? ''));
const endpoint = computed(() => `${base.value || (typeof window !== 'undefined' ? window.location.origin : '')}/mcp`);

const tools = ref<McpTool[]>([]);
const error = ref('');
const loading = ref(false);

const example = computed(() => `curl -s -X POST -H 'content-type: application/json' \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call",
       "params":{"name":"ask_register","arguments":{"q":"What is a measurand?"}}}' \\
  ${endpoint.value}`);

onMounted(async () => {
  loading.value = true;
  try {
    tools.value = await mcpTools(base.value);
  } catch (e) {
    error.value = e instanceof ProblemError ? e.message : String(e);
  } finally {
    loading.value = false;
  }
});
</script>

<template>
  <div class="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
    <h1 class="font-title text-[2rem] text-ink-800 tracking-tight mb-2">{{ t('studio.agents.title') }}</h1>
    <p class="text-sm text-ink-400 max-w-3xl leading-relaxed mb-6">{{ t('studio.agents.intro') }}</p>

    <div class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3 mb-6">
      <p class="text-xs text-ink-300 uppercase tracking-[0.14em] font-semibold">{{ t('studio.agents.endpoint') }}</p>
      <p class="font-mono text-sm text-ink-700 mt-1 break-all" data-testid="agents-endpoint">{{ endpoint }}</p>
    </div>

    <p v-if="error" class="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2 mb-5">{{ error }}</p>

    <h2 class="text-xs font-semibold uppercase tracking-[0.14em] text-ink-300 mb-3">{{ t('studio.agents.tools') }}</h2>
    <div v-if="tools.length" class="grid sm:grid-cols-2 gap-3 mb-8" data-testid="agents-tools">
      <div v-for="tool in tools" :key="tool.name" class="bg-surface-raised border border-ink-100 rounded-xl px-4 py-3">
        <p class="font-mono text-sm text-ink-800">{{ tool.name }}</p>
        <p v-if="tool.description" class="text-xs text-ink-400 mt-1 leading-relaxed">{{ tool.description }}</p>
      </div>
    </div>
    <div v-else-if="loading" class="text-sm text-ink-300 mb-8">…</div>

    <h2 class="text-xs font-semibold uppercase tracking-[0.14em] text-ink-300 mb-3">{{ t('studio.agents.example') }}</h2>
    <pre class="bg-ink-900 text-ink-50 text-[12.5px] leading-relaxed rounded-xl px-4 py-3 overflow-x-auto" data-testid="agents-example">{{ example }}</pre>
  </div>
</template>
