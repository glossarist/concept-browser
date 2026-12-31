import fs from 'fs';
import os from 'os';
import path from 'path';
import { Worker as WorkerThread } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import yaml from 'js-yaml';
import {
  naturalSort,
  Register,
  parseMention,
  parseMentions,
  InvalidMentionError,
  parseConceptYaml,
  conceptToTurtle,
  conceptsToTbx,
  conceptsToCsv,
  emitOutputSet,
  type Concept,
} from 'glossarist';
import { loadSiteConfig } from './load-site-config';
import { collectStandardKeys, standardKey, standardLabel } from '../src/utils/source-standard';
import type { StandardsIndex } from '../src/adapters/standards-index';
import { getGroups } from './lib/concept-groups';
import { StreamingAggregate } from './lib/streaming-aggregate';
import { consumeDatasetEntities } from './lib/build/non-verbal-consumer';
import { copyImageAssets } from './lib/build/image-assets';
import { buildCurationReport, collectCurationFlags, type CurationEntry } from './lib/curation';
import {
  buildNavigationIndex,
  collectNavigationEntry,
  type NavigationEntry,
} from './lib/navigation';
import { buildDatasetTurtle } from './lib/dataset-turtle';
import { buildActivityTurtle } from './lib/build-activity-turtle';
import { buildVocabularyTurtle } from './lib/vocab-turtle';
import { buildAgentsTurtle } from './lib/agents-turtle';
import { buildVersionHistoryTurtle } from './lib/version-turtle';
import { buildBibliographyTurtle } from './lib/bibliography-turtle';
import { buildVerificationReceipt, REVISION_NOT_RECORDED_REASON, SHACL_NOT_RECORDED_REASON } from './lib/verification-receipt';
import { readShaclShapeCount } from './lib/shacl-shapes';
import {
  buildAtomFeed,
  atomDate,
  bulkFormatMediaType,
  findLineageGroup,
  orderLineageEditions,
} from './lib/atom-feed';
import { ttlLit } from './lib/turtle-escape';
import { firstNonEmpty } from './lib/first-non-empty';
import { normalizeBibliography } from './lib/bibliography';
import type {
  HarmonizedConcept,
  YamlManagedConceptDoc,
  YamlManifest,
  YamlBibliographyEntry,
  YamlNewsFrontmatter,
  YamlContentPage,
} from './lib/yaml-types';
import { buildConceptUri, buildConceptUriPrefix, buildSiteOrigin } from './lib/concept-uri';
import {
  loadConceptFile,
  readYaml,
  stripHtml,
  splitMultiplicity,
  LEGACY_MULTIPLICITY_MAP,
  LEGACY_CERTAINTY_FROM_AXIS,
} from './lib/harmonize-concept';
import {
  termToDesignation,
  defsToJsonLd,
  refToJsonLd,
  localityToJsonLd,
  sourcesToJsonLd,
  refsToJsonLd,
  citationToJsonLd,
} from './lib/jsonld-emitter';

// MECE partitive multiplicity: 2 independent axes (ISO 704:2022).
//   presence × count
// Legacy 5-value `multiplicity` and 2-value `certainty` map into the
// 2-axis model — keep emitting them for one release cycle so consumers
// that still read the legacy fields keep working.
// (LEGACY_MULTIPLICITY_MAP and LEGACY_CERTAINTY_FROM_AXIS imported from harmonize-concept.ts)


const __dirname = path.dirname(new URL(import.meta.url).pathname);
const ROOT = process.cwd();
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(PUBLIC, 'data');

/**
 * Resolve a dataset's source directory.
 * - If `ds.localPath` is set, use it in-place (resolved against ROOT).
 *   No staging, no copy. fetch-datasets.mjs verifies the path is safe.
 * - Otherwise fall back to the standard .datasets/<id>/ staging dir.
 */
function datasetDir(ds: Record<string, any>): string {
  return ds.localPath
    ? path.resolve(ROOT, ds.localPath)
    : path.join(ROOT, '.datasets', ds.id);
}

const DS_PALETTE = [
  '#3366ff', '#0d9488', '#d97706', '#8b5cf6',
  '#ec4899', '#059669', '#dc2626', '#6366f1',
  '#0891b2', '#65a30d',
];


function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data));
}

function sha256File(filePath) {
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

// One run id per build: the PROV activity record and every register's
// verification receipt must name the SAME run, so the id is fixed once
// at module load and passed around, never recomputed per artifact.
const RUN_ID = process.env.GITHUB_RUN_ID
  ? `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT ?? '1'}`
  : `local-${new Date().toISOString().replace(/[:.]/g, '-')}`;

// Verification receipts (#338) name the SHACL shape set a register is
// held to. The vendored shapes file is shared by every register — parse
// it once per build, not once per register.
const SHACL_SHAPES_RELATIVE_PATH = 'data/concept-model/shapes/glossarist.shacl.ttl';
const SHACL_SHAPE_COUNT = await readShaclShapeCount(path.join(__dirname, '..', SHACL_SHAPES_RELATIVE_PATH));

async function writeDatasetRdf(register, manifest, concepts, refMaps, opts) {
  const uriBase = refMaps?.uriBase;
  if (!uriBase) throw new Error('generate-data: uriBase is required — set uriBase in site-config.yml');
  const datasetIri = `${uriBase}/${register}/`;
  const topConceptUris = concepts
    .slice(0, 32)
    .map(c => buildConceptUri(uriBase, register, c.id));

  const sections = (manifest.sections ?? []).map(section => {
    const sectionId = section.id ?? section.slug ?? section.title;
    return {
      collectionIri: `${uriBase}/${register}/section/${sectionId}`,
      title: section.title ?? section.name ?? sectionId,
      memberUris: (section.members ?? []).map(id => buildConceptUri(uriBase, register, id)),
    };
  });

  const distributions = [
    {
      id: `${register}-ttl`,
      title: 'Turtle distribution',
      mediaType: 'text/turtle',
      downloadUrl: `${uriBase}/data/${register}/${register}.ttl`,
    },
    {
      id: `${register}-jsonld`,
      title: 'JSON-LD distribution',
      mediaType: 'application/ld+json',
      downloadUrl: `${uriBase}/data/${register}/${register}.jsonld`,
    },
  ];

  const ttl = await buildDatasetTurtle({
    datasetIri,
    registerId: register,
    title: manifest.title ?? register,
    description: manifest.description,
    modified: manifest.lastUpdated ?? new Date().toISOString().slice(0, 10),
    languages: opts.languages ?? ['eng'],
    distributions,
    topConceptUris,
    sections,
    sourceRepoUrl: manifest.sourceRepoUrl,
    publisherIri: manifest.publisher,
    contactIri: manifest.contactPoint,
  });
  fs.writeFileSync(path.join(DATA, register, `${register}.ttl`), ttl);
}

async function writeBuildActivity(conceptCount, datasetRegisters, baseUri) {
  const runId = RUN_ID;
  const startedAt = process.env.BUILD_STARTED_AT ?? new Date(Date.now() - 60_000).toISOString();
  const endedAt = new Date().toISOString();
  const gitSha = process.env.GITHUB_SHA ?? null;
  const gitBranch = process.env.GITHUB_REF_NAME ?? null;
  const pkgVersion = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
  const agentIri = process.env.CI_BOT_AGENT_IRI ?? null;

  const ttl = await buildActivityTurtle({
    runId,
    startedAt,
    endedAt,
    gitSha,
    gitBranch,
    toolId: 'concept-browser',
    toolVersion: pkgVersion,
    datasetRegisters,
    conceptCount,
    associatedAgentIri: agentIri,
    baseUri,
  });
  const activityDir = path.join(DATA, 'activity');
  fs.mkdirSync(activityDir, { recursive: true });
  fs.writeFileSync(path.join(activityDir, `${runId}.ttl`), ttl);
  console.log(`Emitted build activity record: data/activity/${runId}.ttl`);
}

/**
 * Atom change feed per register (issue #340) — `data/{register}/feed.xml`.
 *
 * One entry per edition when the deployment models the register's edition
 * lineage (site-config `datasetGroups` with kind `lineage`), newest first;
 * otherwise a single honest entry for the current edition — earlier
 * editions are never invented. Must run after every register's manifest is
 * on disk, because an entry carries its edition's title, date and bulk
 * formats.
 *
 * Identities come from configuration only: `atom:id` values from
 * `uriBase` (the RDF identity root), human links from the deployment's own
 * `domain` + `basePath` (see lib/concept-uri.ts buildSiteOrigin). Nothing
 * here may hardcode a hostname.
 */
function writeRegisterFeeds(registry, config, refMaps, basePathPrefix) {
  const feedStart = Date.now();
  const buildInstant = new Date().toISOString();
  const uriBase = refMaps.uriBase;
  if (!uriBase) throw new Error('generate-data: uriBase is required — set uriBase in site-config.yml');
  const siteOrigin = refMaps.siteOrigin;
  const dataUrl = registerId => `${siteOrigin}${basePathPrefix}/data/${registerId}`;
  const pageUrl = registerId => `${siteOrigin}${basePathPrefix}/dataset/${registerId}`;

  // Each edition's manifest is read more than once (ordering lookup, then
  // entry assembly); memoize so a lineage of N editions costs N reads.
  const manifestsByRegister = new Map();
  const readManifest = registerId => {
    if (!manifestsByRegister.has(registerId)) {
      let manifest = null;
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(DATA, registerId, 'manifest.json'), 'utf8'));
      } catch {
        manifest = null;
      }
      manifestsByRegister.set(registerId, manifest);
    }
    return manifestsByRegister.get(registerId);
  };

  let entryCount = 0;
  for (const ds of registry) {
    const registerId = ds.id;
    const startedAt = Date.now();
    const manifest = readManifest(registerId) ?? {};
    const summary = ds.summary ?? {};

    const group = findLineageGroup(registerId, config.datasetGroups);
    // Newest first — the order aggregators and readers expect.
    const editionIds = group?.datasets?.length
      ? orderLineageEditions(group.datasets, id => readManifest(id)?.year).reverse()
      : [registerId];

    const entries = editionIds.map(editionId => {
      const edition = editionId === registerId ? manifest : (readManifest(editionId) ?? {});
      const editionSummary = editionId === registerId ? summary : {};
      const conceptCount = edition.conceptCount ?? editionSummary.conceptCount ?? 0;
      const languages = edition.languages ?? editionSummary.languages ?? [];
      const year = edition.year ?? editionSummary.year ?? null;
      const title = edition.title ?? editionSummary.title ?? editionId;
      const summaryParts = [`${conceptCount} concepts`];
      if (languages.length) summaryParts.push(`languages: ${languages.join(', ')}`);
      if (edition.editionStatus) summaryParts.push(edition.editionStatus);

      entryCount += 1;
      return {
        // The edition's dataset IRI — the same identity dataset-turtle and
        // versions.ttl use, so the feed and the RDF agree.
        id: `${uriBase}/${editionId}/`,
        title: year ? `${title} (${year})` : title,
        // An edition's own lastUpdated is the only recorded change time;
        // the build instant stands in when a manifest carries none.
        updated: atomDate(edition.lastUpdated) ?? buildInstant,
        link: pageUrl(editionId),
        summary: summaryParts.join(' · '),
        enclosures: (edition.bulkFormats ?? []).map(f => ({
          href: `${dataUrl(editionId)}/${f.file}`,
          type: bulkFormatMediaType(f.format),
          ...(Number.isFinite(f.size) ? { length: f.size } : {}),
        })),
      };
    });

    const feed = buildAtomFeed({
      id: `${uriBase}/data/${registerId}/feed.xml`,
      title: manifest.title ?? summary.title ?? registerId,
      subtitle: manifest.description || summary.description,
      updated: buildInstant,
      selfUrl: `${dataUrl(registerId)}/feed.xml`,
      alternateUrl: pageUrl(registerId),
      author: manifest.owner ?? summary.owner,
      entries,
    });
    fs.writeFileSync(path.join(DATA, registerId, 'feed.xml'), feed);
    console.log(
      `  ${registerId}: feed.xml with ${entries.length} edition entr${entries.length === 1 ? 'y' : 'ies'} `
      + `in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`,
    );
  }
  console.log(`Emitted Atom feeds: ${registry.length} register(s), ${entryCount} entries in ${((Date.now() - feedStart) / 1000).toFixed(1)}s`);
}


