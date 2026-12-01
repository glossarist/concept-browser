// Agents turtle builder — emits foaf:Person / prov:Organization from
// contributor declarations.
//
// Delegates to glossarist-js's agents emitter + writeTurtle.

import {
  agentsFromContributors,
  agentsSchemeToQuads,
  agentsToQuads,
  collectQuads,
  writeTurtle,
} from 'glossarist/rdf';

// ── Agent-role taxonomy (concept-model#105, ontologies/taxonomies/
// agent-role.ttl): a closed three-member SKOS scheme — contributor,
// maintainer, publisher. Since the dependency floor reached
// glossarist 0.4.66 (#159/#161 — see the ^0.4.66 pin in package.json),
// glossarist/rdf is the single source of truth for the AGENT_ROLE_*
// constants, agentRoleIri, the per-agent gloss:agentRole quads
// (agentsToQuads emits the typed IRI immediately after the
// dcterms:description literal, one per agent, never duplicated), and
// the scheme emission below (agentsSchemeToQuads). The former local
// mirror + ensure-semantics bridge from #278 is gone with the skew.

function writerPrefixes() {
  return {
    foaf: 'http://xmlns.com/foaf/0.1/',
    prov: 'http://www.w3.org/ns/prov#',
    dcterms: 'http://purl.org/dc/terms/',
    rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
  };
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
  // The agent-role ConceptScheme itself: additive and
  // input-independent, so agents.ttl is self-contained — the typed
  // gloss:agentRole links always point into a scheme that is present.
  // Disjoint from agentsToQuads' instance data (the gloss:agentRole
  // link uses the scheme IRI as predicate, the scheme emission uses it
  // only as subject/object), so the merge duplicates nothing.
  const schemeQuads = collectQuads(agentsSchemeToQuads());
  return writeTurtle([...quads, ...schemeQuads], { prefixes: writerPrefixes() });
}
