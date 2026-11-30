// Agents turtle builder — emits foaf:Person / prov:Organization from
// contributor declarations.
//
// Delegates to glossarist-js's agents emitter + writeTurtle.

import {
  agentsFromContributors,
  agentsToQuads,
  collectQuads,
  namedNode,
  quad,
  writeTurtle,
} from 'glossarist/rdf';
import * as sharedRdf from 'glossarist/rdf';

// ── Agent-role taxonomy (concept-model#105, ontologies/taxonomies/
// agent-role.ttl): a closed three-member SKOS scheme — contributor,
// maintainer, publisher. glossarist ≥0.4.66 (#159) resolves
// Contributor#role free text against it inside agentsToQuads and
// exports the constants/resolver below as the shared source of truth;
// the currently resolvable range (0.4.61–0.4.65) predates that, so they
// are mirrored here (canonical ontology identity, not deployment config
// — see CLAUDE.md). ensureAgentRoleQuads uses ensure semantics — it
// skips any role quad the library already emitted — so the output is
// identical on both sides of the 0.4.66 boundary, and this mirror block
// is deleted once the dependency floor reaches a glossarist with #159.
// The cast is the version-skew bridge: pre-#159 typings lack the
// exports.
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
  return writeTurtle(quads, { prefixes: writerPrefixes() });
}