function buildPatternIndex(datasets: Record<string, any>[], registerCache: Record<string, any>) {
  const entries: { prefix: string; datasetId: string }[] = [];

  for (const ds of datasets) {
    const reg: Record<string, any> | null = registerCache[ds.id] || null;
    const patterns = new Set<string>();

    // Site-config patterns (primary)
    if (ds.uri) patterns.add(ds.uri);
    for (const alias of ds.uriAliases || []) patterns.add(alias);

    // Register.yaml patterns (supplementary)
    if (reg) {
      if (reg.urn && typeof reg.urn === 'string' && reg.urn.endsWith('*')) patterns.add(reg.urn);
      for (const alias of reg.urnAliases || []) patterns.add(alias);
    }

    for (const pattern of patterns) {
      if (typeof pattern !== 'string' || !pattern.endsWith('*')) continue;
      const prefix = pattern.slice(0, -1);
      if (prefix) entries.push({ prefix, datasetId: ds.id });
    }
  }

  // Sort longest prefix first for correct longest-prefix matching
  entries.sort((a, b) => b.prefix.length - a.prefix.length);

  function resolve(uri) {
    for (const { prefix, datasetId } of entries) {
      if (uri.startsWith(prefix)) {
        return { datasetId, conceptId: uri.slice(prefix.length) };
      }
    }
    return null;
  }

  return { resolve, entries };
}

function resolveRefUri(term, refMaps) {
  const resolved = refMaps.patternIndex.resolve(term);
  if (resolved) return buildConceptUri(refMaps.uriBase, resolved.datasetId, resolved.conceptId);

  const ievMatch = term.match(/^IEV:(\d+[-\d]+)$/);
  if (ievMatch) {
    const dsId = refMaps.refPrefixMap['IEV'];
    if (dsId) return buildConceptUri(refMaps.uriBase, dsId, ievMatch[1]);
  }
  return null;
}

function buildRefMaps(config, registerCache) {
  const refPrefixMap = {};
  const patternIndex = buildPatternIndex(config.datasets, registerCache);

  // Auto-map each dataset's `ref` field to its dataset ID.
  // This enables cross-dataset link resolution: a concept in cie-2020
  // with ref: { source: "CIE S 017:2011", id: "17-245" } resolves to
  // cie-2011/concept/17-245 because cie-2011 has ref: "CIE S 017:2011".
  for (const ds of config.datasets) {
    if (ds.ref) refPrefixMap[ds.ref] = ds.id;
  }

  for (const route of config.routing || []) {
    if (route.uri && route.uri.includes('iec') && route.uri.includes('60050')) {
      const mapped = route.targetDataset;
      if (mapped) refPrefixMap['IEV'] = mapped;
    }
  }

  const xref = config.crossReferences || {};
  if (xref.refPrefixMap) Object.assign(refPrefixMap, xref.refPrefixMap);

  const uriBase = config.uriBase;
  if (!uriBase) throw new Error('site-config.yml: uriBase is required');
  // Public hosting coordinate from the deployment's own configuration —
  // `domain` carries any custom path (/vocab/, /iala-vocab). Used for
  // human-facing links (CSV uri column); uriBase stays the RDF identity.
  const siteOrigin = buildSiteOrigin(config.domain, uriBase);
  return { patternIndex, refPrefixMap, uriBase, siteOrigin, register: null };
}


// ── Mention handlers (OCP: add new mention kinds by adding handlers) ─────

/**
 * Resolve an IEV:NNN-NN-NN display form to a concept URI.
 */
function resolveIevRef(display, term, refPrefixMap, uriBase) {
  if (!display.startsWith('IEV:')) return null;
  const datasetId = refPrefixMap['IEV'];
  if (!datasetId) return null;
  return { id: buildConceptUri(uriBase, datasetId, display.slice(4)), term };
}

/**
 * Resolve a URI identifier via the pattern index.
 */
function resolvePatternRef(identifier, display, refPrefixMap, patternIndex, uriBase) {
  const r = patternIndex.resolve(identifier);
  if (!r) return null;
  return { id: buildConceptUri(uriBase, r.datasetId, r.conceptId), term: display };
}

/**
 * Handle a cite-ref mention: links to a ConceptSource entry.
 */
function handleCiteRef(parsed, allSources) {
  const sourceEntry = allSources.find(s => s.id === parsed.key);
  if (sourceEntry) {
    return {
      id: `cite:${sourceEntry.id}`,
      term: parsed.label || sourceEntry.origin?.toString?.() || sourceEntry.id,
      sourceId: sourceEntry.id,
      citation: sourceEntry.origin || null,
    };
  }
  return {
    id: `cite:${parsed.key}`,
    term: parsed.label || parsed.key,
    sourceId: parsed.key,
    citation: null,
  };
}

/**
 * Handle a numeric mention: bare concept ID in same dataset.
 */
function handleNumeric(parsed, register, uriBase) {
  if (!register) return null;
  const term = parsed.label ?? parsed.id;
  return { id: buildConceptUri(uriBase, register, parsed.id), term };
}

/**
 * Handle a designation mention (glossarist >= 0.3.7):
 * {{designation,render term}} — resolve designation to concept ID in same dataset.
 * Falls back to the raw designation as the concept ID if no lookup table exists.
 */
function handleDesignation(parsed, refMaps) {
  const register = refMaps.register;
  if (!register) return null;
  const designation = parsed.id;
  const display = parsed.label ?? designation;
  const conceptId = refMaps.designationLookup?.get(designation.toLowerCase());
  return {
    id: buildConceptUri(refMaps.uriBase, register, conceptId ?? designation),
    term: display,
  };
}

/**
 * Handle an unresolved double-brace mention: try two-arg form.
 * Format: {{conceptId, displayTerm}} — concept ID first, render term last.
 */
function handleUnresolved(body, refMaps) {
  const commaMatch = body.match(/^([^,}]+),\s*(.+)$/);
  if (!commaMatch) return null;
  const identifier = commaMatch[1].trim();
  const display = commaMatch[2].trim();

  // IEV shortform: {{IEV:shortform, display_term}}
  const iev = resolveIevRef(identifier, display, refMaps.refPrefixMap, refMaps.uriBase);
  if (iev) return iev;

  // URI pattern match
  const pattern = resolvePatternRef(identifier, display, refMaps.refPrefixMap, refMaps.patternIndex, refMaps.uriBase);
  if (pattern) return pattern;

  // Same-dataset: {{conceptId, displayTerm}} where conceptId is numeric/X.Y
  const register = refMaps.register;
  if (register && (/^\d/.test(identifier) || /^[A-Z]\.\d/.test(identifier))) {
    return { id: buildConceptUri(refMaps.uriBase, register, identifier), term: display };
  }
  return null;
}

// ── Inline reference extraction ───────────────────────────────────────────

function collectTextContent(localizedData) {
  const texts = [];
  const textFields = ['definition', 'notes', 'examples'];
  for (const field of textFields) {
    const items = localizedData[field];
    if (!items) continue;
    const arr = Array.isArray(items) ? items : [items];
    for (const item of arr) {
      texts.push(typeof item === 'string' ? item : (item.content || ''));
    }
  }
  return texts.join(' ');
}

