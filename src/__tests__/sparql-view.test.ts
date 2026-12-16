// SparqlView: a ?query= deep link (the permalink) shows and runs the shared
// query at once; every run writes the current query back into the URL so the
// address bar — and the copy button — is a shareable permalink.
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import SparqlView from '../views/studio/SparqlView.vue';
import { useSiteConfig } from '../config/use-site-config';

const RESULT = {
  head: { vars: ['entry'] },
  results: { bindings: [{ entry: { type: 'uri', value: 'https://vocab.oimlsmart.org/vocab/vim-2012/concept/1.1' } }] },
};

async function mountAt(path: string) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/sparql', name: 'sparql', component: SparqlView }],
  });
  await router.push(path);
  await router.isReady();
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(String(url));
    return new Response(JSON.stringify(RESULT), { status: 200 });
  });
  const wrapper = mount(SparqlView, { global: { plugins: [router] } });
  await flushPromises();
  return { wrapper, calls, router };
}

beforeAll(async () => {
  const el = document.createElement('script');
  el.id = 'site-config-json';
  el.type = 'application/json';
  el.textContent = JSON.stringify({ id: 'test', domain: 'example.org', basePath: '/', title: 'Test', datasets: [], routing: [], branding: {}, defaults: {}, features: {} });
  document.body.append(el);
  await useSiteConfig().loadConfig();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('SparqlView', () => {
  it('a ?query= deep link shows and runs the shared query', async () => {
    const q = 'SELECT ?entry WHERE { ?entry <urn:x> ?y }';
    const { wrapper, calls } = await mountAt(`/sparql?query=${encodeURIComponent(q)}`);
    expect((wrapper.find('[data-testid="sparql-query"]').element as HTMLTextAreaElement).value).toBe(q);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/sparql?query=');
    expect(wrapper.find('[data-testid="sparql-permalink"]').exists()).toBe(true);
    expect(wrapper.find('tbody tr').text()).toContain('vim-2012/concept/1.1');
  });

  it('running writes the query into the URL as its permalink', async () => {
    const { wrapper, calls, router } = await mountAt('/sparql');
    expect(calls).toHaveLength(0);
    expect(router.currentRoute.value.query.query).toBeUndefined();
    await wrapper.find('[data-testid="sparql-run"]').trigger('click');
    await flushPromises();
    const typed = (wrapper.find('[data-testid="sparql-query"]').element as HTMLTextAreaElement).value;
    expect(router.currentRoute.value.query.query).toBe(typed);
    expect(calls).toHaveLength(1);
  });
});
