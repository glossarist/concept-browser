<script setup lang="ts">
import { useI18n } from '../../i18n'

const { t, dir } = useI18n()

const LIFECYCLE_STATES = [
  { state: 'draft', nameKey: 'editor.help.state.draft', descKey: 'editor.help.state.draftDesc' },
  { state: 'submitted', nameKey: 'editor.help.state.submitted', descKey: 'editor.help.state.submittedDesc' },
  { state: 'under-review', nameKey: 'editor.help.state.underReview', descKey: 'editor.help.state.underReviewDesc' },
  { state: 'accepted', nameKey: 'editor.help.state.accepted', descKey: 'editor.help.state.acceptedDesc' },
] as const

const VIEWS = [
  { view: 'proposals', titleKey: 'editor.help.view.proposalsTitle', bodyKey: 'editor.help.view.proposalsBody' },
  { view: 'new', titleKey: 'editor.help.view.newTitle', bodyKey: 'editor.help.view.newBody' },
  { view: 'detail', titleKey: 'editor.help.view.detailTitle', bodyKey: 'editor.help.view.detailBody' },
  { view: 'edit', titleKey: 'editor.help.view.editTitle', bodyKey: 'editor.help.view.editBody' },
  { view: 'collections', titleKey: 'editor.help.view.collectionsTitle', bodyKey: 'editor.help.view.collectionsBody' },
] as const

const LIMITS = [
  { limit: 'identity', titleKey: 'editor.help.limit.identityTitle', bodyKey: 'editor.help.limit.identityBody' },
  { limit: 'translation', titleKey: 'editor.help.limit.translationTitle', bodyKey: 'editor.help.limit.translationBody' },
  { limit: 'collections', titleKey: 'editor.help.limit.collectionsTitle', bodyKey: 'editor.help.limit.collectionsBody' },
] as const
</script>

<template>
  <section class="editor-help" :dir="dir">
    <h1>{{ t('editor.help.title') }}</h1>
    <p class="intro">{{ t('editor.help.intro') }}</p>

    <h2>{{ t('editor.help.lifecycleTitle') }}</h2>
    <p class="hint">{{ t('editor.help.lifecycleIntro') }}</p>
    <ol class="lifecycle">
      <li v-for="s in LIFECYCLE_STATES" :key="s.state">
        <span class="badge" :class="s.state">{{ t(s.nameKey) }}</span>
        <span class="desc">{{ t(s.descKey) }}</span>
      </li>
    </ol>

    <h2>{{ t('editor.help.viewsTitle') }}</h2>
    <dl class="views">
      <template v-for="v in VIEWS" :key="v.view">
        <dt>{{ t(v.titleKey) }}</dt>
        <dd>{{ t(v.bodyKey) }}</dd>
      </template>
    </dl>

    <h2>{{ t('editor.help.limitsTitle') }}</h2>
    <dl class="limits">
      <template v-for="l in LIMITS" :key="l.limit">
        <dt>{{ t(l.titleKey) }}</dt>
        <dd>{{ t(l.bodyKey) }}</dd>
      </template>
    </dl>

    <p><RouterLink to="/proposals">{{ t('editor.help.backLink') }}</RouterLink></p>
  </section>
</template>

<style scoped>
.editor-help { max-width: 760px; }
.intro { margin: 0.8rem 0 1.2rem; }
h2 { margin-top: 1.6rem; }
.hint { color: var(--muted-fg, #666); }
.lifecycle { list-style: none; margin: 0.6rem 0; padding: 0; }
.lifecycle li { margin: 0.4rem 0; }
.lifecycle .badge { display: inline-block; padding: 0.1rem 0.6rem; border-radius: 999px; font-weight: 600; margin-inline-end: 0.6rem; }
.lifecycle .badge.draft { background: var(--info-bg, #d1e3f2); }
.lifecycle .badge.submitted { background: var(--warning-bg, #f2e3bd); }
.lifecycle .badge.under-review { background: var(--warning-bg, #f2e3bd); }
.lifecycle .badge.accepted { background: var(--positive-bg, #d1f2d1); }
.views, .limits { margin: 0.6rem 0; }
.views dt, .limits dt { font-weight: 600; margin-top: 0.6rem; }
.views dd, .limits dd { margin: 0.2rem 0 0 0; color: var(--muted-fg, #666); }
</style>
