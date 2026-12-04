// AskView: a ?q= deep link (the landing page's question box hands over to it)
// runs retrieval at once and cites entries; the budgeted answer stays an
// explicit click. Network is a stub at the fetch boundary — real view, real
// router, real site config (inline element).
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import AskView from '../views/studio/AskView.vue';
import { useSiteConfig } from '../config/use-site-config';

const CITED = {
  query: 'measurand',
  mode: 'search',
  backend: 'rag',
  model: null,
  answer: null,
  citations: [{ register: 'vim-2012', uuid: '1.1', identifier: 'measurand', designation: 'measurand', lang: 'eng', score: 0.9, definition: 'quantity intended to be measured' }],
};

async function mountAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/ask', name: 'ask', component: AskView },
      { path: '/dataset/:registerId/concept/:conceptId', name: 'concept', component: { template: '<div />' } },
    ],
  });
  router.push(path);
  await router.isReady();
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify(CITED), { status: 200 });
  });
  const wrapper = mount(AskView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, calls };
}

beforeAll(async () => {
  const el = document.createElement('script');
  el.id = 'site-config-json';
  el.type = 'application/json';
  el.textContent = JSON.stringify({ id: 'test', domain: 'example.org', basePath: '/', title: 'Test', datasets: [], routing: [], branding: {}, defaults: {}, features: { ask: true } });
  document.body.append(el);
  await useSiteConfig().loadConfig();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('AskView', () => {
  it('a ?q= deep link runs retrieval at once and cites entries; the answer stays a click', async () => {
    const { wrapper, calls } = await mountAt('/ask?q=measurand');
    expect((wrapper.find('[data-testid="ask-input"]').element as HTMLInputElement).value).toBe('measurand');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/v1/ask?');
    expect(calls[0]).toContain('mode=search');
    expect(wrapper.find('[data-testid="ask-answer"]').exists()).toBe(true);
    const link = wrapper.find('a[href="/dataset/vim-2012/concept/1.1"]');
    expect(link.exists()).toBe(true);
    expect(link.text()).toContain('measurand');
    expect(wrapper.find('[data-testid="ask-examples"]').exists()).toBe(false);
  });

  it('without a question it offers examples and calls nothing', async () => {
    const { wrapper, calls } = await mountAt('/ask');
    expect(calls).toHaveLength(0);
    expect(wrapper.find('[data-testid="ask-examples"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-testid="ask-examples"] button')).toHaveLength(3);
  });
});
