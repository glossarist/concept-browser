import { describe, it, expect, beforeEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createRouter, createMemoryHistory } from 'vue-router';
import NewsView from '../views/NewsView.vue';
import NewsPostView from '../views/NewsPostView.vue';

async function createTestRouter(initialPath = '/news') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div/>' } },
      { path: '/news', name: 'news', component: NewsView },
      { path: '/news/:postId', name: 'news-post', component: NewsPostView, props: true },
    ],
  });
  router.push(initialPath);
  await router.isReady();
  return router;
}

describe('NewsView', () => {
  let pinia: ReturnType<typeof createPinia>;
  let router: Awaited<ReturnType<typeof createTestRouter>>;

  beforeEach(async () => {
    pinia = createPinia();
    setActivePinia(pinia);
    router = await createTestRouter();
  });

  function mountNews() {
    return mount(NewsView, {
      global: { plugins: [pinia, router] },
    });
  }

  it('renders breadcrumb navigation', () => {
    const wrapper = mountNews();
    expect(wrapper.text()).toContain('Home');
    expect(wrapper.text()).toContain('News');
  });

  it('renders News heading', () => {
    const wrapper = mountNews();
    expect(wrapper.text()).toContain('News');
  });

  it('shows loading skeleton initially', () => {
    const wrapper = mountNews();
    expect(wrapper.find('.animate-pulse').exists()).toBe(true);
  });

  it('shows empty state when no posts', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) });
    const wrapper = mountNews();
    await flushPromises();
    expect(wrapper.text()).toContain('No news posts yet');
  });

  it('shows error state when fetch fails', async () => {
    globalThis.fetch = vi.fn().mockRejectedValue(new Error('Network error'));
    const wrapper = mountNews();
    await flushPromises();
    expect(wrapper.text()).toContain('Failed to load news posts');
  });

  it('renders posts when available', async () => {
    const posts = [
      { slug: 'test-post', title: 'Test Post', date: '2025-01-15', categories: ['release'], file: '/news/test-post.adoc', excerpt: 'A test excerpt.' },
    ];
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(posts) });
    const wrapper = mountNews();
    await flushPromises();
    expect(wrapper.text()).toContain('Test Post');
    expect(wrapper.text()).toContain('release');
    expect(wrapper.text()).toContain('A test excerpt.');
  });

  it('formats dates correctly', async () => {
    const posts = [
      { slug: 'dated', title: 'Dated', date: '2025-03-15', categories: [], file: '/news/dated.adoc', excerpt: '' },
    ];
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve(posts) });
    const wrapper = mountNews();
    await flushPromises();
    expect(wrapper.text()).toContain('March 15, 2025');
  });

  it('links each dated post to its per-post page while keeping accordion expansion', async () => {
    const posts = [
      { slug: 'test-post', title: 'Test Post', date: '2025-01-15', categories: ['release'], file: '/news/test-post.adoc', excerpt: 'A test excerpt.' },
    ];
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith('news.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(posts) });
      }
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve('---\ntitle: Test Post\n---\n\nHello *AsciiDoc* world.'),
      });
    });

    const wrapper = mountNews();
    await flushPromises();

    const link = wrapper.find('a[href="/news/2025-01-15-test-post/"]');
    expect(link.exists()).toBe(true);

    // Accordion still expands inline on button click
    await wrapper.find('button').trigger('click');
    await flushPromises();
    expect(wrapper.find('.prose-news').html()).toContain('<strong>AsciiDoc</strong>');
  });
});

describe('NewsPostView', () => {
  let pinia: ReturnType<typeof createPinia>;

  beforeEach(() => {
    pinia = createPinia();
    setActivePinia(pinia);
  });

  it('renders post title, formatted date, and body at /news/<date>-<slug>/', async () => {
    const posts = [
      { slug: 'first-release', title: 'First Release', date: '2025-01-15', categories: ['release'], file: '/news/first-release.adoc', excerpt: 'Summary.' },
    ];
    globalThis.fetch = vi.fn().mockImplementation((url: string) => {
      if (String(url).endsWith('news.json')) {
        return Promise.resolve({ ok: true, json: () => Promise.resolve(posts) });
      }
      return Promise.resolve({
        ok: true,
        text: () => Promise.resolve('---\ntitle: First Release\ndate: 2025-01-15\n---\n\n== Highlights\n\nShipped *v1.0*.'),
      });
    });

    const router = await createTestRouter('/news/2025-01-15-first-release/');
    const wrapper = mount(NewsPostView, {
      props: { postId: '2025-01-15-first-release' },
      global: { plugins: [pinia, router] },
    });
    await flushPromises();

    expect(wrapper.find('h1').text()).toBe('First Release');
    expect(wrapper.text()).toContain('January 15, 2025');
    expect(wrapper.find('.prose-news').html()).toContain('<h3>Highlights</h3>');
    expect(wrapper.find('.prose-news').html()).toContain('<strong>v1.0</strong>');
  });

  it('shows not-found message when post does not exist', async () => {
    globalThis.fetch = vi.fn().mockResolvedValue({ ok: true, json: () => Promise.resolve([]) });
    const router = await createTestRouter('/news/2025-01-15-missing/');
    const wrapper = mount(NewsPostView, {
      props: { postId: '2025-01-15-missing' },
      global: { plugins: [pinia, router] },
    });
    await flushPromises();

    expect(wrapper.text()).toContain('News post not found');
  });
});
