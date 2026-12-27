/**
 * VerificationPanel — the dataset page's verification receipt card (#338).
 *
 * Mounts the real component with the network stubbed at the fetch boundary:
 *   - receipt present → SHACL shapes + verdict, run id, source, counts,
 *     artifact hashes are rendered; "not recorded" fields show their reason
 *   - receipt absent (404) → the honest "no receipt" state, no facts
 *   - transport failure → the failure line with a retry
 *   - the /conformance link appears only when site-config names a register
 *     API origin (features.api_base); otherwise there is no link at all
 */
import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { mount, flushPromises } from '@vue/test-utils';
import VerificationPanel from '../components/VerificationPanel.vue';
import { locale } from '../i18n';
import { useSiteConfig } from '../config/use-site-config';
import { conformanceUrl } from '../utils/conformance-url';
import type { VerificationReceipt } from '../adapters/wire';

function makeReceipt(overrides: Partial<VerificationReceipt> = {}): VerificationReceipt {
  return {
    schemaVersion: '1.0.0',
    registerId: 'test',
    generatedAt: '2026-12-27T10:00:00.000Z',
    status: 'valid',
    runId: '12345-1',
    conceptCount: 1633,
    languageStats: { eng: { terms: 1633, definitions: 1507 } },
    relationshipCount: 2802,
    source: {
      repository: 'https://github.com/iso-tc211/terminology',
      revision: null,
      revisionReason: 'fetch-datasets does not record a source revision for this dataset.',
    },
    conformance: {
      shacl: {
        status: 'not_recorded',
        shapeCount: 59,
        shapesPath: 'data/concept-model/shapes/glossarist.shacl.ttl',
        reason: 'The SHACL gate runs as a separate build step (`npm run validate:shacl`); this build recorded no verdict.',
      },
    },
    hashes: {
      indexSha256: 'a'.repeat(64),
      manifestSha256: 'b'.repeat(64),
    },
    ...overrides,
  };
}