function extractInlineRefs(localizedData, refMaps, conceptSources = []) {
  const refs = [];
  const { refPrefixMap, patternIndex, uriBase } = refMaps;
  const fullText = collectTextContent(localizedData);
  const allSources = [...(localizedData.sources || []), ...conceptSources];

  // Single-brace mentions: {uri,display} (not {{...}})
  for (const m of fullText.matchAll(/\{([^,}]+),([^,}]+)(?:,([^}]+))?\}/g)) {
    const identifier = m[1].trim();
    const display = m[2].trim();
    const altDisplay = (m[3] || '').trim();
    if (!identifier || !display) continue;

    const iev = resolveIevRef(display, identifier, refPrefixMap, uriBase);
    if (iev) { refs.push(iev); continue; }

    const pattern = resolvePatternRef(identifier, altDisplay || display, refPrefixMap, patternIndex, uriBase);
    if (pattern) { refs.push(pattern); }
  }

  // Double-brace mentions: use the strict parser from glossarist@0.4.56.
  // Bare numeric IDs and designations are implicit same-dataset concept refs.
  for (const m of fullText.matchAll(/\{\{([^{}]+?)\}\}/g)) {
    const body = m[1];

    // Skip deployment-specific kinds (not concept cross-references)
    if (/^(bib|link|image):/i.test(body)) continue;

    let segments;
    try {
      segments = parseMentions(`{{${body}}}`);
    } catch (e) {
      if (e instanceof InvalidMentionError) {
        console.warn(`  Invalid mention: {{${body}}} — ${e.reason}`);
        continue;
      }
      throw e;
    }

    for (const seg of segments) {
      if (seg.kind === 'text') continue;
      if (seg.kind === 'bib' || seg.kind === 'link' || seg.kind === 'image') continue;

      if (seg.kind === 'concept' || seg.kind === 'cite') {
        const target = seg.target;
        if (target.type === 'dataset_qualified' && target.dataset && target.id) {
          // Cross-dataset: only if co-deployed
          const dsId = refMaps.refPrefixMap[target.dataset];
          if (dsId) {
            refs.push({ id: buildConceptUri(refMaps.uriBase, dsId, target.id), term: seg.label ?? `${target.dataset}:${target.id}` });
          }
        } else if (target.type === 'urn' && target.urn) {
          // URN: resolve via pattern index
          const pattern = refMaps.patternIndex.resolve(target.urn);
          if (pattern) {
            refs.push({ id: buildConceptUri(refMaps.uriBase, pattern.datasetId, pattern.conceptId), term: seg.label ?? target.urn });
          }
        } else if (target.type === 'entity_id' && target.id) {
          // Same-dataset concept reference (bare numeric ID or designation)
          refs.push({ id: buildConceptUri(refMaps.uriBase, refMaps.register, target.id), term: seg.label ?? target.id });
        }
      }
    }
  }

  // Deduplicate by id
  const seen = new Set();
  return refs.filter(r => {
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

const LANG_CODES = ['eng', 'ara', 'deu', 'fra', 'spa', 'ita', 'jpn', 'kor', 'pol', 'por', 'srp', 'swe', 'zho', 'rus', 'fin', 'dan', 'nld', 'msa', 'nob', 'nno', 'zho'];

function yamlToJsonLd(conceptYaml, register, refMaps) {
  const termid = String(conceptYaml.termid);
  const base = refMaps.uriBase;
  const doc = {
    '@context': 'https://glossarist.org/ns/context.jsonld',
    '@id': buildConceptUri(base, register, termid),
    '@type': 'gl:Concept',
    'gl:identifier': termid,
  };

  const localizations = {};
  for (const lang of LANG_CODES) {
    const lc = conceptYaml[lang];
    if (!lc) continue;

    const lDoc = {
      '@id': `${base}/${register}/concept/${termid}/${lang}`,
      '@type': 'gl:LocalizedConcept',
      'gl:languageCode': lang,
    };

    if (lc.entry_status) lDoc['gl:entryStatus'] = lc.entry_status;
    if (lc.classification) lDoc['gl:classification'] = lc.classification;
    if (lc.review_type) lDoc['gl:reviewType'] = lc.review_type;
    if (lc.script) lDoc['gl:script'] = lc.script;
    if (lc.system) lDoc['gl:system'] = lc.system;
    if (lc.terms && lc.terms.length > 0) lDoc['gl:designation'] = lc.terms.map(termToDesignation);
    if (lc.definition) lDoc['gl:definition'] = defsToJsonLd(lc.definition);
    if (lc.notes && lc.notes.length > 0) lDoc['gl:notes'] = defsToJsonLd(lc.notes);
    if (lc.annotations && lc.annotations.length > 0) lDoc['gl:annotations'] = defsToJsonLd(lc.annotations);
    if (lc.examples && lc.examples.length > 0) lDoc['gl:examples'] = defsToJsonLd(lc.examples);
    if (lc.sources && lc.sources.length > 0) lDoc['gl:source'] = sourcesToJsonLd(lc.sources);
    if (lc.lineage_source_similarity !== undefined) lDoc['gl:lineageSourceSimilarity'] = lc.lineage_source_similarity;
    if (lc.release) lDoc['gl:release'] = lc.release;
    if (lc.review_date) lDoc['gl:reviewDate'] = lc.review_date;
    if (lc.review_decision_date) lDoc['gl:reviewDecisionDate'] = lc.review_decision_date;
    if (lc.review_decision_event) lDoc['gl:reviewDecisionEvent'] = lc.review_decision_event;
    if (lc.review_status) lDoc['gl:reviewStatus'] = lc.review_status;
    if (lc.review_decision) lDoc['gl:reviewDecision'] = lc.review_decision;
    if (lc.review_decision_notes) lDoc['gl:reviewDecisionNotes'] = lc.review_decision_notes;
    if (lc.domain) lDoc['gl:domain'] = lc.domain;
    if (lc.dates && lc.dates.length > 0) {
      lDoc['gl:dates'] = lc.dates.map(d => ({
        'gl:dateType': d.type,
        'gl:date': d.date,
      }));
    }
    if (lc.references && lc.references.length > 0) {
      lDoc['gl:references'] = refsToJsonLd(lc.references, refMaps);
    } else if (refMaps) {
      const inlineRefs = extractInlineRefs(lc, refMaps, conceptYaml._sources);
      if (inlineRefs.length > 0) {
        lDoc['gl:references'] = refsToJsonLd(inlineRefs, refMaps);
      }
    }

    localizations[lang] = lDoc;
  }

  if (Object.keys(localizations).length > 0) {
    doc['gl:localizedConcept'] = localizations;
  }

  // Managed concept-level fields (v3)
  if (conceptYaml._status) doc['gl:status'] = conceptYaml._status;
  if (conceptYaml._schemaVersion) doc['gl:schemaVersion'] = conceptYaml._schemaVersion;
  if (conceptYaml._dateAccepted) doc['gl:dateAccepted'] = conceptYaml._dateAccepted;

  if (conceptYaml._dates && conceptYaml._dates.length > 0) {
    doc['gl:dates'] = conceptYaml._dates.map(d => ({
      'gl:dateType': d.type,
      'gl:date': d.date,
    }));
  }

  if (conceptYaml._sources && conceptYaml._sources.length > 0) {
    doc['gl:source'] = sourcesToJsonLd(conceptYaml._sources);
  }

  if (conceptYaml._domains && conceptYaml._domains.length > 0) {
    doc['gl:domain'] = conceptYaml._domains.map(d => {
      const domain = { '@type': 'gl:ConceptReference' };
      if (d.concept_id) domain['gl:conceptId'] = d.concept_id;
      if (d.source) domain['gl:source'] = d.source;
      if (d.urn) domain['gl:urn'] = d.urn;
      if (d.ref_type) domain['gl:refType'] = d.ref_type;
      return domain;
    });
  }

  if (conceptYaml._related && conceptYaml._related.length > 0) {
    doc['gl:related'] = conceptYaml._related.map(r => {
      const rel = { '@type': 'gl:RelatedConcept' };
      if (r.type) rel['gl:relationshipType'] = r.type;
      if (r.content) rel['gl:content'] = r.content;
      if (r.ref) {
        const ref = {};
        if (r.ref.source) ref['gl:source'] = r.ref.source;
        if (r.ref.id) ref['gl:id'] = r.ref.id;
        if (r.ref.text) ref['gl:text'] = r.ref.text;
        rel['gl:ref'] = ref;

        // Resolve cross-dataset refs to gl:target URIs.
        // refPrefixMap maps source labels (e.g. "CIE S 017:2011") to
        // dataset IDs (e.g. "cie-2011"). When the source matches a
        // co-deployed dataset, we can build a navigable concept URI.
        if (r.ref.source && r.ref.id && refMaps?.refPrefixMap?.[r.ref.source]) {
          const datasetId = refMaps.refPrefixMap[r.ref.source];
          rel['gl:target'] = buildConceptUri(refMaps.uriBase, datasetId, r.ref.id);
        }
      }
      if (r.target) {
        rel['gl:target'] = r.target;
      }
      return rel;
    });
  }

  if (conceptYaml._partitiveRelations?.length > 0) {
    doc['gl:partitiveRelations'] = conceptYaml._partitiveRelations.map(rel => {
      const out = { '@type': 'gl:PartitiveRelation' };
      if (rel.comprehensive) {
        out['gl:comprehensive'] = refToJsonLd(rel.comprehensive, 'gl:ConceptRef');
      }
      if (Array.isArray(rel.partitives) && rel.partitives.length > 0) {
        out['gl:hasPartitive'] = rel.partitives.map(member => {
          const m = { '@type': 'gl:PartitiveMember' };
          if (member.ref) {
            m['gl:ref'] = refToJsonLd(member.ref, 'gl:ConceptRef');
          } else {
            m['gl:ref'] = refToJsonLd(member, 'gl:ConceptRef');
          }
          // ISO 704:2022 MECE axes: presence × count.
          // Prefer explicit YAML values; fall back to migrating from the
          // legacy 5-value `multiplicity` enum for one release cycle.
          const presence = member.presence
            ?? splitMultiplicity(member.multiplicity ?? '').presence;
          const count = member.count
            ?? splitMultiplicity(member.multiplicity ?? '').count;

          m['gl:presence'] = presence;
          m['gl:count'] = count;

          if (member.is_delimiting === true || member.isDelimiting === true) {
            m['gl:isDelimiting'] = true;
          }

          // Legacy gl:multiplicity + gl:certainty — emitted for one
          // release cycle. Remove after downstream consumers migrate to
          // presence + count.
          if (member.multiplicity) m['gl:multiplicity'] = member.multiplicity;
          const legacyCertainty = member.certainty
            ?? LEGACY_CERTAINTY_FROM_AXIS[presence];
          if (legacyCertainty) m['gl:certainty'] = legacyCertainty;
          return m;
        });
      }
      if (rel.completeness) {
        out['gl:completeness'] = rel.completeness;
      }
      if (rel.plurality) {
        const pl = { '@type': 'gl:TypeSharedPlurality' };
        pl['gl:isShared'] = rel.plurality.is_shared ?? rel.plurality.isShared ?? false;
        if (rel.plurality.is_uncertain ?? rel.plurality.isUncertain) {
          pl['gl:isUncertain'] = rel.plurality.is_uncertain ?? rel.plurality.isUncertain;
        }
        if (rel.plurality.shared_type ?? rel.plurality.sharedType) {
          pl['gl:sharedType'] = refToJsonLd(
            rel.plurality.shared_type ?? rel.plurality.sharedType,
            'gl:ConceptRef',
          );
        }
        out['gl:hasPlurality'] = pl;
      }
      if (rel.criterion) {
        out['gl:criterion'] = typeof rel.criterion === 'string'
          ? { default: rel.criterion }
          : rel.criterion;
      }
      return out;
    });
  }

  if (conceptYaml._genericRelations?.length > 0) {
    doc['gl:genericRelations'] = conceptYaml._genericRelations.map(rel => {
      const out = { '@type': 'gl:GenericRelation' };
      if (rel.comprehensive) {
        out['gl:comprehensive'] = refToJsonLd(rel.comprehensive, 'gl:ConceptRef');
      }
      if (Array.isArray(rel.members) && rel.members.length > 0) {
        out['gl:hasGeneric'] = rel.members.map(member => {
          const m = { '@type': 'gl:GenericMember' };
          if (member.ref) {
            m['gl:ref'] = refToJsonLd(member.ref, 'gl:ConceptRef');
          } else {
            m['gl:ref'] = refToJsonLd(member, 'gl:ConceptRef');
          }
          const presence = member.presence
            ?? splitMultiplicity(member.multiplicity ?? '').presence;
          const count = member.count
            ?? splitMultiplicity(member.multiplicity ?? '').count;
          m['gl:presence'] = presence;
          m['gl:count'] = count;
          /* ISO 704:2022 §5.5.4.2.1 — every generic member carries a
             delimiting characteristic that distinguishes it from its
             coordinate concepts. Required field. */
          if (member.delimiting_characteristic || member.delimitingCharacteristic) {
            const dc = member.delimiting_characteristic ?? member.delimitingCharacteristic;
            m['gl:delimitingCharacteristic'] = typeof dc === 'string'
              ? { default: dc }
              : dc;
          }
          if (member.multiplicity) m['gl:multiplicity'] = member.multiplicity;
          const legacyCertainty = member.certainty
            ?? LEGACY_CERTAINTY_FROM_AXIS[presence];
          if (legacyCertainty) m['gl:certainty'] = legacyCertainty;
          return m;
        });
      }
      if (rel.completeness) {
        out['gl:completeness'] = rel.completeness;
      }
      if (rel.criterion) {
        out['gl:criterion'] = typeof rel.criterion === 'string'
          ? { default: rel.criterion }
          : rel.criterion;
      }
      return out;
    });
  }

  return doc;
}

function getPrimaryDesignation(conceptYaml) {
  const descs = {};
  for (const lang of LANG_CODES) {
    const lc = conceptYaml[lang];
    if (lc && lc.terms && lc.terms.length > 0) {
      const preferredExpr = lc.terms.find(t => t.normative_status === 'preferred' && t.type === 'expression');
      const preferred = preferredExpr || lc.terms.find(t => t.normative_status === 'preferred') || lc.terms[0];
      descs[lang] = preferred.designation;
    }
  }
  return descs;
}

// Worker pool for glossarist-native per-concept emissions (ttl/jsonld/tbx).
// Set GCB_WORKERS=0 to force inline emission (same outputs, one thread).
//
// Jobs carry no model instance and no source text: a queued job is just
// (file, termid, hash), and the source is read back when the job is
// dispatched. With the worker pool the worker re-parses the source text
// anyway; queuing the parsed Concept and the text for every changed file
// is what made a cold 60k-concept register unbounded (#339).
type EmissionJob = { file: string; termid: string; sourceHash: string };
type EmissionPayload = { termid: string; sourceText: string };
type EmissionResult = { termid: string; ttl?: string; jsonld?: string; tbx?: string; error?: string };

async function inlineEmission(job: EmissionJob, sourceText: string, register: string, uriBase: string): Promise<EmissionResult> {
  try {
    const conceptInstance = parseConceptYaml(sourceText, job.termid);
    const outputs = await emitOutputSet([conceptInstance], {
      registerId: register,
      uriBase,
      formats: ['jsonld'],
    });
    return {
      termid: job.termid,
      ttl: conceptToTurtle(conceptInstance, { uriBase, registerId: register }),
      jsonld: outputs.jsonld,
      tbx: conceptsToTbx([conceptInstance], { registerId: register }) || null,
    };
  } catch (e) {
    return { termid: job.termid, error: String((e && e.message) || e) };
  }
}

function createEmissionPool(register: string, uriBase: string): {
  emit(job: EmissionPayload): Promise<EmissionResult>;
  close(): Promise<void>;
} | null {
  const configured = Number(process.env.GCB_WORKERS);
  if (Number.isFinite(configured) && configured <= 0) return null;
  const size = Number.isFinite(configured)
    ? configured
    : Math.max(1, Math.min(4, (os.availableParallelism ? os.availableParallelism() : os.cpus().length) - 1));
  const workerPath = path.join(__dirname, 'lib', 'workers', 'emit-concept-worker.mjs');

  let pool: WorkerThread[];
  try {
    pool = Array.from({ length: size }, () => new WorkerThread(workerPath, { workerData: { registerId: register, uriBase } }));
  } catch {
    return null;
  }

  const active = new Map<WorkerThread, { resolve: (r: EmissionResult) => void; reject: (e: Error) => void }>();
  const pending: { job: EmissionPayload; resolve: (r: EmissionResult) => void; reject: (e: Error) => void }[] = [];
  const idle = new Set<WorkerThread>();

  function dispatch() {
    while (pending.length > 0) {
      const worker = idle.values().next();
      if (worker.done) return;
      idle.delete(worker.value);
      const entry = pending.shift()!;
      active.set(worker.value, entry);
      worker.value.postMessage({ termid: entry.job.termid, sourceText: entry.job.sourceText });
    }
  }

  for (const worker of pool) {
    idle.add(worker);
    worker.on('message', (msg: EmissionResult) => {
      const entry = active.get(worker);
      active.delete(worker);
      idle.add(worker);
      entry?.resolve(msg);
      dispatch();
    });
    const fail = (err: Error) => {
      const entry = active.get(worker);
      active.delete(worker);
      idle.delete(worker);
      pool = pool.filter(w => w !== worker);
      entry?.reject(err);
      dispatch();
    };
    worker.on('error', fail);
    worker.on('exit', () => fail(new Error('emission worker exited')));
  }

  return {
    emit(job: EmissionPayload): Promise<EmissionResult> {
      return new Promise((resolve, reject) => {
        pending.push({ job, resolve, reject });
        dispatch();
      });
    },
    async close() {
      await Promise.allSettled(pool.map(w => w.terminate()));
    },
  };
}

async function processDataset(dir, register, opts) {
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.yaml')).sort((a, b) => naturalSort(a.replace('.yaml', ''), b.replace('.yaml', '')));

  console.log(`Processing ${register}: ${files.length} files`);

  const conceptsDir = path.join(DATA, register, 'concepts');
  fs.mkdirSync(conceptsDir, { recursive: true });

  // Incremental emission cache: per-source-file content hash → last
  // emitted termid. Unchanged sources skip per-concept file emission;
  // orphans (source removed, renamed termid, older cache version) are
  // swept below. Bump EMISSION_CACHE_VERSION whenever the per-concept
  // emission logic changes its output shape.
  const EMISSION_CACHE_VERSION = 3; // 3: content entries carry type (gl:hasDefinitionType) + sources (gl:source)
  const EMISSION_EXTENSIONS = ['json', 'ttl', 'jsonld', 'tbx', 'yaml'];
  const cacheDir = path.join(ROOT, '.gcb-cache');
  const cachePath = path.join(cacheDir, `${register}.json`);
  const emissionCache: { version: number; files: Record<string, { hash: string; termid: string }> } = {
    version: EMISSION_CACHE_VERSION,
    files: {},
  };
  try {
    const loaded = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (loaded?.version === EMISSION_CACHE_VERSION && loaded.files) emissionCache.files = loaded.files;
  } catch {}

  const concepts = [];
  const langTermCounts = {};
  const langDefCounts = {};
  const availableFormats = ['ttl', 'jsonld', 'yaml', 'tbx', 'csv'];
  const producedOutputs = new Set<string>();
  const emissionCacheFiles: Record<string, { hash: string; termid: string }> = {};

  // Pre-scan: build designation → concept ID lookup for same-dataset designation refs
  const designationLookup = new Map();
  for (const file of files) {
    try {
      const conceptYaml = loadConceptFile(path.join(dir, file));
      if (!conceptYaml?.termid) continue;
      const termid = String(conceptYaml.termid);
      for (const lang of Object.keys(conceptYaml)) {
        const lc = conceptYaml[lang] as Record<string, any>;
        if (!lc || typeof lc !== 'object' || !Array.isArray(lc.terms)) continue;
        for (const term of lc.terms as Record<string, any>[]) {
          const designation = term.designation;
          if (typeof designation === 'string' && designation && !designationLookup.has(designation.toLowerCase())) {
            designationLookup.set(designation.toLowerCase(), termid);
          }
        }
      }
    } catch {}
  }

  const dsRefMaps = { ...refMaps, register, designationLookup };

  const stats = {
    sourceMap: new Map(),
    relTypeCounts: {},
    partitiveRelations: {
      count: 0,
      byCompleteness: { complete: 0, partial: 0 },
      byPresence: { required: 0, optional: 0 },
      byCount: { exactly_one: 0, at_least_one: 0, multiple: 0 },
      delimitingMembers: 0,
      withCriterion: 0,
      withoutCriterion: 0,
      withPlurality: 0,
    },
  };

  const standards = new Map<string, StandardsIndex[string]>();

  const STATS_PROCESSORS = [
    function collectStandards(cy, termid) {
      // Harmonized metadata uses underscore-prefixed fields; object-valued
      // language entries include every localization, even if not configured.
      const concept = {
        sources: cy._sources || [],
        languages: Object.keys(cy).filter(lang =>
          !lang.startsWith('_') && cy[lang] && typeof cy[lang] === 'object' && !Array.isArray(cy[lang])),
        localization: (lang: string) => cy[lang],
      };
      const sources = [
        ...concept.sources,
        ...concept.languages.flatMap(lang => concept.localization(lang).sources || []),
      ];
      for (const key of collectStandardKeys(concept)) {
        if (!standards.has(key)) {
          const source = sources.find(source =>
            source.type === 'authoritative' && standardKey(source.origin?.ref) === key);
          standards.set(key, { label: standardLabel(source.origin.ref)!, conceptIds: [] });
        }
        standards.get(key)!.conceptIds.push(termid);
      }
    },
    function collectSources(cy, termid, s) {
      const refs = new Set();
      const allSources = [
        ...(cy._sources || []),
        ...opts.languages.flatMap(l => cy[l]?.sources || []),
      ];
      for (const src of allSources) {
        const ref = src.origin?.ref?.source || src.origin?.ref?.id || 'Unknown';
        refs.add(ref);
        if (!s.sourceMap.has(ref)) s.sourceMap.set(ref, { ref, types: new Set(), conceptIds: [] });
        if (src.type) s.sourceMap.get(ref).types.add(src.type);
      }
      for (const ref of refs) s.sourceMap.get(ref)?.conceptIds.push(termid);
    },
    function countRelationships(cy, _termid, s) {
      for (const r of cy._related || []) {
        const type = r.type || 'unknown';
        s.relTypeCounts[type] = (s.relTypeCounts[type] || 0) + 1;
      }
    },
    function countPartitiveRelations(cy, _termid, s) {
      for (const rel of cy._partitiveRelations || []) {
        s.partitiveRelations.count += 1;
        const completeness = rel.completeness || 'complete';
        s.partitiveRelations.byCompleteness[completeness] =
          (s.partitiveRelations.byCompleteness[completeness] || 0) + 1;
        const partitives = rel.partitives || [];
        for (const member of partitives) {
          const axes = splitMultiplicity(member.multiplicity ?? '');
          const presence = member.presence ?? axes.presence;
          const count = member.count ?? axes.count;
          s.partitiveRelations.byPresence[presence] =
            (s.partitiveRelations.byPresence[presence] || 0) + 1;
          s.partitiveRelations.byCount[count] =
            (s.partitiveRelations.byCount[count] || 0) + 1;
          if (member.is_delimiting === true || member.isDelimiting === true) {
            s.partitiveRelations.delimitingMembers += 1;
          }
        }
        if (rel.criterion) {
          s.partitiveRelations.withCriterion += 1;
        } else {
          s.partitiveRelations.withoutCriterion += 1;
        }
        if (rel.plurality) {
          s.partitiveRelations.withPlurality += 1;
        }
      }
    },
    function countLanguages(cy, _termid, _s) {
      for (const lang of opts.languages) {
        const lc = cy[lang];
        if (lc) {
          if (lc.terms?.length > 0) langTermCounts[lang] = (langTermCounts[lang] || 0) + 1;
          if (lc.definition && (Array.isArray(lc.definition) ? lc.definition.some(d => d.content) : lc.definition)) {
            langDefCounts[lang] = (langDefCounts[lang] || 0) + 1;
          }
        }
      }
    },
  ];

  const loopStart = Date.now();
  const emissionJobs: EmissionJob[] = [];

  // Curation queues (issue #260): per-concept data-quality signals,
  // collected in the same pass as the stats processors and emitted as
  // curation.json at the end of processDataset.
  const curationEntries: CurationEntry[] = [];
  const unparseableFiles: string[] = [];

  // Tree/facet navigation (issue #261): per-concept tree/facet signals,
  // emitted as navigation.json at the end of processDataset.
  const navigationEntries: NavigationEntry[] = [];

  // Aggregate distributions (issue #339): {register}.csv and
  // {register}.jsonld are streamed concept by concept instead of being
  // built from a retained Concept[] — the 60k-concept register used to
  // OOM at the default heap in the aggregate pass. The instance is
  // released as soon as the concept's rows and JSON-LD nodes are on disk.
  const aggregate = new StreamingAggregate({
    registerId: register,
    uriBase: refMaps.uriBase,
    languageOrder: opts.languageOrder || opts.languages,
    conceptUriPrefix: buildConceptUriPrefix(refMaps.siteOrigin, register),
    csvPath: path.join(DATA, register, `${register}.csv`),
    jsonldPath: path.join(DATA, register, `${register}.jsonld`),
    reloadConcept: (file: string) => {
      // Only consulted when a subject node draws quads from more than one
      // concept (e.g. partitive member quads attach to the member's IRI).
      try {
        return parseConceptYaml(fs.readFileSync(path.join(dir, file), 'utf8'), file);
      } catch {
        return null;
      }
    },
  });
  let aggregateFeedMs = 0;

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    if (i > 0 && i % 250 === 0) console.log(`  ${i}/${files.length} concepts`);
    try {
      const filePath = path.join(dir, file);
      const sourceText = fs.readFileSync(filePath, 'utf8');
      const sourceHash = createHash('sha256').update(sourceText).digest('hex');

      const conceptYaml = loadConceptFile(filePath);
      if (!conceptYaml || !conceptYaml.termid) {
        unparseableFiles.push(file);
        continue;
      }

      const termid = String(conceptYaml.termid);

      const cached = emissionCache.files[file];
      const unchanged = cached?.hash === sourceHash
        && EMISSION_EXTENSIONS.every(ext => fs.existsSync(path.join(conceptsDir, `${termid}.${ext}`)));

      // Canonical model instance — fed to the aggregate exports on every
      // run, independent of per-file emission caching, then released.
      let conceptInstance: Concept | null = null;
      let canonicalParseError: string | undefined;
      try {
        conceptInstance = parseConceptYaml(sourceText, termid);
      } catch (e) {
        canonicalParseError = e.message;
        console.warn(`  ${termid}: canonical parse failed (${e.message}); skipping glossarist exports`);
      }
      const canonicalOk = conceptInstance !== null;
      if (conceptInstance) {
        const feedStart = Date.now();
        aggregate.addConcept(conceptInstance, file);
        aggregateFeedMs += Date.now() - feedStart;
        conceptInstance = null;
      }

      if (!unchanged) {
        const jsonld = yamlToJsonLd(conceptYaml, register, dsRefMaps);
        writeJson(path.join(conceptsDir, `${termid}.json`), jsonld);
        fs.copyFileSync(filePath, path.join(conceptsDir, `${termid}.yaml`));
        if (canonicalOk) {
          emissionJobs.push({ file, termid, sourceHash });
        }
      } else {
        emissionCacheFiles[file] = { hash: sourceHash, termid };
      }

      producedOutputs.add(`${termid}.json`);
      producedOutputs.add(`${termid}.yaml`);
      if (canonicalOk) {
        producedOutputs.add(`${termid}.ttl`);
        producedOutputs.add(`${termid}.jsonld`);
        producedOutputs.add(`${termid}.tbx`);
      }

      const primaryDesignations = getPrimaryDesignation(conceptYaml);
      concepts.push({
        id: termid,
        designations: primaryDesignations,
        groups: getGroups(conceptYaml),
        status: (conceptYaml.eng as Record<string, any>)?.entry_status || 'valid',
      });

      // Curation signal (issue #260): languages without terms, source
      // coverage, and canonical-parse failures in one pass.
      const curationDesignations = primaryDesignations as Record<string, string>;
      curationEntries.push({
        id: termid,
        designation: stripHtml(
          String(curationDesignations.eng || Object.values(curationDesignations).find(Boolean) || ''),
        ),
        flags: collectCurationFlags(conceptYaml as Record<string, any>, opts.languages),
        ...(canonicalParseError ? { parseError: canonicalParseError } : {}),
      });

      // Navigation signal (issue #261): tree label, per-language facet
      // membership, hierarchy-relation candidates.
      navigationEntries.push(collectNavigationEntry(conceptYaml as Record<string, any>, {
        termid,
        designations: curationDesignations,
        groups: getGroups(conceptYaml),
        status: (conceptYaml.eng as Record<string, any>)?.entry_status || 'valid',
        registerId: register,
        refPrefixMap: refMaps.refPrefixMap,
      }));

      for (const processor of STATS_PROCESSORS) {
        processor(conceptYaml, termid, stats);
      }
    } catch (e) {
      console.warn(`  Skipping ${file}: ${e.message}`);
      unparseableFiles.push(file);
    }
  }

  // Glossarist-native per-concept exports (ttl/jsonld/tbx), parallelized
  // on worker threads; falls back to inline emission when workers are
  // unavailable (GCB_WORKERS=0 or restricted environments). Jobs are read
  // back from disk and dispatched in bounded batches: a cold 60k-concept
  // register queues every concept, and holding all pending payloads and
  // results at once is what made the loop unbounded (#339).
  if (emissionJobs.length > 0) {
    const jobsByTermid = new Map(emissionJobs.map(j => [j.termid, j]));
    const pool = createEmissionPool(register, refMaps.uriBase);
    const emissionStart = Date.now();
    const EMISSION_BATCH = 2000;
    try {
      for (let start = 0; start < emissionJobs.length; start += EMISSION_BATCH) {
        const batch = emissionJobs.slice(start, start + EMISSION_BATCH);
        const results = await Promise.all(batch.map(job => {
          const sourceText = fs.readFileSync(path.join(dir, job.file), 'utf8');
          if (!pool) return inlineEmission(job, sourceText, register, refMaps.uriBase);
          return pool.emit({ termid: job.termid, sourceText })
            .catch(() => inlineEmission(job, sourceText, register, refMaps.uriBase));
        }));
        for (const result of results) {
          if (result.error) {
            console.warn(`  ${result.termid}: canonical parse failed (${result.error}); skipping glossarist exports`);
            const job = jobsByTermid.get(result.termid);
            if (job) delete emissionCacheFiles[job.file];
            for (const ext of ['ttl', 'jsonld', 'tbx']) producedOutputs.delete(`${result.termid}.${ext}`);
            continue;
          }
          fs.writeFileSync(path.join(conceptsDir, `${result.termid}.ttl`), result.ttl);
          fs.writeFileSync(path.join(conceptsDir, `${result.termid}.jsonld`), result.jsonld);
          if (result.tbx) fs.writeFileSync(path.join(conceptsDir, `${result.termid}.tbx`), result.tbx);
          const job = jobsByTermid.get(result.termid);
          if (job) emissionCacheFiles[job.file] = { hash: job.sourceHash, termid: job.termid };
        }
      }
      console.log(`  Interchange exports: ${((Date.now() - emissionStart) / 1000).toFixed(1)}s (${emissionJobs.length} concepts, ${pool ? 'parallel' : 'inline'})`);
    } finally {
      if (pool) await pool.close();
    }
  }

  // Sweep per-concept outputs this run no longer produces (removed or
  // renamed sources) — replaces the wholesale pre-loop clean, which the
  // incremental cache needs gone.
  for (const entry of fs.readdirSync(conceptsDir)) {
    if (!producedOutputs.has(entry)) fs.unlinkSync(path.join(conceptsDir, entry));
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify({ version: EMISSION_CACHE_VERSION, files: emissionCacheFiles }));

  console.log(`  Per-concept emissions: ${((Date.now() - loopStart) / 1000).toFixed(1)}s`);

  // Aggregate distributions: single-file exports of the whole register.
  // The CSV uri column is a link a human opens — it carries the SPA route
  // shape on the deployment's configured host (siteOrigin), not the
  // RDF-canonical IRI. Both documents were streamed concept by concept in
  // the loop above (see StreamingAggregate); finish() merges the spooled
  // JSON-LD nodes and swaps both files into place.
  const aggregateStart = Date.now();
  const aggregateResult = aggregate.finish();
  console.log(
    `  Aggregate csv+jsonld: ${((Date.now() - aggregateStart) / 1000).toFixed(1)}s `
    + `(streamed: ${aggregateResult.nodes} nodes from ${aggregateResult.concepts} concepts, `
    + `${aggregateResult.sharedNodes} shared, `
    + `csv ${(aggregateResult.csvBytes / 1048576).toFixed(1)}MB, `
    + `jsonld ${(aggregateResult.jsonldBytes / 1048576).toFixed(1)}MB; `
    + `feed ${(aggregateFeedMs / 1000).toFixed(1)}s in the per-concept loop)`,
  );

  const CHUNK_SIZE = 500;
  const chunks = [];
  for (let i = 0; i < concepts.length; i += CHUNK_SIZE) {
    const chunk = concepts.slice(i, i + CHUNK_SIZE);
    const chunkIndex = Math.floor(i / CHUNK_SIZE);
    const chunkFile = `index-${String(chunkIndex).padStart(4, '0')}.json`;
    const chunkData = {
      registerId: register,
      chunkIndex,
      concepts: chunk,
    };
    const chunkContent = JSON.stringify(chunkData);
    const chunkPath = path.join(DATA, register, 'chunks', chunkFile);
    fs.mkdirSync(path.dirname(chunkPath), { recursive: true });
    fs.writeFileSync(chunkPath, chunkContent);
    const hash = createHash('sha256').update(chunkContent).digest('hex').slice(0, 12);
    chunks.push({ file: chunkFile, count: chunk.length, hash });
  }

  const summary = concepts.map(c => ({
    id: c.id,
    designations: c.designations,
    eng: c.designations.eng || Object.values(c.designations)[0] || '',
    status: c.status,
    groups: c.groups || [],
  }));

  // Strip HTML from index summary for text display
  const plainSummary = summary.map(c => {
    const designations = {};
    for (const [lang, term] of Object.entries(c.designations) as [string, unknown][]) {
      if (term) designations[lang] = stripHtml(String(term));
    }
    return {
      ...c,
      designations,
      eng: stripHtml(String(c.eng)),
    };
  });

  const graphNodeEntries = concepts.map(c => {
    const cleanDesignations = {};
    for (const [l, t] of Object.entries(c.designations) as [string, unknown][]) {
      if (t) cleanDesignations[l] = stripHtml(String(t));
    }
    return [c.id, cleanDesignations, c.status];
  });
  fs.mkdirSync(path.join(DATA, register), { recursive: true });
  fs.writeFileSync(
    path.join(DATA, register, 'graph-nodes.json'),
    JSON.stringify({
      uriPrefix: buildConceptUriPrefix(refMaps.uriBase, register),
      registerId: register,
      nodes: graphNodeEntries,
    }),
  );

  writeJson(path.join(DATA, register, 'index.json'), {
    registerId: register,
    schemaVersion: '1.0.0',
    conceptCount: concepts.length,
    chunkSize: CHUNK_SIZE,
    chunks,
    concepts: plainSummary,
  });

  writeJson(path.join(DATA, register, 'index-meta.json'), {
    registerId: register,
    schemaVersion: '1.0.0',
    conceptCount: concepts.length,
    chunkSize: CHUNK_SIZE,
    chunks,
  });

  const langStats = {};
  for (const lang of opts.languages) {
    langStats[lang] = {
      terms: langTermCounts[lang] || 0,
      definitions: langDefCounts[lang] || 0,
    };
  }

  // Aggregate bulk exports offered on the dataset page: single-file
  // distributions generated by this build plus any files shipped in the
  // dataset's compiled/ directory. site-config `bulk_exports` restricts
  // which formats are offered; absent/empty config offers all available.
  const BULK_FORMAT_BY_EXT = {
    '.ttl': 'turtle',
    '.jsonld': 'jsonld',
    '.xml': 'tbx',
    '.jsonl': 'jsonl',
    '.yaml': 'yaml',
    '.csv': 'csv',
  };
  const bulkFormats = [];
  const addBulkFormat = file => {
    const dest = path.join(DATA, register, file);
    if (!fs.existsSync(dest) || bulkFormats.some(f => f.file === file)) return;
    const formatName = BULK_FORMAT_BY_EXT[path.extname(file)] || path.extname(file).slice(1);
    bulkFormats.push({ file, format: formatName, size: fs.statSync(dest).size });
  };
  for (const file of [`${register}.csv`, `${register}.jsonld`]) addBulkFormat(file);

  const sourceRoot = path.dirname(dir);
  const compiledDir = path.join(sourceRoot, 'compiled');
  if (fs.existsSync(compiledDir)) {
    let copied = 0;
    for (const file of fs.readdirSync(compiledDir)) {
      fs.copyFileSync(path.join(compiledDir, file), path.join(DATA, register, file));
      addBulkFormat(file);
      copied += 1;
    }
    if (copied) console.log(`  Copied ${copied} bulk format files from compiled/`);
  }

  const sourceStats = Array.from(stats.sourceMap.values())
    .map(s => ({
      ref: s.ref,
      types: Array.from(s.types),
      conceptCount: s.conceptIds.length,
      conceptIds: s.conceptIds,
    }))
    .sort((a, b) => b.conceptCount - a.conceptCount);
  const totalRelationships = Object.values(stats.relTypeCounts).reduce((a: number, b: number) => a + b, 0);

  writeJson(path.join(DATA, register, 'standards.json'), Object.fromEntries(standards));

  writeJson(path.join(DATA, register, 'stats.json'), {
    sourceCount: sourceStats.length,
    sources: sourceStats,
    relationshipCount: totalRelationships,
    relationshipTypes: stats.relTypeCounts,
    partitiveRelations: stats.partitiveRelations,
  });

  // Curation queues (issue #260): static worklists per register —
  // canonical-parse failures, missing translations per configured
  // language, entries without sources. Each item deep-links to its
  // concept page from the /dataset/{id}/curation view.
  const curationReport = buildCurationReport(
    register,
    concepts.length,
    opts.languages,
    curationEntries,
    unparseableFiles,
  );
  writeJson(path.join(DATA, register, 'curation.json'), curationReport);
  console.log(
    `  Curation queues: ${curationReport.validation.count} invalid, `
    + `${curationReport.missingTranslations.count} missing translations, `
    + `${curationReport.noSources.count} without sources`,
  );

  // Tree/facet navigation (issue #261): static structure per register —
  // hierarchy-first concept tree (broader/narrower, then section/clause
  // fallbacks) plus language/status/source-standard facet indices. The
  // /dataset/{id}/browse view renders it; tree kind is logged so a
  // clause/section fallback is visible in the build output.
  const navigationIndex = buildNavigationIndex(register, navigationEntries, {
    sections: opts.sections ?? [],
    standards,
  });
  writeJson(path.join(DATA, register, 'navigation.json'), navigationIndex);
  console.log(
    `  Navigation tree: ${navigationIndex.tree.kind}`
    + `${navigationIndex.tree.relationCount != null ? ` (${navigationIndex.tree.relationCount} relations)` : ''}`
    + `, ${navigationIndex.tree.roots.length} roots, `
    + `${Object.keys(navigationIndex.facets.languages).length} languages, `
    + `${Object.keys(navigationIndex.facets.status).length} statuses, `
    + `${Object.keys(navigationIndex.facets.standards).length} standards`,
  );

  const manifest: Record<string, any> = {
    id: register,
    datasetUri: opts.datasetUri,
    uriAliases: opts.uriAliases,
    title: opts.title,
    description: opts.description,
    owner: opts.owner,
    baseUrl: `/data/${register}`,
    languages: opts.languages,
    conceptCount: concepts.length,
    sourceCount: sourceStats.length,
    relationshipCount: totalRelationships,
    conceptUrlTemplate: '{baseUrl}/concepts/{conceptId}.json',
    indexUrl: '{baseUrl}/index.json',
    verificationUrl: '{baseUrl}/verification.json',
    feedUrl: '{baseUrl}/feed.xml',
    contextUrl: 'https://glossarist.org/ns/context.jsonld',
    uriBase: refMaps.uriBase,
    status: 'valid',
    schemaVersion: '1.0.0',
    tags: opts.tags,
    lastUpdated: new Date().toISOString().split('T')[0],
    sourceRepo: opts.sourceRepo,
    chunkSize: CHUNK_SIZE,
    color: opts.color,
    year: opts.year ?? undefined,
    languageStats: langStats,
    availableFormats,
    hasBibliography: opts.hasBibliography,
    hasImages: opts.hasImages,
  };
  if (opts.languageOrder) manifest.languageOrder = opts.languageOrder;
  if (opts.ref) manifest.ref = opts.ref;
  if (opts.refAliases) manifest.refAliases = opts.refAliases;
  if (opts.status) manifest.editionStatus = opts.status;
  if (opts.ordering) manifest.ordering = opts.ordering;
  if (opts.sections && opts.sections.length > 0) manifest.sections = opts.sections;

  // Dataset-level RDF (WS J2/J5): dcat:Dataset + skos:ConceptScheme + skos:Collection per section.
  // Runs before the manifest write so the ttl distribution is on disk when
  // bulkFormats is assembled.
  const rdfStart = Date.now();
  await writeDatasetRdf(register, manifest, concepts, refMaps, opts);
  console.log(`  Dataset RDF: ${((Date.now() - rdfStart) / 1000).toFixed(1)}s`);
  addBulkFormat(`${register}.ttl`);
  manifest.bulkFormats = opts.bulkExports?.length
    ? bulkFormats.filter(f => opts.bulkExports.includes(f.format))
    : bulkFormats;
  writeJson(path.join(DATA, register, 'manifest.json'), manifest);

  // Verification receipt (issue #338): the build's own statement about
  // this register — counts, provenance, the PROV run id, and the sha256
  // of the published index + manifest for reproducibility. Emitted after
  // the manifest write so the manifest hash covers the file a reader
  // actually gets. Own timed phase line: a silent window here is a bug.
  const receiptStart = Date.now();
  const receipt = buildVerificationReceipt({
    registerId: register,
    generatedAt: new Date().toISOString(),
    status: manifest.status,
    runId: RUN_ID,
    conceptCount: concepts.length,
    languageStats: langStats,
    relationshipCount: Number(totalRelationships),
    sourceRepository: opts.sourceRepo ?? null,
    sourceRevision: null,
    sourceRevisionReason: REVISION_NOT_RECORDED_REASON,
    shacl: {
      status: 'not_recorded',
      shapeCount: SHACL_SHAPE_COUNT,
      shapesPath: SHACL_SHAPE_COUNT === null ? undefined : SHACL_SHAPES_RELATIVE_PATH,
      reason: SHACL_NOT_RECORDED_REASON,
    },
    indexSha256: sha256File(path.join(DATA, register, 'index.json')),
    manifestSha256: sha256File(path.join(DATA, register, 'manifest.json')),
  });
  writeJson(path.join(DATA, register, 'verification.json'), receipt);
  console.log(
    `  Verification receipt: ${((Date.now() - receiptStart) / 1000).toFixed(1)}s `
    + `(run ${receipt.runId}, ${receipt.conformance.shacl.shapeCount ?? '?'} SHACL shapes, verdict ${receipt.conformance.shacl.status})`,
  );

  // Copy bibliography.yaml → bibliography.json
  // ALWAYS emit bibliography.json — empty stub `{ bibliography: [] }` when no
  // source exists — so the concept detail page's unconditional fetch doesn't
  // 404 (issue #174). The build never emits a request it can't satisfy.
  const bibPath = path.join(sourceRoot, 'bibliography.yaml');
  if (fs.existsSync(bibPath)) {
    const rawBib = readYaml(bibPath);
    const bibData = normalizeBibliography(rawBib);
    writeJson(path.join(DATA, register, 'bibliography.json'), bibData);
    const bibCount = bibData.bibliography.length;
    console.log(`  Copied bibliography (${bibCount} entries)`);
  } else {
    writeJson(path.join(DATA, register, 'bibliography.json'), { bibliography: [] });
    console.log(`  Emitted empty bibliography.json (no source bibliography.yaml)`);
  }

  // Copy images/ with magic-byte validation + manifest emission.
  const imagesSrcDir = path.join(sourceRoot, 'images');
  if (fs.existsSync(imagesSrcDir) && fs.statSync(imagesSrcDir).isDirectory()) {
    const imagesDestDir = path.join(DATA, register, 'images');
    const result = await copyImageAssets(imagesSrcDir, imagesDestDir);
    console.log(`  Copied ${result.count} images (skipped ${result.skipped.length})`);
    for (const w of result.skipped) {
      console.warn(`    Warning: skipped image ${w}`);
    }
  }

  // Consume non-verbal entities (figures/tables/formulas) — JSON-LD preferred,
  // YAML fallback. Writes per-entity JSON + indexes.
  const nvResult = await consumeDatasetEntities(sourceRoot, path.join(DATA, register));
  const nvTotal = nvResult.figures + nvResult.tables + nvResult.formulas;
  if (nvTotal > 0) {
    console.log(`  Consumed ${nvResult.figures} figures, ${nvResult.tables} tables, ${nvResult.formulas} formulas`);
    for (const w of nvResult.warnings) {
      console.warn(`    Warning: ${w}`);
    }
  }

  console.log(`  Generated ${concepts.length} concepts, manifest, ${chunks.length} index chunks`);
  return concepts.length;
}

// --- Main ---

// Startup banner carries the RUNNING package's version: consumers install
// from git and a stale `concept-browser` on PATH (e.g. an older global
// install) silently produces output from an older generator. The version
// in the log is what actually executed.
const PKG_VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version ?? 'unknown';
  } catch {
    return 'unknown';
  }
})();

