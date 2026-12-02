/**
 * <glossarist-term> embed widget tests (concept-browser#261).
 *
 * The REAL shipped file (public/embed/glossarist-term.js) is imported and
 * mounted as a real custom element in happy-dom; only the network seam
 * (`globalThis.fetch`) is stubbed. The stub answers the glossarist-server
 * wire shapes: `/v1/concepts/<id>?register=` concept records and
 * `/v1/search` hits. Plus the CLI contract that ships the widget into a
 * consumer's site output.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import {
  GlossaristTermElement,
  clearTermCache,
  fetchTermConcept,
  pickDesignation,
} from '../../public/embed/glossarist-term.js';

const CONCEPT_1_1 = {
  register: 'vim-2012',
  uuid: '1.1',
  identifier: '1.1',
  status: 'valid',
  title_eng: 'property of a phenomenon, body, or substance, where the property has a magnitude that can be expressed as a number and a reference',
  designations: { eng: 'quantity', fra: 'grandeur' },
};

type Route = (url: string) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;

/** Install a fetch stub routed by URL; records every URL requested. */
function installFetch(route: Route): string[] {
  const calls: string[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    calls.push(url);
    const { status, body } = await route(url);
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  }) as unknown as typeof fetch;
  return calls;
}

async function mount(attrs: Record<string, string>): Promise<GlossaristTermElement> {
  const el = document.createElement('glossarist-term') as GlossaristTermElement;
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  document.body.append(el);
  return el;
}

const text = (el: GlossaristTermElement): string => el.shadowRoot?.textContent ?? '';

let originalFetch: typeof globalThis.fetch;