function stubFetchReceipt(receipt: VerificationReceipt | null) {
  const fetchMock = vi.fn(async (url: string) => {
    if (receipt === null) return new Response('not found', { status: 404 });
    if (String(url).endsWith('/verification.json')) {
      return new Response(JSON.stringify(receipt), { status: 200 });
    }
    return new Response('not found', { status: 404 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

async function mountPanel(registerId = 'test') {
  const wrapper = mount(VerificationPanel, { props: { registerId } });
  await flushPromises();
  return wrapper;
}

beforeAll(() => {
  locale.value = 'eng';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('conformanceUrl', () => {
  it('builds <apiBase>/conformance when a register API origin is configured', () => {
    expect(conformanceUrl('https://api.example.org')).toBe('https://api.example.org/conformance');
    expect(conformanceUrl('https://api.example.org/')).toBe('https://api.example.org/conformance');
  });

  it('returns null when no origin is configured — never a guessed hostname', () => {
    expect(conformanceUrl(undefined)).toBeNull();
    expect(conformanceUrl(null)).toBeNull();
    expect(conformanceUrl('')).toBeNull();
    expect(conformanceUrl('   ')).toBeNull();
  });
});

describe('VerificationPanel — with a receipt', () => {
  it('renders run id, SHACL shapes + honest verdict, source, counts and hashes', async () => {
    stubFetchReceipt(makeReceipt());
    const wrapper = await mountPanel();

    expect(wrapper.find('[data-testid="verification-absent"]').exists()).toBe(false);
    const text = wrapper.text();
    expect(text).toContain('Verification');
    expect(text).toContain('59 shapes');
    expect(text).toContain('not recorded');
    expect(text).toContain('npm run validate:shacl');
    expect(text).toContain('12345-1');
    expect(text).toContain('2026-12-27');
    expect(text).toContain('https://github.com/iso-tc211/terminology');
    expect(text).toContain('fetch-datasets does not record a source revision');
    expect(text).toContain('1,633');
    expect(text).toContain('2,802');
    expect(text).toContain('eng: 1,633 terms · 1,507 definitions');
    const titles = wrapper.findAll('dd span[title]').map(s => s.attributes('title'));
    expect(titles).toContain('a'.repeat(64));
    expect(titles).toContain('b'.repeat(64));
    expect(text).toContain('index.json aaaaaaaaaaaa…');
    expect(text).toContain('manifest.json bbbbbbbbbbbb…');
  });

  it('shows a pass verdict with the validated file count', async () => {
    stubFetchReceipt(makeReceipt({
      conformance: { shacl: { status: 'pass', shapeCount: 59, validatedFiles: 42 } },
    }));
    const wrapper = await mountPanel();
    expect(wrapper.find('[data-testid="verification-verdict"]').text()).toContain('pass');
    expect(wrapper.text()).toContain('42 file(s) validated');
  });

  it('shows a fail verdict with the violation count', async () => {
    stubFetchReceipt(makeReceipt({
      conformance: { shacl: { status: 'fail', shapeCount: 59, violations: 3 } },
    }));
    const wrapper = await mountPanel();
    expect(wrapper.find('[data-testid="verification-verdict"]').text()).toContain('3 violations');
  });

  it('renders "not recorded" with reasons when fields are null', async () => {
    stubFetchReceipt(makeReceipt({
      source: {
        repository: null,
        repositoryReason: 'Neither register.yaml nor site-config.yml declares a source repository.',
        revision: null,
        revisionReason: 'fetch-datasets does not record a source revision for this dataset.',
      },
      conformance: { shacl: { status: 'not_recorded', shapeCount: null, reason: 'no gate ran' } },
    }));
    const wrapper = await mountPanel();
    const text = wrapper.text();
    expect(text).toContain('Neither register.yaml nor site-config.yml declares a source repository.');
    expect(text).toContain('no gate ran');
    // No SHACL count invented when the shapes file was not read
    expect(text).not.toMatch(/\d+ shapes/);
    expect(wrapper.find('[data-testid="verification-verdict"]').text()).toBe('not recorded');
  });

  it('renders no /conformance link when no register API origin is configured', async () => {
    stubFetchReceipt(makeReceipt());
    const wrapper = await mountPanel();
    expect(wrapper.find('[data-testid="verification-conformance-link"]').exists()).toBe(false);
  });
});

describe('VerificationPanel — without a receipt', () => {
  it('renders the honest absent state when verification.json is missing', async () => {
    const fetchMock = stubFetchReceipt(null);
    const wrapper = await mountPanel();

    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/data/test/verification.json'));
    expect(wrapper.find('[data-testid="verification-absent"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="verification-panel"]').text()).toContain('No verification receipt was published');
    expect(wrapper.find('dl').exists()).toBe(false);
  });

  it('renders the failure line with a retry when the fetch rejects', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('network down'); }));
    const wrapper = await mountPanel();

    expect(wrapper.find('[data-testid="verification-failed"]').exists()).toBe(true);
    expect(wrapper.text()).toContain('could not be loaded');

    stubFetchReceipt(makeReceipt());
    await wrapper.find('[data-testid="verification-failed"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-testid="verification-failed"]').exists()).toBe(false);
    expect(wrapper.text()).toContain('12345-1');
  });
});

// Config loads once per module graph (use-site-config caches `loaded`), so
// the API-origin case lives in its own describe that injects the inline
// site-config element before mounting.
describe('VerificationPanel — with a register API origin configured', () => {
  beforeAll(async () => {
    const el = document.createElement('script');
    el.id = 'site-config-json';
    el.type = 'application/json';
    el.textContent = JSON.stringify({
      id: 'test',
      domain: 'example.org',
      basePath: '/',
      title: 'Test',
      datasets: [],
      routing: [],
      branding: {},
      defaults: {},
      features: { apiBase: 'https://api.example.org' },
    });
    document.body.append(el);
    await useSiteConfig().loadConfig();
  });

  it('links to the server deployment origin /conformance', async () => {
    stubFetchReceipt(makeReceipt());
    const wrapper = await mountPanel();
    const link = wrapper.find('[data-testid="verification-conformance-link"]');
    expect(link.exists()).toBe(true);
    expect(link.attributes('href')).toBe('https://api.example.org/conformance');
  });
});