console.log(`Generating Glossarist vocabulary browser data (concept-browser v${PKG_VERSION})...\n`);

const { config } = loadSiteConfig();
const counts = {};
const registry = [];
const registerCache = {};

// Pre-load all register.yaml files (needed before buildRefMaps for URI pattern indexing)
for (const ds of config.datasets) {
  const dsDir = datasetDir(ds);
  const registerYamlPath = path.join(dsDir, 'register.yaml');
  if (fs.existsSync(registerYamlPath)) {
    try {
      const raw = yaml.load(fs.readFileSync(registerYamlPath, 'utf8'));
      registerCache[ds.id] = Register.fromJSON(raw);
    } catch (e) {
      console.warn(`  Warning: failed to parse register.yaml for ${ds.id}: ${e.message}`);
    }
  }
}

const refMaps = buildRefMaps(config, registerCache);

// site-config `bulk_exports`: which aggregate formats the dataset pages
// offer for download. 'ttl' is accepted as an alias of the canonical
// format id 'turtle'. Absent/empty → offer all available formats.
const bulkExports = (config.bulkExports || []).map(f => (f === 'ttl' ? 'turtle' : f));

for (let i = 0; i < config.datasets.length; i++) {
  const ds = config.datasets[i];

  const dir = path.join(datasetDir(ds), 'concepts');
  if (!fs.existsSync(dir)) {
    console.warn(`Skipping ${ds.id}: source directory not found (${dir})`);
    console.warn(`  Run: npm run fetch-datasets`);
    continue;
  }

  // Use cached register
  const reg = registerCache[ds.id] || null;

  // Content fields: register-wins, site-config fallback. Layout-only
  // fields (uri, color, gcrPackage) stay on site-config.
  const dsLanguages = firstNonEmpty(reg?.languages, ds.languages, ['eng']);

  // Resolve description: register-wins (localized object), site-config fallback
  const defaultLang = dsLanguages[0] || 'eng';
  const regDesc = reg?.description;
  const dsDesc = ds.description;
  const resolvedDescription = (typeof regDesc === 'object' && Object.keys(regDesc).length > 0)
    ? regDesc[defaultLang] || Object.values(regDesc)[0] || ''
    : dsDesc || '';

  // Title: register.displayName wins (TODO.refactor/40 — Register.name
  // is first-class in glossarist-js since v0.4.13). Site-config title
  // is fallback, then ref (citation proxy), then id.
  const resolvedTitle = reg?.displayName(defaultLang)
    ?? ds.title
    ?? reg?.ref
    ?? ds.id;

  counts[ds.id] = await processDataset(dir, ds.id, {
    title: resolvedTitle,
    description: resolvedDescription,
    owner: firstNonEmpty(reg?.owner, ds.owner),
    languages: dsLanguages,
    sourceRepo: firstNonEmpty(reg?.sourceRepo, ds.sourceRepo),
    languageOrder: firstNonEmpty(reg?.languageOrder, ds.languageOrder),
    ref: firstNonEmpty(reg?.ref, ds.ref),
    refAliases: firstNonEmpty(reg?.refAliases, ds.refAliases),
    year: reg?.year ?? null,
    tags: firstNonEmpty(reg?.tags, ds.tags),
    color: ds.color || DS_PALETTE[i % DS_PALETTE.length],
    datasetUri: firstNonEmpty(reg?.urn, ds.uri),
    uriAliases: firstNonEmpty(reg?.urnAliases, ds.uriAliases),
    status: firstNonEmpty(reg?.status, ds.editionStatus),
    ordering: reg?.ordering || null,
    sections: reg?.sections ? reg.sections.map(s => s.toJSON()) : [],
    hasBibliography: fs.existsSync(path.join(datasetDir(ds), 'bibliography.yaml')),
    hasImages: fs.existsSync(path.join(datasetDir(ds), 'images')),
    bulkExports,
  });
  const resolvedOwner = firstNonEmpty(reg?.owner, ds.owner) ?? '';
  const resolvedTags = firstNonEmpty(reg?.tags, ds.tags) ?? [];
  const resolvedDatasetUri = firstNonEmpty(reg?.urn, ds.uri);
  const resolvedUriAliases = firstNonEmpty(reg?.urnAliases, ds.uriAliases);
  const resolvedRef = firstNonEmpty(reg?.ref, ds.ref);
  const resolvedRefAliases = firstNonEmpty(reg?.refAliases, ds.refAliases);
  registry.push({
    id: ds.id,
    manifestUrl: `/data/${ds.id}/manifest.json`,
    summary: {
      title: resolvedTitle,
      description: resolvedDescription,
      conceptCount: counts[ds.id] || 0,
      languages: dsLanguages,
      owner: resolvedOwner,
      tags: resolvedTags,
      color: ds.color || DS_PALETTE[i % DS_PALETTE.length],
      year: reg?.year ?? undefined,
    },
    datasetUri: resolvedDatasetUri,
    uriBase: config.uriBase || undefined,
    uriAliases: resolvedUriAliases,
    ref: resolvedRef,
    refAliases: resolvedRefAliases,
  });
}
writeJson(path.join(PUBLIC, 'datasets.json'), registry);

