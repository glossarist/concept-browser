<script setup lang="ts">
/**
 * DatasetSeriesCard — sidebar widget showing all editions of the same
 * vocabulary series as the current dataset. Click any edition to navigate.
 *
 * Plugged into the DatasetView main column so users browsing viml-2022 see the
 * 1968 / 2000 / 2013 / 2022 family at a glance. Dark-mode aware via the
 * `theme-dark` class (driven by uiStore.isDark).
 */
import { computed } from 'vue';
import { useRouter, type RouteLocationRaw } from 'vue-router';
import { useDatasetSeries, type DatasetSeriesMember } from '../composables/useDatasetSeries';
import { useUiStore } from '../stores/ui';

const props = defineProps<{
  registerId: string;
}>();

const router = useRouter();
const uiStore = useUiStore();

const { seriesForActive } = useDatasetSeries(() => props.registerId);
const series = computed(() => seriesForActive.value);

function navigate(registerId: string) {
  if (registerId === props.registerId) return;
  router.push({ name: 'dataset', params: { registerId } });
}

/**
 * Edition-diff entry point (ROADMAP 2.7 P1): for the member immediately
 * previous or next to the active edition (members are year-ascending),
 * link to /dataset/:registerId/diff/:fromEdition/:toEdition. The diff
 * always reads older → newer.
 */
function compareLink(member: DatasetSeriesMember): RouteLocationRaw | undefined {
  const s = series.value;
  if (!s) return undefined;
  const i = s.members.findIndex((m) => m.id === props.registerId);
  if (i === -1) return undefined;
  if (i > 0 && s.members[i - 1]!.id === member.id) {
    return { name: 'edition-diff', params: { registerId: props.registerId, fromEdition: member.id, toEdition: props.registerId } };
  }
  if (i < s.members.length - 1 && s.members[i + 1]!.id === member.id) {
    return { name: 'edition-diff', params: { registerId: props.registerId, fromEdition: props.registerId, toEdition: member.id } };
  }
  return undefined;
}

function memberBadge(member: { isCurrent: boolean; isActive: boolean; status: string }): string | null {
  if (member.isActive) return 'viewing';
  if (member.isCurrent) return 'current';
  if (member.status === 'withdrawn' || member.status === 'superseded') return 'archived';
  return null;
}
</script>

<template>
  <section
    v-if="series && series.members.length > 1"
    :class="['series-card', { 'theme-dark': uiStore.isDark }]"
    :aria-label="`Series ${series.title}`"
  >
    <header class="series-head">
      <span class="series-label">Edition series</span>
      <span class="series-key">{{ series.key }}</span>
    </header>

    <h3 class="series-title">{{ series.title }}</h3>

    <div class="series-meta">
      <span class="series-count">{{ series.members.length }} editions</span>
      <span class="series-sep">·</span>
      <span class="series-total">{{ series.totalConcepts.toLocaleString() }} concepts</span>
    </div>

    <ol class="series-list">
      <li
        v-for="member in [...series.members].reverse()"
        :key="member.id"
        :class="['series-item', { active: member.isActive }]"
      >
        <button
          class="series-button"
          :disabled="member.isActive"
          @click="navigate(member.id)"
        >
          <span class="series-year">{{ member.year ?? '—' }}</span>
          <span class="series-detail">
            <span class="series-ref">{{ member.ref }}</span>
            <span v-if="member.conceptCount" class="series-concepts">
              {{ member.conceptCount.toLocaleString() }} concepts
            </span>
          </span>
          <span
            v-if="memberBadge(member)"
            class="series-badge"
            :class="{
              'badge-current': memberBadge(member) === 'current',
              'badge-viewing': memberBadge(member) === 'viewing',
              'badge-archived': memberBadge(member) === 'archived',
            }"
          >
            {{ memberBadge(member) }}
          </span>
        </button>
        <router-link
          v-if="compareLink(member)"
          :to="compareLink(member)!"
          class="series-compare"
        >
          &#x21C4; compare editions
        </router-link>
      </li>
    </ol>
  </section>
</template>

<style scoped>
/* Light theme tokens — the site-shell paper ramp and the brand's
   amber-warm accent (tokens.css --accent-3). */