beforeEach(() => {
  clearTermCache();
  originalFetch = globalThis.fetch;
  document.body.replaceChildren();
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('<glossarist-term> — card', () => {
  it('is defined as a custom element and renders designation, id, status and title', async () => {
    expect(customElements.get('glossarist-term')).toBe(GlossaristTermElement);
    const calls = installFetch((url) => (url.startsWith('/v1/concepts/') ? { status: 200, body: CONCEPT_1_1 } : { status: 404, body: {} }));
    const el = await mount({ register: 'vim-2012', concept: '1.1', lang: 'eng' });
    await vi.waitFor(() => expect(text(el)).toContain('quantity'));

    // Exactly the API call, same-origin by default.
    expect(calls).toEqual(['/v1/concepts/1.1?register=vim-2012']);
    const root = el.shadowRoot!;
    expect(root.querySelector('.term')?.textContent).toBe('quantity');
    expect(root.querySelector('.id')?.textContent).toBe('1.1');
    expect(root.querySelector('.status')?.textContent).toBe('valid');
    expect(root.querySelector('.title')?.textContent).toContain('property of a phenomenon');
    expect(root.querySelector('.lang')?.textContent).toBe('eng');
    expect(root.querySelector('style')).not.toBeNull();
    expect(root.querySelector('.card')?.getAttribute('aria-label')).toBe('quantity (1.1) — vim-2012');
  });

  it('uses the requested language and honours a cross-origin base attribute', async () => {
    const calls = installFetch(() => ({ status: 200, body: CONCEPT_1_1 }));
    const el = await mount({ register: 'vim-2012', concept: '1.1', lang: 'fra', base: 'https://api.example.org/' });
    await vi.waitFor(() => expect(text(el)).toContain('grandeur'));
    expect(calls).toEqual(['https://api.example.org/v1/concepts/1.1?register=vim-2012']);
    expect(el.shadowRoot!.querySelector('.lang')?.textContent).toBe('fra');
  });

  it('falls back to another language honestly when the requested one has no designation', async () => {
    installFetch(() => ({ status: 200, body: CONCEPT_1_1 }));
    const el = await mount({ register: 'vim-2012', concept: '1.1', lang: 'deu' });
    await vi.waitFor(() => expect(text(el)).toContain('quantity'));
    expect(el.shadowRoot!.querySelector('.lang')?.textContent).toBe('designation in eng (no deu)');
  });

  it('keys the id label on uuid and omits a missing title (live API shape)', async () => {
    // The deployed server answers uuid "1.1" but a word in `identifier`,
    // and no title_eng for this concept.
    installFetch(() => ({ status: 200, body: { register: 'vim-2012', uuid: '1.1', identifier: 'quantity', status: 'valid', title_eng: null, designations: { eng: 'quantity' } } }));
    const el = await mount({ register: 'vim-2012', concept: '1.1' });
    await vi.waitFor(() => expect(text(el)).toContain('quantity'));
    expect(el.shadowRoot!.querySelector('.id')?.textContent).toBe('1.1');
    expect(el.shadowRoot!.querySelector('.title')).toBeNull();
    expect(el.shadowRoot!.querySelector('.status')?.textContent).toBe('valid');
  });

  it('re-renders on a lang change without refetching', async () => {
    const calls = installFetch(() => ({ status: 200, body: CONCEPT_1_1 }));
    const el = await mount({ register: 'vim-2012', concept: '1.1', lang: 'eng' });
    await vi.waitFor(() => expect(text(el)).toContain('quantity'));
    el.setAttribute('lang', 'fra');
    await vi.waitFor(() => expect(text(el)).toContain('grandeur'));
    expect(calls).toHaveLength(1);
  });
});

describe('<glossarist-term> — lookup and honest states', () => {
  it('accepts an exact designation when the id is unknown', async () => {
    const calls = installFetch((url) => {
      if (url === '/v1/concepts/quantity?register=vim-2012') return { status: 404, body: { title: 'Unknown concept' } };
      if (url.startsWith('/v1/search?')) {
        return { status: 200, body: { hits: [{ register: 'vim-2012', uuid: '9.9', lang: 'eng', designation: 'Quantity ' }] } };
      }
      if (url === '/v1/concepts/9.9?register=vim-2012') return { status: 200, body: { ...CONCEPT_1_1, uuid: '9.9', identifier: '9.9', designations: { eng: 'Quantity ' } } };
      return { status: 404, body: {} };
    });
    const el = await mount({ register: 'vim-2012', concept: 'quantity' });
    await vi.waitFor(() => expect(text(el)).toContain('9.9'));
    expect(calls).toEqual([
      '/v1/concepts/quantity?register=vim-2012',
      '/v1/search?q=quantity&register=vim-2012&limit=10',
      '/v1/concepts/9.9?register=vim-2012',
    ]);
  });

  it('never presents an inexact search hit as the requested concept', async () => {
    installFetch((url) => {
      if (url.startsWith('/v1/concepts/')) return { status: 404, body: {} };
      return { status: 200, body: { hits: [{ register: 'vim-2012', uuid: '1.1', lang: 'eng', designation: 'quantity' }] } };
    });
    const el = await mount({ register: 'vim-2012', concept: 'quant' });
    await vi.waitFor(() => expect(text(el)).toContain('not found'));
    expect(text(el)).toContain('“quant” not found in register vim-2012');
    expect(el.shadowRoot!.querySelector('.term')).toBeNull();
  });

  it('ignores hits from another register', async () => {
    const calls = installFetch((url) => {
      if (url.startsWith('/v1/concepts/')) return { status: 404, body: {} };
      return { status: 200, body: { hits: [{ register: 'vim-2007', uuid: '1.1', designation: 'quantity' }] } };
    });
    const el = await mount({ register: 'vim-2012', concept: 'quantity' });
    await vi.waitFor(() => expect(text(el)).toContain('not found'));
    expect(calls).toHaveLength(2);
  });

  it('reports an API failure as an error, distinct from not found', async () => {
    installFetch(() => ({ status: 500, body: {} }));
    const el = await mount({ register: 'vim-2012', concept: '1.1' });
    await vi.waitFor(() => expect(text(el)).toContain('Could not load concept “1.1” from register vim-2012.'));
    expect(text(el)).not.toContain('not found');
  });

  it('says so when register or concept is missing instead of fetching', async () => {
    const calls = installFetch(() => ({ status: 200, body: CONCEPT_1_1 }));
    const el = await mount({ register: 'vim-2012' });
    await vi.waitFor(() => expect(text(el)).toContain('Could not load concept'));
    expect(calls).toHaveLength(0);
  });
});

describe('<glossarist-term> — robustness', () => {
  it('renders API text as text, never markup', async () => {
    installFetch(() => ({
      status: 200,
      body: { ...CONCEPT_1_1, designations: { eng: '<img src=x onerror=alert(1)>' }, title_eng: '<script>alert(1)</script>' },
    }));
    const el = await mount({ register: 'vim-2012', concept: '1.1' });
    await vi.waitFor(() => expect(text(el)).toContain('<img src=x onerror=alert(1)>'));
    expect(el.shadowRoot!.querySelector('img')).toBeNull();
    expect(el.shadowRoot!.querySelector('script')).toBeNull();
  });

  it('ignores a stale response that lands after a newer request', async () => {
    let releaseFirst: (r: { status: number; body: unknown }) => void = () => {};
    const first = new Promise<{ status: number; body: unknown }>((r) => { releaseFirst = r; });
    installFetch((url) => {
      if (url.startsWith('/v1/concepts/old')) return first;
      return { status: 200, body: { ...CONCEPT_1_1, identifier: 'new', designations: { eng: 'newer term' } } };
    });
    const el = await mount({ register: 'vim-2012', concept: 'old' });
    el.setAttribute('concept', 'new');
    await vi.waitFor(() => expect(text(el)).toContain('newer term'));
    releaseFirst({ status: 200, body: { ...CONCEPT_1_1, identifier: 'old', designations: { eng: 'stale term' } } });
    await new Promise((r) => setTimeout(r, 20));
    expect(text(el)).toContain('newer term');
    expect(text(el)).not.toContain('stale term');
  });

  it('caches resolved records for the page lifetime', async () => {
    const calls = installFetch(() => ({ status: 200, body: CONCEPT_1_1 }));
    const a = await mount({ register: 'vim-2012', concept: '1.1' });
    await vi.waitFor(() => expect(text(a)).toContain('quantity'));
    const b = await mount({ register: 'vim-2012', concept: '1.1' });
    await vi.waitFor(() => expect(text(b)).toContain('quantity'));
    expect(calls).toHaveLength(1);
    clearTermCache();
    await fetchTermConcept('', 'vim-2012', '1.1');
    expect(calls).toHaveLength(2);
  });
});

describe('pickDesignation', () => {
  it('prefers the requested language, then eng, then any other, and reports the fallback', () => {
    const record = { designations: { fra: 'grandeur', deu: 'Größe' } };
    expect(pickDesignation(record, 'fra')).toEqual({ designation: 'grandeur', lang: 'fra', fallback: false });
    expect(pickDesignation(record, 'eng')).toEqual({ designation: 'Größe', lang: 'deu', fallback: true });
    expect(pickDesignation({}, 'eng')).toEqual({ designation: '', lang: '', fallback: false });
    expect(pickDesignation(null, 'eng')).toEqual({ designation: '', lang: '', fallback: false });
  });
});

describe('CLI build ships the widget into the consumer site output', () => {
  const cli = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../cli/index.mjs'), 'utf8');

  it("copies the package's public/embed into the consumer's public/ (read package, write consumer)", () => {
    expect(cli).toMatch(/resolve\(pkgRoot, 'public', 'embed'\)/);
    expect(cli).toMatch(/resolve\(publicDir, 'embed'\)/);
    expect(cli).toMatch(/cpSync\(/);
  });
});
