// Agents turtle builder — emits foaf:Person / prov:Organization from
// contributor declarations.
//
// Delegates to glossarist-js's agents emitter + writeTurtle.

import {
  agentsFromContributors,
  agentsToQuads,
  collectQuads,
  literal,
  namedNode,
  quad,
  writeTurtle,
} from 'glossarist/rdf';
import * as sharedRdf from 'glossarist/rdf';

// ── Agent-role taxonomy (concept-model#105, ontologies/taxonomies/
// agent-role.ttl): a closed three-member SKOS scheme — contributor,
// maintainer, publisher. glossarist ≥0.4.66 (#159) resolves
// Contributor#role free text against it inside agentsToQuads and
// glossarist ≥0.4.67 (#161) exports agentsSchemeToQuads — the scheme
// node + member concepts emission below — as the shared source of
// truth; the currently resolvable range (0.4.61–0.4.65) predates both,
// so they are mirrored here (canonical ontology identity, not
// deployment config — see CLAUDE.md). ensureAgentRoleQuads uses ensure
// semantics — it skips any role quad the library already emitted — and
// the scheme emission prefers the shared export when present, so the
// output is identical on both sides of the 0.4.66/0.4.67 boundaries,
// and this mirror block is deleted once the dependency floor reaches a
// glossarist with #161. The cast is the version-skew bridge: pre-#159
// typings lack the exports.
const shared = sharedRdf as Record<string, any>;

const AGENT_ROLE_SCHEME: string =
  shared.AGENT_ROLE_SCHEME ?? 'https://www.glossarist.org/ontologies/agentRole';
// Name-as-scheme convention (gloss:completeness precedent): the
// gloss:agentRole object property shares its IRI with the scheme.
const AGENT_ROLE_PREDICATE: string =
  shared.AGENT_ROLE_PREDICATE ?? AGENT_ROLE_SCHEME;
const AGENT_ROLE_IRIS: Record<string, string> = shared.AGENT_ROLE_IRIS ?? {
  contributor: `${AGENT_ROLE_SCHEME}/contributor`,
  maintainer: `${AGENT_ROLE_SCHEME}/maintainer`,
  publisher: `${AGENT_ROLE_SCHEME}/publisher`,
};

// Mirror of #161's canonical labels, mirroring agent-role.ttl's
// skos:prefLabel values.
const AGENT_ROLE_SCHEME_LABEL = 'Agent Role';
const AGENT_ROLE_MEMBER_LABELS: Record<string, string> = {
  contributor: 'contributor',
  maintainer: 'maintainer',
  publisher: 'publisher',
};

// SKOS / RDFS / RDF vocabulary IRIs (canonical ontology identity).
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';
const RDFS_LABEL = 'http://www.w3.org/2000/01/rdf-schema#label';
const SKOS_NS = 'http://www.w3.org/2004/02/skos/core#';

// Mirror of #159's resolver: trimmed + case-insensitive against the
// three scheme members; anything else stays description-only free text.
function fallbackAgentRoleIri(
  role: string | null | undefined,
): string | undefined {
  if (role == null) return undefined;
  const token = String(role).trim().toLowerCase();
  for (const [name, iri] of Object.entries(AGENT_ROLE_IRIS)) {
    if (name === token) return iri;
  }
  return undefined;
}

const agentRoleIri: (role: string | null | undefined) => string | undefined =
  typeof shared.agentRoleIri === 'function'
    ? shared.agentRoleIri
    : fallbackAgentRoleIri;

