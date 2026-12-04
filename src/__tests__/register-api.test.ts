// The register API client used by the showcase views. Pure normalization is
// tested without network; problem mapping is tested against the exact RFC 9457
// shape the worker emits (type: https://glossarist.org/problems/<code>).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiUrl, formatSummary, roleLabel, askRegister, ProblemError, sparqlRows, type SparqlJson } from '../lib/register-api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('register-api — pure normalization', () => {
  it('joins an API base without doubling slashes', () => {
    expect(apiUrl('/v1/ask')).toBe('/v1/ask');
    expect(apiUrl('/v1/ask', 'https://b.example/')).toBe('https://b.example/v1/ask');
    expect(apiUrl('/v1/ask', 'https://b.example')).toBe('https://b.example/v1/ask');
  });

  it('flattens SPARQL JSON bindings to plain cells, missing vars as empty strings', () => {
    const json: SparqlJson = {
      head: { vars: ['entry', 'definition'] },
      results: {
        bindings: [
          { entry: { type: 'uri', value: 'u1' }, definition: { type: 'literal', value: 'd1' } },
          { entry: { type: 'uri', value: 'u2' } },
        ],
      },
    };
    expect(sparqlRows(json)).toEqual({
      vars: ['entry', 'definition'],
      rows: [
        { entry: 'u1', definition: 'd1' },
        { entry: 'u2', definition: '' },
      ],
    });
    expect(sparqlRows({})).toEqual({ vars: [], rows: [] });
  });

  it('turns a role key into words', () => {
    expect(roleLabel('registerOwner')).toBe('register owner');
    expect(roleLabel('controlBody')).toBe('control body');
    expect(roleLabel('user')).toBe('user');
  });

  it('summarizes verification exactly as the read model counts it', () => {
    expect(formatSummary({ verified: 1, invalid: 0, stale: 0, unresolvable: 0 })).toBe(
      '1 verified · 0 invalid · 0 stale · 0 unresolved',
    );
  });
});

describe('register-api — problem mapping', () => {
  it('carries the server problem code and message on a 429', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(
        JSON.stringify({
          type: 'https://glossarist.org/problems/ask_budget',
          title: 'The daily answer budget is used up',
          detail: 'retrieval-only mode (mode=search) remains available',
          status: 429,
        }),
        { status: 429 },
      ),
    );
    const err = (await askRegister('q').catch((e) => e)) as ProblemError;
    expect(err).toBeInstanceOf(ProblemError);
    expect(err.status).toBe(429);
    expect(err.code).toBe('ask_budget');
    expect(err.message).toMatch(/daily answer budget is used up: retrieval-only mode/);
  });

  it('reports an unreachable service honestly (status 0, never a fake pass)', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('fetch failed');
    });
    const err = (await askRegister('q').catch((e) => e)) as ProblemError;
    expect(err).toBeInstanceOf(ProblemError);
    expect(err.status).toBe(0);
    expect(err.code).toBe('unreachable');
  });

  it('returns the parsed body on success', async () => {
    vi.stubGlobal('fetch', async () =>
      new Response(JSON.stringify({ query: 'q', mode: 'search', answer: null, citations: [] }), { status: 200 }),
    );
    await expect(askRegister('q')).resolves.toMatchObject({ mode: 'search', citations: [] });
  });
});
