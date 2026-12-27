/**
 * Atom feed discovery on the dataset page (issue #340).
 *
 * Covers the two halves of discovery:
 *   - the `<link rel="alternate" type="application/atom+xml">` head tag the
 *     dataset view manages at runtime (set on mount, retracted on unmount,
 *     never duplicated)
 *   - the visible Atom feed link rendered next to the format downloads
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createRouter, createMemoryHistory } from 'vue-router';
import DatasetView from '../views/DatasetView.vue';
import { useVocabularyStore } from '../stores/vocabulary';
import { FEED_MEDIA_TYPE, feedHref, setAlternateFeedLink } from '../utils/feed-link';
import type { Manifest } from '../adapters/types';

function makeManifest(overrides: Partial<Manifest> = {}): Manifest {
  return {
    id: 'test',
    datasetUri: 'https://example.org/test/',
    title: 'Test Dataset',
    description: 'A test dataset',
    owner: 'ISO',
    baseUrl: '/data/test',
    languages: ['eng'],
    conceptCount: 3,
    conceptUrlTemplate: '{baseUrl}/concepts/{conceptId}.json',
    indexUrl: '{baseUrl}/index.json',
    verificationUrl: '{baseUrl}/verification.json',
    feedUrl: '{baseUrl}/feed.xml',
    contextUrl: 'https://example.org/ns/context.jsonld',
    uriBase: 'https://example.org',
    status: 'valid',
    schemaVersion: '1.0.0',
    tags: [],
    lastUpdated: '2026-12-01',
    sourceRepo: '',
    chunkSize: 1000,
    color: '#3366ff',
    ...overrides,
  };
}

function makeAdapter() {
  const concepts = [
    { id: '1', designations: { eng: 'term 1' }, eng: 'term 1', status: 'valid' },
    { id: '2', designations: { eng: 'term 2' }, eng: 'term 2', status: 'valid' },
    { id: '3', designations: { eng: 'term 3' }, eng: 'term 3', status: 'valid' },
  ];
  return {
    registerId: 'test',
    index: concepts,
    manifest: null,
    getConceptCount: () => concepts.length,
    getConcepts: () => concepts,
    isRangeLoaded: () => true,
    ensureChunksForRange: async () => {},
    ensureAllChunksLoaded: async () => {},
    getAdjacentConcepts: () => ({ prev: null, next: null }),
    getSectionTree: () => [],
  } as any;
}

async function createTestRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<div/>' } },
      { path: '/dataset/:registerId', name: 'dataset', component: { template: '<div/>' } },
      { path: '/dataset/:registerId/concept/:conceptId', name: 'concept', component: { template: '<div/>' } },
      { path: '/dataset/:registerId/stats', name: 'stats', component: { template: '<div/>' } },
      { path: '/dataset/:registerId/about', name: 'about', component: { template: '<div/>' } },
      { path: '/dataset/:registerId/curation', name: 'curation', component: { template: '<div/>' } },
      { path: '/dataset/:registerId/browse', name: 'browse', component: { template: '<div/>' } },
    ],
  });
  router.push('/dataset/test');
  await router.isReady();
  return router;
}

function activeFeedLinks(): HTMLLinkElement[] {
  return Array.from(document.head.querySelectorAll('link[data-feed-link]')) as HTMLLinkElement[];
}

describe('feedHref', () => {
  it('builds the register feed path from the deployment base URL', () => {
    expect(feedHref('isotc211', '/')).toBe('/data/isotc211/feed.xml');
    expect(feedHref('isotc211', '/vocab/')).toBe('/vocab/data/isotc211/feed.xml');
  });
});

describe('setAlternateFeedLink', () => {
  afterEach(() => {
    setAlternateFeedLink(null);
  });

  it('adds a single alternate link with the Atom media type', () => {
    setAlternateFeedLink('/data/test/feed.xml', { title: 'Test — Atom feed' });
    const links = activeFeedLinks();
    expect(links).toHaveLength(1);
    expect(links[0].rel).toBe('alternate');
    expect(links[0].type).toBe(FEED_MEDIA_TYPE);
    expect(links[0].getAttribute('href')).toBe('/data/test/feed.xml');
    expect(links[0].title).toBe('Test — Atom feed');
  });

  it('updates the existing link instead of duplicating it', () => {
    setAlternateFeedLink('/data/a/feed.xml');
    setAlternateFeedLink('/data/b/feed.xml');
    const links = activeFeedLinks();
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute('href')).toBe('/data/b/feed.xml');
  });

  it('retracts the link on null so a page without a feed leaves nothing stale', () => {
    setAlternateFeedLink('/data/test/feed.xml');
    expect(activeFeedLinks()).toHaveLength(1);
    setAlternateFeedLink(null);
    expect(activeFeedLinks()).toHaveLength(0);
  });
});

describe('DatasetView feed discovery', () => {
  let pinia: ReturnType<typeof createPinia>;
  let router: Awaited<ReturnType<typeof createTestRouter>>;

  beforeEach(async () => {
    pinia = createPinia();
    setActivePinia(pinia);
    router = await createTestRouter();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not found', { status: 404 })));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    setAlternateFeedLink(null);
  });

  function mountDataset(manifestOverrides: Partial<Manifest> = {}) {
    const store = useVocabularyStore();
    store.manifests.set('test', makeManifest(manifestOverrides));
    store.datasets.set('test', makeAdapter());
    return mount(DatasetView, {
      global: { plugins: [pinia, router] },
      props: { registerId: 'test' },
    });
  }

  it('renders the Atom feed link next to the format downloads', async () => {
    const wrapper = mountDataset({
      bulkFormats: [{ file: 'test.csv', format: 'csv', size: 2048 }],
    });
    await flushPromises();

    const link = wrapper.find('[data-testid="dataset-feed-link"]');
    expect(link.exists()).toBe(true);
    expect(link.text()).toContain('Atom feed');
    expect(link.attributes('href')).toBe('/data/test/feed.xml');
    expect(link.attributes('type')).toBe(FEED_MEDIA_TYPE);
    // still next to the download buttons
    expect(wrapper.text()).toContain('CSV (Excel)');
  });

  it('renders the feed link even when the register offers no bulk formats', async () => {
    const wrapper = mountDataset({ bulkFormats: [] });
    await flushPromises();
    expect(wrapper.find('[data-testid="dataset-feed-link"]').exists()).toBe(true);
  });

  it('publishes the head discovery link on mount and retracts it on unmount', async () => {
    const wrapper = mountDataset();
    await flushPromises();

    const links = activeFeedLinks();
    expect(links).toHaveLength(1);
    expect(links[0].rel).toBe('alternate');
    expect(links[0].type).toBe(FEED_MEDIA_TYPE);
    expect(links[0].getAttribute('href')).toBe('/data/test/feed.xml');

    wrapper.unmount();
    expect(activeFeedLinks()).toHaveLength(0);
  });
});