// Mirror of #161's agentsSchemeToQuads: the closed agent-role SKOS
// ConceptScheme itself — the scheme node (typed + labelled), the three
// member concepts (typed + labelled + skos:inScheme back-links), and
// skos:hasTopConcept links from the scheme — in #161's exact emission
// order, so the emitted Turtle is identical on both sides of the
// dependency boundary. Takes no input and touches no deployment
// configuration; the quads are disjoint from agentsToQuads' instance
// data (the gloss:agentRole link uses the scheme IRI as predicate, the
// scheme emission uses it only as subject/object).
function* fallbackAgentSchemeQuads() {
  const schemeSubject = namedNode(AGENT_ROLE_SCHEME);

  yield quad(schemeSubject, namedNode(RDF_TYPE), namedNode(`${SKOS_NS}ConceptScheme`));
  yield quad(schemeSubject, namedNode(RDFS_LABEL), literal(AGENT_ROLE_SCHEME_LABEL, 'en'));

  for (const [name, iri] of Object.entries(AGENT_ROLE_IRIS)) {
    const memberSubject = namedNode(iri);

    yield quad(memberSubject, namedNode(RDF_TYPE), namedNode(`${SKOS_NS}Concept`));
    yield quad(memberSubject, namedNode(RDFS_LABEL), literal(AGENT_ROLE_MEMBER_LABELS[name] ?? name, 'en'));
    yield quad(memberSubject, namedNode(`${SKOS_NS}inScheme`), schemeSubject);
    yield quad(schemeSubject, namedNode(`${SKOS_NS}hasTopConcept`), memberSubject);
  }
}

const agentSchemeQuads: () => ReturnType<typeof collectQuads> =
  typeof shared.agentsSchemeToQuads === 'function'
    ? () => collectQuads(shared.agentsSchemeToQuads())
    : () => collectQuads(fallbackAgentSchemeQuads());

const DCTERMS_DESCRIPTION = 'http://purl.org/dc/terms/description';

function writerPrefixes() {
  return {
    foaf: 'http://xmlns.com/foaf/0.1/',
    prov: 'http://www.w3.org/ns/prov#',
    dcterms: 'http://purl.org/dc/terms/',
    rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  };
}

// Add the typed agent-role quad for every agent whose role names a
// scheme member, immediately after its dcterms:description literal —
// the placement glossarist-js's agentsToQuads uses (#159). Role quads a
// #159-capable glossarist already emitted are detected and left alone,
// so this never duplicates and is inert once the floor moves.
function ensureAgentRoleQuads(quads, agents) {
  for (const a of agents ?? []) {
    if (!a.role) continue;
    const roleIri = agentRoleIri(a.role);
    if (!roleIri) continue;
    const exists = quads.some(
      q =>
        q.subject.value === a.agentIri &&
        q.predicate.value === AGENT_ROLE_PREDICATE &&
        q.object.value === roleIri,
    );
    if (exists) continue;
    const roleQuad = quad(
      namedNode(a.agentIri),
      namedNode(AGENT_ROLE_PREDICATE),
      namedNode(roleIri),
    );
    const descriptionIndex = quads.findIndex(
      q =>
        q.subject.value === a.agentIri &&
        q.predicate.value === DCTERMS_DESCRIPTION &&
        q.object.value === a.role,
    );
    if (descriptionIndex >= 0) {
      quads.splice(descriptionIndex + 1, 0, roleQuad);
    } else {
      quads.push(roleQuad);
    }
  }
}

/**
 * @param {Array} contributors
 * @param {string} agentBase
 * @param {string} orgBase
 */
export async function buildAgentsTurtle(contributors, agentBase, orgBase) {
  if (!agentBase) throw new Error('buildAgentsTurtle requires agentBase');
  if (!orgBase) throw new Error('buildAgentsTurtle requires orgBase');
  const agents = agentsFromContributors(contributors ?? [], agentBase);
  const quads = collectQuads(agentsToQuads(agents, { orgBase }));
  ensureAgentRoleQuads(quads, agents);
  // The agent-role ConceptScheme itself (#161): additive and
  // input-independent, so agents.ttl is self-contained — the typed
  // gloss:agentRole links always point into a scheme that is present.
  const schemeQuads = agentSchemeQuads();
  return writeTurtle([...quads, ...schemeQuads], { prefixes: writerPrefixes() });
}