// Clean stale dataset directories not referenced in config
const configuredIds = new Set(config.datasets.map(d => d.id));
if (fs.existsSync(DATA)) {
  for (const entry of fs.readdirSync(DATA)) {
      const stalePath = path.join(DATA, entry);
    if (!configuredIds.has(entry) && fs.statSync(stalePath).isDirectory()) {
      fs.rmSync(stalePath, { recursive: true, force: true });
      console.log(`  Removed stale data directory: ${entry}`);
    }
  }
}

// Generate routing.json from site config
writeJson(path.join(PUBLIC, 'routing.json'), config.routing || []);
console.log('Generated routing.json');

// Copy/download logos
async function processLogo(logoConfig, filename) {
  if (!logoConfig) return;
  const destDir = path.join(PUBLIC, 'logos');
  fs.mkdirSync(destDir, { recursive: true });
  const destPath = path.join(destDir, filename);

  // Local file in deployment repo
  if (logoConfig.localPath) {
    const src = path.resolve(process.cwd(), logoConfig.localPath);
    if (fs.existsSync(src)) {
      fs.copyFileSync(src, destPath);
      console.log(`  Copied logo: ${src} → ${destPath}`);
      return;
    }
    console.warn(`  Logo not found at: ${src}`);
  }

  // Remote URL
  if (logoConfig.remoteUrl) {
    try {
      console.log(`  Downloading logo: ${logoConfig.remoteUrl}`);
      const resp = await fetch(logoConfig.remoteUrl);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const buf = Buffer.from(await resp.arrayBuffer());
      fs.writeFileSync(destPath, buf);
      console.log(`  Saved logo: ${destPath}`);
    } catch (e) {
      console.warn(`  Logo download failed: ${e.message}`);
    }
  }
}

