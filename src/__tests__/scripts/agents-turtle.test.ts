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

// Scheme-emission vocabulary (pinned as literals, exactly as
// glossarist-js's #161 tests pin them — mirror parity).
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SKOS_CONCEPT_SCHEME = 'http://www.w3.org/2004/02/skos/core#ConceptScheme';
const SKOS_CONCEPT = 'http://www.w3.org/2004/02/skos/core#Concept';
const SKOS_IN_SCHEME = 'http://www.w3.org/2004/02/skos/core#inScheme';
const SKOS_HAS_TOP_CONCEPT = 'http://www.w3.org/2004/02/skos/core#hasTopConcept';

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

  it('emits prefixes plus the agent-role scheme for an empty input', async () => {
    const ttl = await buildAgentsTurtle([], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    expect(ttl).toContain('@prefix foaf:');
    // No agent instance IRIs — but the scheme itself is input-independent
    // (#161), so agents.ttl is self-contained even with no contributors.
    expect(ttl).not.toContain('<https://glossarist.org/agent/');
    expect(ttl).toContain(`<${AGENT_ROLE_SCHEME}> a <${SKOS_CONCEPT_SCHEME}>`);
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

// ── Agent-role ConceptScheme emission (#161 parity with glossarist-js) ──

describe('buildAgentsTurtle scheme emission (#161)', () => {
  it('emits the skos:ConceptScheme node with its canonical label', async () => {
    const ttl = await buildAgentsTurtle([{ name: 'Ada Lovelace' }], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    expect(store.getObjects(AGENT_ROLE_SCHEME, RDF_TYPE, null).map(q => q.value))
      .toContain(SKOS_CONCEPT_SCHEME);
    expect(store.getObjects(AGENT_ROLE_SCHEME, RDFS_LABEL, null).map(q => q.value))
      .toContain('Agent Role');
    // Name-as-scheme convention: the scheme node is never the predicate
    // of its own scheme quads (the gloss:agentRole link role belongs to
    // instance data from agentsToQuads + ensureAgentRoleQuads).
    expect([...store].filter(q => q.predicate.value === AGENT_ROLE_PREDICATE && q.subject.value === AGENT_ROLE_SCHEME))
      .toEqual([]);
  });

  it('emits all three members: skos:Concept + label + inScheme + hasTopConcept', async () => {
    const ttl = await buildAgentsTurtle([{ name: 'Ada Lovelace' }], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    const store = parse(ttl);
    for (const [name, iri] of Object.entries(AGENT_ROLE_IRIS)) {
      expect(store.getObjects(iri, RDF_TYPE, null).map(q => q.value), `expected ${name} typed skos:Concept`)
        .toContain(SKOS_CONCEPT);
      expect(store.getObjects(iri, RDFS_LABEL, null).map(q => q.value), `expected rdfs:label "${name}"`)
        .toContain(name);
      expect(store.getObjects(iri, SKOS_IN_SCHEME, null).map(q => q.value), `expected ${name} skos:inScheme the scheme`)
        .toContain(AGENT_ROLE_SCHEME);
      expect(store.getObjects(AGENT_ROLE_SCHEME, SKOS_HAS_TOP_CONCEPT, null).map(q => q.value), `expected skos:hasTopConcept pointing at ${name}`)
        .toContain(iri);
    }
    // The scheme adds exactly 14 quads (2 scheme + 3 members × 4), all
    // keyed by the scheme or member subjects — instance quads (Ada's
    // typed agent, the gloss:agentRole link) are not part of the count.
    const schemeQuadCount = [...store].filter(q =>
      q.subject.value === AGENT_ROLE_SCHEME ||
      Object.values(AGENT_ROLE_IRIS).includes(q.subject.value),
    ).length;
    expect(schemeQuadCount).toBe(14);
  });

  it('renders the same emitted-Turtle shape glossarist-js #161 pins', async () => {
    const ttl = await buildAgentsTurtle([{ name: 'Ada Lovelace' }], 'https://glossarist.org/agent', 'https://glossarist.org/org');
    // The scheme IRIs have no prefix in this builder's prefix map — full
    // IRIs, the form glossarist-js's own scheme test asserts (this
    // glossarist's writer separates subject blocks with single newlines
    // rather than its newer blank-line style, so the pins are substring
    // assertions on the same triples).
    expect(ttl).toContain(`<${AGENT_ROLE_SCHEME}> a <${SKOS_CONCEPT_SCHEME}>`);
    expect(ttl).toContain(`<${SKOS_HAS_TOP_CONCEPT}> <${AGENT_ROLE_IRIS.contributor}>`);
    expect(ttl).toContain('"Agent Role"@en');
    for (const [name, iri] of Object.entries(AGENT_ROLE_IRIS)) {
      expect(ttl).toContain(`<${iri}> a <${SKOS_CONCEPT}>`);
      expect(ttl).toContain(`rdfs:label "${name}"@en`);
      expect(ttl).toContain(`<${SKOS_IN_SCHEME}> <${AGENT_ROLE_SCHEME}>`);
    }
  });

  it('is additive and input-independent: identical scheme graph for any contributors', async () => {
    const empty = parse(await buildAgentsTurtle([], 'https://glossarist.org/agent', 'https://glossarist.org/org'));
    const withAgents = parse(await buildAgentsTurtle(
      [
        { name: 'Ronald Tse', role: 'maintainer' },
        { name: 'Jane Doe', role: 'Senior Editor' },
        { name: 'ISO', organization: 'ISO' },
      ],
      'https://glossarist.org/agent',
      'https://glossarist.org/org',
    ));
    for (const store of [empty, withAgents]) {
      expect(store.getObjects(AGENT_ROLE_SCHEME, RDF_TYPE, null).map(q => q.value)).toEqual([SKOS_CONCEPT_SCHEME]);
      expect(store.getObjects(AGENT_ROLE_SCHEME, RDFS_LABEL, null).map(q => q.value)).toEqual(['Agent Role']);
      expect(store.getObjects(AGENT_ROLE_SCHEME, SKOS_HAS_TOP_CONCEPT, null).map(q => q.value).sort())
        .toEqual(Object.values(AGENT_ROLE_IRIS).sort());
    }
    // The instance quads ride alongside without duplicating scheme triples.
    expect(withAgents.getObjects(`${AGENT_ROLE_SCHEME}/maintainer`, RDF_TYPE, null).map(q => q.value))
      .toEqual([SKOS_CONCEPT]);
    // The typed role link from #159 still resolves into the same graph…
    expect(withAgents.getObjects('https://glossarist.org/agent/ronald-tse', AGENT_ROLE_PREDICATE, null).map(q => q.value))
      .toEqual([AGENT_ROLE_IRIS.maintainer]);
  });
});
