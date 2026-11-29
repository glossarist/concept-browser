import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { getFactory, resetFactory } from '../adapters/factory';
import { setupPinia } from './test-helpers';
import { buildConceptUri, buildConceptUriPrefix, buildDatasetUriPrefix } from '../../scripts/lib/concept-uri';

const URI_BASE = 'https://example.org/vocab';

const mockFetch = vi.fn();
global.fetch = mockFetch;

function mockJsonResponse(data: any) {
  return Promise.resolve({
    ok: true,
    status: 200,
    json: () => Promise.resolve(data),
  } as Response);
}

describe('dataset URI alignment (build-time /dataset/ prefix)', () => {
  let pinia: ReturnType<typeof setupPinia>;

  beforeEach(() => {
    pinia = setupPinia();
    resetFactory();
    mockFetch.mockReset();
  });

  afterEach(() => {
    resetFactory();
    vi.restoreAllMocks();
  });

  it('buildConceptUri emits the deployed /dataset/ route shape', () => {
    expect(buildConceptUri(URI_BASE, 'ds1', '1.1')).toBe(`${URI_BASE}/dataset/ds1/concept/1.1`);
  });

  it('exposes the build-time concept URI prefix', () => {
    expect(buildConceptUriPrefix(URI_BASE, 'ds1')).toBe(`${URI_BASE}/dataset/ds1/concept/`);
  });

  it('exposes the build-time dataset URI prefix', () => {
    expect(buildDatasetUriPrefix(URI_BASE, 'ds1')).toBe(`${URI_BASE}/dataset/ds1/`);
  });

  it('resolves build-generated /dataset/ concept URIs to the register', async () => {
    const factory = getFactory();

    mockFetch.mockImplementation((url: string) => {
      if (url.endsWith('datasets.json')) {
        return mockJsonResponse([
          { id: 'ds1', manifestUrl: '/data/ds1/manifest.json' },
        ]);
      }
      if (url.endsWith('manifest.json')) {
        return mockJsonResponse({
          id: 'ds1',
          title: 'DS1',
          description: '',
          owner: '',
          baseUrl: '/data/ds1',
          languages: ['eng'],
          conceptCount: 5,
          chunkSize: 500,
          datasetUri: 'urn:test:ds1',
          uriBase: URI_BASE,
        });
      }
      return Promise.resolve({ ok: false, status: 404 } as Response);
    });

    await factory.discoverDatasets('/datasets.json');

    const resolved = factory.resolve(buildConceptUri(URI_BASE, 'ds1', '1.1'));
    expect(resolved).toMatchObject({ type: 'internal', registerId: 'ds1', conceptId: '1.1' });
  });
});