await processLogo(config.branding?.logo, `${config.id}-logo.svg`);
await processLogo(config.branding?.footerLogo, `${config.id}-footer-logo.svg`);

// Process light/dark logo variants
if (config.branding?.logo?.localLight) {
  await processLogo({ localPath: config.branding.logo.localLight }, `${config.id}-logo-light.svg`);
}
if (config.branding?.logo?.localDark) {
  await processLogo({ localPath: config.branding.logo.localDark }, `${config.id}-logo-dark.svg`);
}

// === Page processors ===

function processNewsPage(config, page) {
  if (!config.features?.news) return;

  const newsDir = page.source
    ? path.resolve(process.cwd(), page.source)
    : config.newsDir
      ? path.resolve(process.cwd(), config.newsDir)
      : null;

  if (!newsDir || !fs.existsSync(newsDir)) {
    if (newsDir) console.warn(`News directory not found: ${newsDir}`);
    return;
  }

  const index = [];
  const newsOutDir = path.join(PUBLIC, 'news');
  fs.mkdirSync(newsOutDir, { recursive: true });
  const postFiles = fs.readdirSync(newsDir).filter(f => f.endsWith('.adoc') || f.endsWith('.md')).sort().reverse();

  for (const file of postFiles) {
    const content = fs.readFileSync(path.join(newsDir, file), 'utf8');
    const frontmatter: Record<string, string> = {};
    const bodyLines = [];

    let inFm = false;
    const lines = content.split('\n');
    if (lines[0] === '---') {
      inFm = true;
      for (let i = 1; i < lines.length; i++) {
        if (lines[i] === '---') { inFm = false; continue; }
        if (inFm) {
          const m = lines[i].match(/^(\w[\w\s]*):\s*(.*)/);
          if (m) frontmatter[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, '');
        } else {
          bodyLines.push(lines[i]);
        }
      }
    } else {
      bodyLines.push(...lines);
    }

    const slug = file.replace(/^\d{4}-\d{2}-\d{2}-/, '').replace(/\.(adoc|md)$/, '');
    const body = bodyLines.join('\n').trim();

    const ext = path.extname(file);
    const destFile = path.join(newsOutDir, `${slug}${ext}`);
    fs.copyFileSync(path.join(newsDir, file), destFile);

    index.push({
      slug,
      title: frontmatter.title || slug,
      date: frontmatter.date || '',
      categories: frontmatter.categories ? frontmatter.categories.split(',').map(s => s.trim()) : [],
      file: `/news/${slug}${ext}`,
      excerpt: body.split('\n').find(l => l.trim())?.slice(0, 200) || '',
    });
  }

  writeJson(path.join(PUBLIC, 'news.json'), index);
  console.log(`Generated news index: ${index.length} posts, ${postFiles.length} files copied to public/news/`);
}