.series-card {
  --sc-bg: linear-gradient(180deg, rgba(250, 246, 238, 0.96) 0%, rgba(245, 237, 224, 0.92) 100%);
  --sc-bg-solid: #faf6ee;
  --sc-ink: #0a1628;
  --sc-ink-soft: #3a4a63;
  --sc-ink-mute: #5c6880;
  --sc-rule: #ddd2bd;
  --sc-gold: #d97706;
  --sc-gold-deep: #92400e;
  --sc-badge-text: #faf6ee;

  background: var(--sc-bg);
  border: 1px solid var(--sc-rule);
  border-radius: 8px;
  padding: 14px 16px 10px;
  box-shadow:
    0 1px 2px rgba(0, 0, 0, 0.05),
    0 4px 14px rgba(0, 0, 0, 0.06),
    inset 0 1px 0 rgba(255, 255, 255, 0.5);
  color: var(--sc-ink);
}

/* Dark theme — the site-shell navy ramp with the dark amber accent. */
.series-card.theme-dark,
:global(.dark) .series-card {
  --sc-bg: linear-gradient(180deg, rgba(24, 41, 74, 0.96) 0%, rgba(19, 35, 61, 0.92) 100%);
  --sc-bg-solid: #18294a;
  --sc-ink: #f5efe4;
  --sc-ink-soft: #c2cad8;
  --sc-ink-mute: #9aa3b8;
  --sc-rule: #1f3357;
  --sc-gold: #fbbf24;
  --sc-gold-deep: #fbbf24;
  --sc-badge-text: #18294a;
}

.series-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  margin-bottom: 6px;
}
.series-label {
  font-size: 9.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.18em;
  color: var(--sc-gold-deep);
}
.series-key {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--sc-ink-mute);
  font-weight: 600;
}

.series-title {
  font-family: var(--font-heading);
  font-size: 15px;
  color: var(--sc-ink);
  margin: 0 0 4px;
  line-height: 1.2;
  letter-spacing: -0.005em;
}

.series-meta {
  font-family: var(--font-body);
  font-size: 10.5px;
  color: var(--sc-ink-mute);
  margin-bottom: 10px;
  letter-spacing: 0.02em;
}
.series-sep { margin: 0 6px; opacity: 0.6; }

.series-list { list-style: none; padding: 0; margin: 0; }

.series-item {
  position: relative;
  margin-bottom: 1px;
}
.series-item.active::before {
  content: '';
  position: absolute;
  left: -1px;
  top: 6px;
  bottom: 6px;
  width: 2px;
  background: var(--sc-gold);
  border-radius: 1px;
}

.series-button {
  display: flex;
  align-items: baseline;
  gap: 10px;
  width: 100%;
  background: transparent;
  border: none;
  padding: 7px 6px;
  text-align: left;
  cursor: pointer;
  font-family: inherit;
  border-radius: 4px;
  transition: background 0.15s;
  color: inherit;
}
.series-button:hover:not(:disabled) {
  background: rgba(184, 147, 90, 0.10);
}
.series-button:disabled { cursor: default; }

/* Compare-editions link (ROADMAP 2.7 P1) — sits under the adjacent
   edition rows, gold to match the card's identity accent. */
.series-compare {
  display: inline-block;
  margin: 0 6px 6px;
  font-family: var(--font-body);
  font-size: 9.5px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--sc-gold-deep);
  text-decoration: none;
  border-bottom: 1px dashed transparent;
}
.series-compare:hover {
  border-bottom-color: var(--sc-gold-deep);
}

.series-year {
  font-family: var(--font-mono);
  font-size: 12.5px;
  font-weight: 600;
  color: var(--sc-ink);
  letter-spacing: 0.02em;
  min-width: 38px;
  flex-shrink: 0;
}
.series-item.active .series-year { color: var(--sc-gold-deep); }

.series-detail {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
}
.series-ref {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--sc-ink-soft);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.series-concepts {
  font-family: var(--font-body);
  font-size: 9px;
  color: var(--sc-ink-mute);
  font-style: italic;
  text-transform: lowercase;
  margin-top: 1px;
}

.series-badge {
  font-family: var(--font-body);
  font-size: 8.5px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  padding: 2px 6px;
  border-radius: 2px;
  flex-shrink: 0;
}
.badge-current {
  /* Outlined style — gold text on the card's surface color, with a thin
     gold border. Contrast: ~12:1 in light mode, ~10:1 in dark mode.
     The filled variant had white-on-gold which capped at 2.7:1 (light) /
     2.0:1 (dark) — well below WCAG AA for small text. */
  background: rgba(184, 147, 90, 0.10);
  color: var(--sc-gold-deep);
  border: 1px solid var(--sc-gold);
}
:global(.dark) .badge-current {
  background: rgba(212, 175, 110, 0.12);
  color: var(--sc-gold);
}
.badge-viewing {
  background: var(--sc-gold-deep);
  color: var(--sc-badge-text);
}
.badge-archived {
  background: rgba(168, 168, 155, 0.18);
  color: var(--sc-ink-mute);
}
</style>
