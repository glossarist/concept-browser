import { describe, it, expect } from 'vitest';
import { Parser, Store } from 'n3';
import { buildAgentsTurtle as _buildAgentsTurtle } from '../../../scripts/lib/agents-turtle';

const buildAgentsTurtle = _buildAgentsTurtle as unknown as (...args: any[]) => Promise<string>;

function parse(turtle: string): Store {
  const parser = new Parser({ format: 'Turtle' });
  const store = new Store();
  store.addQuads(parser.parse(turtle));
  return store;
}

const FOAF = 'http://xmlns.com/foaf/0.1/';
const PROV = 'http://www.w3.org/ns/prov#';
const DCTERMS = 'http://purl.org/dc/terms/';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

// Agent-role taxonomy literals (concept-model#105, ontologies/taxonomies/
// agent-role.ttl) — pinned as literals, exactly as glossarist-js's own
// agents-emitter test pins them, so this suite fails alongside
// glossarist-js's if the canonical IRIs ever move (mirror parity).
const AGENT_ROLE_SCHEME = 'https://www.glossarist.org/ontologies/agentRole';
const AGENT_ROLE_PREDICATE = AGENT_ROLE_SCHEME; // name-as-scheme convention
const AGENT_ROLE_IRIS = {
  contributor: `${AGENT_ROLE_SCHEME}/contributor`,
  maintainer: `${AGENT_ROLE_SCHEME}/maintainer`,
  publisher: `${AGENT_ROLE_SCHEME}/publisher`,
};