// --- Markdown-lite renderer (isomorphic, same logic as src/utils/markdown-lite.ts) ---

// Convert AsciiDoc table syntax to HTML table.
// Matches: |=== ... |=== (with optional leading newline)
// Row format: | cell1 | cell2 | cell3 |
function convertAsciiDocTables(text: string): string {
  return text.replace(/\n?\|===\n([\s\S]*?)\n\|===/g, (_: string, body: string) => {
    const rows = body.split('\n').filter(line => line.trim() !== '');
    if (!rows.length) return '';
    const parsedRows = rows.map(row => {
      const cellText = row.replace(/^\s*\|/, '').trim();
      return cellText.split(/\s*\|\s*/).map(c => c.trim()).filter(c => c !== '');
    }).filter(r => r.length > 0);
    if (!parsedRows.length) return '';
    const maxCols = Math.max(...parsedRows.map(r => r.length));
    const normalized = parsedRows.map(r => {
      while (r.length < maxCols) r.push('');
      return r;
    });
    const thead = '<thead><tr>' + normalized[0].map(c => `<th>${c}</th>`).join('') + '</tr></thead>';
    const tbody = '<tbody>' + normalized.slice(1).map(r =>
      '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>'
    ).join('') + '</tbody>';
    return `<table class="asciidoc-table">${thead}${tbody}</table>`;
  });
}

function renderMarkdown(input: string): string {
  // First convert AsciiDoc tables to HTML
  let text = convertAsciiDocTables(input);

  // Allow specific HTML tags to pass through (math spans, etc.)
  // These are author-controlled content embedded in the dataset, not user input.
  const HTML_PASS_THROUGH = /<span\s+class="math-pending"[^>]*>[^<]*<\/span>/g;
  const htmlPlaceholders: string[] = [];
  text = text.replace(HTML_PASS_THROUGH, (match) => {
    const idx = htmlPlaceholders.length;
    htmlPlaceholders.push(match);
    return ` HTML${idx} `;
  });

  const INLINE_PATTERNS: [RegExp, (m: string[]) => string][] = [
    [/\*\*(.+?)\*\*/g, m => `<strong>${m[1]}</strong>`],
    [/(?<!\*)\*([^*]+?)\*(?!\*)/g, m => `<em>${m[1]}</em>`],
    [/`([^`]+?)`/g, m => `<code>${m[1]}</code>`],
    [/\[([^\]]+)\]\(([^)]+)\)/g, m => `<a href="${m[2]}" target="_blank">${m[1]}</a>`],
  ];
  function renderInline(text: string): string {
    for (const [re, fn] of INLINE_PATTERNS) {
      text = text.replace(re, (...args: string[]) => fn(args));
    }
    return text;
  }
  function escapeHtml(s: string): string {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  const blocks = [];
  const lines = input.split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trimStart().startsWith('```')) {
      const lang = line.trim().slice(3);
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) { codeLines.push(lines[i]); i++; }
      i++;
      blocks.push(`<pre><code${lang ? ` class="language-${lang}"` : ''}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }
    const hm = line.match(/^(#{1,4})\s+(.+)/);
    if (hm) { blocks.push(`<h${hm[1].length + 1}>${renderInline(hm[2])}</h${hm[1].length + 1}>`); i++; continue; }
    if (/^---+\s*$/.test(line)) { blocks.push('<hr>'); i++; continue; }
    if (/^\s*[-*]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) { items.push(`<li>${renderInline(lines[i].replace(/^\s*[-*]\s+/, ''))}</li>`); i++; }
      blocks.push(`<ul>${items.join('')}</ul>`); continue;
    }
    if (/^\s*\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) { items.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''))}</li>`); i++; }
      blocks.push(`<ol>${items.join('')}</ol>`); continue;
    }
    if (/^>\s?/.test(line)) {
      const ql = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { ql.push(lines[i].replace(/^>\s?/, '')); i++; }
      blocks.push(`<blockquote>${renderInline(ql.join(' '))}</blockquote>`); continue;
    }
    if (/^\|(.+)\|$/.test(line) && i + 1 < lines.length && /^\|[-:| ]+\|$/.test(lines[i + 1])) {
      const headerCells = line.split('|').map(c => c.trim()).filter(Boolean);
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|(.+)\|$/.test(lines[i])) {
        rows.push(lines[i].split('|').map(c => c.trim()).filter(Boolean));
        i++;
      }
      const thCells = headerCells.map(c => `<th>${renderInline(c)}</th>`).join('');
      const trRows = rows.map(r => `<tr>${r.map(c => `<td>${renderInline(c)}</td>`).join('')}</tr>`).join('');
      blocks.push(`<table><thead><tr>${thCells}</tr></thead><tbody>${trRows}</tbody></table>`);
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const pl = [];
    while (i < lines.length && lines[i].trim() && !/^#{1,4}\s/.test(lines[i]) && !/^\s*[-*]\s+/.test(lines[i]) && !/^\s*\d+\.\s+/.test(lines[i]) && !/^>\s?/.test(lines[i]) && !lines[i].trimStart().startsWith('```')) { pl.push(lines[i]); i++; }
    if (pl.length) blocks.push(`<p>${renderInline(pl.join(' '))}</p>`);
  }
  // Restore HTML pass-through placeholders
  const result = blocks.join('\n').replace(/ HTML(\d+) /g, (_, idx) => htmlPlaceholders[parseInt(idx)]);
  return result;
}

