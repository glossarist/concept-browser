<script setup lang="ts">
import { ref, onMounted, watch } from 'vue';
import {
  formatNewsDate,
  newsPostSlugWithDate,
  renderNewsBody,
  stripFrontmatter,
  type NewsPost,
} from '../utils/news';
import { useI18n } from '../i18n';

const props = defineProps<{ postId: string }>();

const { t } = useI18n();
const post = ref<NewsPost | null>(null);
const bodyHtml = ref('');
const loading = ref(true);
const error = ref<string | null>(null);

function resolveAssetUrl(path: string): string {
  const base = import.meta.env.BASE_URL || '/';
  if (/^https?:\/\//.test(path)) return path;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

async function loadPost(postId: string) {
  loading.value = true;
  error.value = null;
  post.value = null;
  bodyHtml.value = '';

  try {
    const resp = await fetch(`${import.meta.env.BASE_URL}news.json`);
    if (!resp.ok) {
      error.value = 'Failed to load news posts.';
      loading.value = false;
      return;
    }
    const posts: NewsPost[] = await resp.json();
    const strippedSlug = postId.replace(/^\d{4}-\d{2}-\d{2}-/, '');
    const matched =
      posts.find((p) => newsPostSlugWithDate(p) === postId) ||
      posts.find((p) => p.slug === strippedSlug) ||
      null;

    if (!matched) {
      loading.value = false;
      return;
    }

    post.value = matched;
    const bodyResp = await fetch(resolveAssetUrl(matched.file));
    if (bodyResp.ok) {
      const text = await bodyResp.text();
      bodyHtml.value = renderNewsBody(stripFrontmatter(text), matched.file);
    }
  } catch (e: unknown) {
    error.value = e instanceof Error ? e.message : String(e);
  }
  loading.value = false;
}

onMounted(() => loadPost(props.postId));
watch(() => props.postId, (id) => loadPost(id));
</script>

<template>
  <div class="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
    <nav aria-label="Breadcrumb" class="flex items-center gap-1.5 text-sm text-ink-400 mb-6">
      <router-link :to="{ name: 'home' }" class="hover:text-ink-700 transition-colors">{{ t('nav.home') }}</router-link>
      <span class="text-ink-200">/</span>
      <router-link :to="{ name: 'news' }" class="hover:text-ink-700 transition-colors">News</router-link>
      <template v-if="post">
        <span class="text-ink-200">/</span>
        <span class="text-ink-700 truncate">{{ post.title }}</span>
      </template>
    </nav>

    <template v-if="loading">
      <div class="animate-pulse card p-6 space-y-4">
        <div class="h-3 bg-ink-100 rounded w-24"></div>
        <div class="h-8 bg-ink-100 rounded w-3/4"></div>
        <div class="h-4 bg-ink-100 rounded w-full"></div>
        <div class="h-4 bg-ink-100 rounded w-5/6"></div>
      </div>
    </template>

    <template v-else-if="error">
      <div class="card p-8 text-center">
        <p class="text-ink-500">Failed to load news post.</p>
      </div>
    </template>

    <template v-else-if="!post">
      <div class="card p-8 text-center space-y-3">
        <p class="text-ink-500">News post not found.</p>
        <router-link :to="{ name: 'news' }" class="inline-block text-sm text-ink-600 hover:text-ink-800 underline">
          Back to News
        </router-link>
      </div>
    </template>

    <template v-else>
      <article class="card p-6 sm:p-8">
        <header class="mb-6">
          <div class="flex items-center gap-3 text-xs text-ink-400 mb-2">
            <time :datetime="post.date">{{ formatNewsDate(post.date) }}</time>
            <span v-if="post.categories.length" class="flex gap-1">
              <span
                v-for="cat in post.categories"
                :key="cat"
                class="bg-ink-50 text-ink-500 px-1.5 py-0.5 rounded"
              >{{ cat }}</span>
            </span>
          </div>
          <h1 class="font-serif text-3xl text-ink-800">{{ post.title }}</h1>
        </header>

        <div class="prose-news" v-html="bodyHtml"></div>
      </article>

      <div class="mt-6">
        <router-link :to="{ name: 'news' }" class="text-sm text-ink-500 hover:text-ink-800 transition-colors">
          &larr; Back to News
        </router-link>
      </div>
    </template>
  </div>
</template>
