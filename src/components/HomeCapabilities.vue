// Home showcase: the register's capabilities as things a person can click,
// not claims on a slide. Each card appears only when the site enables it.
<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from '../i18n';
import { useSiteConfig } from '../config/use-site-config';

const { t } = useI18n();
const { config } = useSiteConfig();
const features = computed(() => config.value?.features ?? {});

const cards = computed(() => {
  const out: { name: string; route: string; title: string; body: string; icon: string }[] = [];
  if (features.value.ask) out.push({ name: 'ask', route: '/ask', title: t('studio.home.ask'), body: t('studio.home.askBody'), icon: 'M8 10h8M8 14h5m-9 6l3-3h11a2 2 0 002-2V5a2 2 0 00-2-2H5a2 2 0 00-2 2v9a2 2 0 002 2h1v4z' });
  if (features.value.sparql) out.push({ name: 'sparql', route: '/sparql', title: t('studio.home.sparql'), body: t('studio.home.sparqlBody'), icon: 'M4 6h16M4 12h10M4 18h13' });
  if (features.value.entities) out.push({ name: 'entities', route: '/entities', title: t('studio.home.entities'), body: t('studio.home.entitiesBody'), icon: 'M17 20h5v-2a4 4 0 00-3-3.87M9 20H4v-2a4 4 0 013-3.87M16 7a4 4 0 11-8 0 4 4 0 018 0zM20 8a3 3 0 11-6 0' });
  if (features.value.agents) out.push({ name: 'agents', route: '/agents', title: t('studio.home.agents'), body: t('studio.home.agentsBody'), icon: 'M12 2a4 4 0 00-4 4v1a5 5 0 00-4 4.9V17a2 2 0 002 2h12a2 2 0 002-2v-5.1A5 5 0 0016 7V6a4 4 0 00-4-4z' });
  if (features.value.conformance) out.push({ name: 'conformance', route: '/conformance', title: t('studio.home.conformance'), body: t('studio.home.conformanceBody'), icon: 'M9 12l2 2 4-4m5.6 2A8.6 8.6 0 1112 3.4 8.6 8.6 0 0120.6 12z' });
  return out;
});
</script>

<template>
  <section v-if="cards.length" class="mb-10 sm:mb-14" data-testid="home-capabilities">
    <h2 class="text-xs font-semibold uppercase tracking-[0.16em] text-ink-300 mb-4">{{ t('studio.home.heading') }}</h2>
    <div class="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
      <router-link
        v-for="card in cards"
        :key="card.name"
        :to="card.route"
        class="card-hover px-4 py-4 group"
        :data-testid="`home-card-${card.name}`"
      >
        <div class="flex items-center gap-2 mb-2">
          <svg class="w-4 h-4 text-ink-300 group-hover:text-ink-500 transition-colors" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" :d="card.icon" />
          </svg>
          <span class="font-serif text-sm text-ink-800">{{ card.title }}</span>
        </div>
        <p class="text-xs text-ink-400 leading-relaxed">{{ card.body }}</p>
      </router-link>
    </div>
  </section>
</template>