function processContentPage(config: Record<string, any>, page: Record<string, any>) {
  if (!page.source) {
    console.warn(`  Skipping content page '${page.route}': no source file`);
    return;
  }
  const srcPath = path.resolve(ROOT, page.source);
  if (!fs.existsSync(srcPath)) {
    console.warn(`  Skipping content page '${page.route}': source not found (${srcPath})`);
    return;
  }
  const raw = fs.readFileSync(srcPath, 'utf8');
  const ext = path.extname(srcPath).toLowerCase();
  let html;
  if (ext === '.html' || ext === '.htm') {
    html = raw;
  } else {
    const stripped = stripFrontmatter(raw);
    html = renderMarkdown(stripped);
  }

  const pagesDir = path.join(PUBLIC, 'pages');
  fs.mkdirSync(pagesDir, { recursive: true });
  writeJson(path.join(pagesDir, `${page.route}.json`), { title: page.title, html });
  console.log(`  Generated content page: ${page.route} (${ext})`);

  // Generate localized versions
  if (page.translations) {
    for (const [lang, tr] of Object.entries(page.translations) as [string, Record<string, any>][]) {
      const { source, title: trTitle } = tr;
      if (!source) continue;
      const trSrcPath = path.resolve(ROOT, source);
      if (!fs.existsSync(trSrcPath)) {
        console.warn(`  Skipping '${page.route}' translation '${lang}': source not found (${trSrcPath})`);
        continue;
      }
      const trRaw = fs.readFileSync(trSrcPath, 'utf8');
      const trExt = path.extname(trSrcPath).toLowerCase();
      let trHtml;
      if (trExt === '.html' || trExt === '.htm') {
        trHtml = trRaw;
      } else {
        trHtml = renderMarkdown(stripFrontmatter(trRaw));
      }
      writeJson(path.join(pagesDir, `${page.route}.${lang}.json`), { title: trTitle || page.title, html: trHtml });
      console.log(`  Generated localized page: ${page.route}.${lang} (${trExt})`);
    }
  }
}

function stripFrontmatter(text) {
  const lines = text.split('\n');
  if (lines[0] !== '---') return text;
  let end = -1;
  for (let i = 1; i < lines.length; i++) { if (lines[i] === '---') { end = i; break; } }
  if (end < 0) return text;
  return lines.slice(end + 1).join('\n').trim();
}

const pageProcessors = {
  news: processNewsPage,
  page: processContentPage,
  about: processContentPage,
};

function synthesizePages(config) {
  const pages = [];
  if (config.features?.news && config.newsDir) {
    pages.push({ type: 'news', route: 'news', title: 'News', icon: 'newspaper' });
  }
  return pages;
}

function processPages(config) {
  const pages = config.pages || synthesizePages(config);
  for (const page of pages) {
    const processor = pageProcessors[page.type];
    if (processor) processor(config, page);
  }
  return pages;
}

const processedPages = processPages(config);

// Auto-generate dataset about pages from {localPath}/about-{lang}.md
const _pagesDir = path.join(PUBLIC, 'pages');
for (const ds of config.datasets || []) {
  if (!ds.localPath) continue;
  const dsDir = path.resolve(ROOT, ds.localPath);
  const defaultLang = (ds.languages || ['eng'])[0];
  const route = `${ds.id}-about`;
  const dsTranslations = ds.translations || {};

  // Default-language about page: try about-{defaultLang}.md, fall back to about.md
  const defaultSrc = [
    path.join(dsDir, `about-${defaultLang}.md`),
    path.join(dsDir, 'about.md'),
  ].find(p => fs.existsSync(p));

  if (defaultSrc) {
    const raw = fs.readFileSync(defaultSrc, 'utf8');
    const html = renderMarkdown(stripFrontmatter(raw));
    writeJson(path.join(_pagesDir, `${route}.json`), { title: 'About', html });
    console.log(`  Auto-generated dataset about page: ${route} (from ${path.basename(defaultSrc)})`);
  }

  // Translated about pages for all non-default UI languages
  const uiLangs = (config.uiLanguages || []).map(l => l.code).filter(l => l !== defaultLang);
  for (const lang of uiLangs) {
    const trAboutSrc = path.join(dsDir, `about-${lang}.md`);
    if (!fs.existsSync(trAboutSrc)) continue;
    const trRaw = fs.readFileSync(trAboutSrc, 'utf8');
    const trHtml = renderMarkdown(stripFrontmatter(trRaw));
    const trTitle = dsTranslations[lang]?.title ? `About ${dsTranslations[lang].title}` : 'About';
    writeJson(path.join(_pagesDir, `${route}.${lang}.json`), { title: trTitle, html: trHtml });
    console.log(`  Auto-generated dataset about page: ${route}.${lang}`);
  }
}

// Generate site-config.json from site config
const siteBranding = { ...config.branding };
// Rewrite logo paths to destination filenames and strip build-time fields
const basePathPrefix = (process.env.BASE_PATH ?? config.basePath ?? '').replace(/\/+$/, '');
for (const key of ['logo', 'footerLogo']) {
  const suffix = key === 'logo' ? 'logo.svg' : 'footer-logo.svg';
  if (siteBranding[key]) {
    const updated = { ...siteBranding[key], path: `${basePathPrefix}/logos/${config.id}-${suffix}` };
    if (siteBranding[key].localLight) updated.light = `${basePathPrefix}/logos/${config.id}-${suffix.replace('.svg', '-light.svg')}`;
    if (siteBranding[key].localDark) updated.dark = `${basePathPrefix}/logos/${config.id}-${suffix.replace('.svg', '-dark.svg')}`;
    delete updated.localPath;
    delete updated.remoteUrl;
    delete updated.localLight;
    delete updated.localDark;
    siteBranding[key] = updated;
  }
}

// Build dataset translations map: register descriptions win, site-config fills gaps
const datasetTranslations = {};
for (const d of config.datasets) {
  const reg = registerCache[d.id];
  const translations = { ...d.translations };

  // Register descriptions are authoritative; site-config translations fill gaps
  if (reg?.description && typeof reg.description === 'object') {
    for (const [lang, desc] of Object.entries(reg.description)) {
      if (!translations[lang]) translations[lang] = {};
      translations[lang].description = desc;
    }
  }

  // Title falls back to register.ref when site-config doesn't supply one
  // (TODO.refactor/40 — replace ref with Register.name once it exists)
  if (reg?.ref) {
    const langs = reg.languages || [];
    for (const lang of langs) {
      if (!translations[lang]) translations[lang] = {};
      if (!translations[lang].title) translations[lang].title = reg.ref;
    }
  }

  if (Object.keys(translations).length > 0) {
    datasetTranslations[d.id] = translations;
  }
}

writeJson(path.join(PUBLIC, 'site-config.json'), {
  id: config.id,
  domain: config.domain,
  basePath: config.basePath || undefined,
  title: config.title,
  subtitle: config.subtitle,
  description: config.description,
  translations: config.translations || undefined,
  datasets: config.datasets.map(d => d.id),
  datasetGroups: config.datasetGroups || undefined,
  datasetTranslations: Object.keys(datasetTranslations).length ? datasetTranslations : undefined,
  defaultDataset: config.datasets.length === 1 ? config.datasets[0].id : undefined,
  uiLanguages: config.uiLanguages || undefined,
  branding: siteBranding,
  analytics: config.analytics,
  features: config.features,
  social: config.social,
  nav: config.nav,
  footerNav: config.footerNav,
  defaults: config.defaults,
  email: config.email,
  pages: processedPages.length > 0 ? processedPages : undefined,
  contributors: config.contributors || undefined,
  copyright: config.copyright || undefined,
  colors: config.colors || undefined,
});
console.log('Generated site-config.json');

const total = Object.values(counts).reduce((s: number, n: number) => s + n, 0);
console.log(`\nDone! Generated data for ${total} concepts across ${registry.length} datasets.`);
for (const [id, count] of Object.entries(counts)) {
  console.log(`  ${id}: ${count} concepts`);
}

await writeBuildActivity(total, registry.map(r => r.id), refMaps.uriBase);

fs.writeFileSync(path.join(DATA, '_vocab.ttl'), await buildVocabularyTurtle());
console.log('Emitted vocabulary graph: data/_vocab.ttl');

const contributors = config.contributors ?? [];
if (contributors.length > 0) {
  fs.writeFileSync(path.join(DATA, 'agents.ttl'), await buildAgentsTurtle(contributors, refMaps.uriBase + '/agent', refMaps.uriBase + '/org'));
  console.log(`Emitted agents graph: data/agents.ttl (${contributors.length} contributors)`);
}

// Bibliography aggregation (K5): one bib.ttl per register from bibliography.json
for (const ds of registry) {
  const bibPath = path.join(DATA, ds.id, 'bibliography.json');
  if (fs.existsSync(bibPath)) {
    const bibJson = JSON.parse(fs.readFileSync(bibPath, 'utf8'));
    const bibTtl = await buildBibliographyTurtle(ds.id, bibJson, refMaps.uriBase);
    fs.writeFileSync(path.join(DATA, ds.id, 'bib.ttl'), bibTtl);
  }
}

const datasetVersions = registry.map(ds => ({
  registerId: ds.id,
  datasetIri: `${refMaps.uriBase}/${ds.id}/`,
  versions: [
    {
      version: pkgVersionForVersions(),
      generatedAt: new Date().toISOString(),
      changeSummary: `Build ${new Date().toISOString().slice(0, 10)}`,
    },
  ],
}));

if (datasetVersions.length > 0) {
  const versionTtl = (await Promise.all(datasetVersions.map(v =>
    buildVersionHistoryTurtle({
      registerId: v.registerId,
      datasetIri: v.datasetIri,
      versions: v.versions,
      associatedAgentIri: process.env.CI_BOT_AGENT_IRI ?? null,
    }),
  ))).join('\n');
  fs.writeFileSync(path.join(DATA, 'versions.ttl'), versionTtl);
  console.log(`Emitted versions graph: data/versions.ttl (${datasetVersions.length} datasets)`);
}

if (registry.length > 0) {
  writeRegisterFeeds(registry, config, refMaps, basePathPrefix);
}

function pkgVersionForVersions() {
  return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).version;
}