describe('buildAgentsTurtle (mjs)', () => {
  it('parses without errors', async () => {
    const ttl = await buildAgentsTurtle([{ name: 'Ada Lovelace' }], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    expect(store.size).toBeGreaterThan(0);
  });

  it('types each person as foaf:Person, prov:Person, prov:Agent', async () => {
    const ttl = await buildAgentsTurtle([{ name: 'Ada Lovelace' }], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    const types = store.getObjects('https://glossarist.org/agent/ada-lovelace', RDF_TYPE, null).map(q => q.value);
    expect(types).toContain(`${FOAF}Person`);
    expect(types).toContain(`${PROV}Person`);
    expect(types).toContain(`${PROV}Agent`);
  });

  it('records name, mailto mbox, role, and seeAlso', async () => {
    const ttl = await buildAgentsTurtle([
      { name: 'Ada Lovelace', email: 'ada@example.org', role: 'Editor', url: 'https://example.org/ada' },
    ], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    const iri = 'https://glossarist.org/agent/ada-lovelace';
    expect(store.getObjects(iri, `${FOAF}name`, null).map(q => q.value)).toContain('Ada Lovelace');
    expect(store.getObjects(iri, `${FOAF}mbox`, null).map(q => q.value)).toContain('mailto:ada@example.org');
    expect(store.getObjects(iri, `${DCTERMS}description`, null).map(q => q.value)).toContain('Editor');
    expect(store.getObjects(iri, 'http://www.w3.org/2000/01/rdf-schema#seeAlso', null).map(q => q.value)).toContain('https://example.org/ada');
  });

  it('creates a single prov:Organization per unique organization', async () => {
    const ttl = await buildAgentsTurtle([
      { name: 'Alice', organization: 'ISO' },
      { name: 'Bob',   organization: 'ISO' },
    ], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    const types = store.getObjects('https://glossarist.org/org/iso', RDF_TYPE, null).map(q => q.value);
    expect(types).toContain(`${FOAF}Organization`);
    expect(types).toContain(`${PROV}Organization`);
  });

  it('emits only prefix declarations for an empty input', async () => {
    const ttl = await buildAgentsTurtle([], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    expect(ttl).toContain('@prefix foaf:');
    expect(ttl).not.toContain('<https://glossarist.org/agent/');
  });

  it('throws when agentBase is missing (no hardcoded default)', async () => {
    await expect(buildAgentsTurtle([{ name: 'X' }])).rejects.toThrow('agentBase');
  });

  it('throws when orgBase is missing (no hardcoded default)', async () => {
    await expect(
      buildAgentsTurtle([{ name: 'X' }], 'https://example.org/agent'),
    ).rejects.toThrow('orgBase');
  });

  // ── Agent-role taxonomy (#159 parity with glossarist-js) ──

  it('emits the taxonomy IRI for a matched role alongside the description literal', async () => {
    const ttl = await buildAgentsTurtle(
      [{ name: 'Ronald Tse', role: 'maintainer' }],
      'https://glossarist.org/agent',
      'https://glossarist.org/org',
    );
    const store = parse(ttl);
    const iri = 'https://glossarist.org/agent/ronald-tse';
    const typed = store.getObjects(iri, AGENT_ROLE_PREDICATE, null);
    expect(typed.length).toBe(1);
    expect(typed[0].termType).toBe('NamedNode');
    expect(typed[0].value).toBe(AGENT_ROLE_IRIS.maintainer);
    // Backward compat: the description literal stays in every case.
    expect(store.getObjects(iri, `${DCTERMS}description`, null).map(q => q.value))
      .toContain('maintainer');
  });

  it('matches scheme members trimmed and case-insensitively', async () => {
    const cases = [
      ['  Contributor  ', AGENT_ROLE_IRIS.contributor],
      ['MAINTAINER', AGENT_ROLE_IRIS.maintainer],
      ['Publisher', AGENT_ROLE_IRIS.publisher],
    ];
    for (const [role, expectedIri] of cases) {
      const ttl = await buildAgentsTurtle(
        [{ name: 'X Y', role }],
        'https://glossarist.org/agent',
        'https://glossarist.org/org',
      );
      const store = parse(ttl);
      const typed = store.getObjects('https://glossarist.org/agent/x-y', AGENT_ROLE_PREDICATE, null);
      expect(typed.map(q => q.value), `role "${role}"`).toEqual([expectedIri]);
    }
  });

  it('keeps unmatched free text as dcterms:description only — no invented roles', async () => {
    const ttl = await buildAgentsTurtle(
      [
        { name: 'Jane Doe', role: 'Senior Editor' },
        { name: 'John Roe', role: 'editor' },
        { name: 'Jane Roe', role: '   ' },
      ],
      'https://glossarist.org/agent',
      'https://glossarist.org/org',
    );
    const store = parse(ttl);
    // No typed role quads anywhere in the graph.
    expect([...store].filter(q => q.predicate.value === AGENT_ROLE_PREDICATE)).toEqual([]);
    // Free text survives as the description literal.
    expect(store.getObjects('https://glossarist.org/agent/jane-doe', `${DCTERMS}description`, null).map(q => q.value))
      .toEqual(['Senior Editor']);
    expect(store.getObjects('https://glossarist.org/agent/john-roe', `${DCTERMS}description`, null).map(q => q.value))
      .toEqual(['editor']);
    expect(store.getObjects('https://glossarist.org/agent/jane-roe', `${DCTERMS}description`, null).map(q => q.value))
      .toEqual(['   ']);
  });

  it('emits no role quads when role is absent', async () => {
    const ttl = await buildAgentsTurtle(
      [{ name: 'No Role' }],
      'https://glossarist.org/agent',
      'https://glossarist.org/org',
    );
    const store = parse(ttl);
    expect([...store].filter(q => q.predicate.value === AGENT_ROLE_PREDICATE)).toEqual([]);
    expect(store.getObjects('https://glossarist.org/agent/no-role', `${DCTERMS}description`, null)).toEqual([]);
  });

  it('renders the typed IRI in Turtle output for a matched role', async () => {
    const ttl = await buildAgentsTurtle(
      [{ name: 'Ronald Tse', role: 'maintainer' }],
      'https://glossarist.org/agent',
      'https://glossarist.org/org',
    );
    // The new predicate has no prefix in this builder's prefix map, so it
    // serializes as full IRIs — the same form glossarist-js's own test
    // asserts for #159.
    expect(ttl).toContain(
      '<https://www.glossarist.org/ontologies/agentRole> <https://www.glossarist.org/ontologies/agentRole/maintainer>',
    );
    // This builder's prefix map covers dcterms, so the kept literal is prefixed.
    expect(ttl).toContain('dcterms:description "maintainer"');
  });
});
