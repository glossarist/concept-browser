/**
 * verification-receipt.ts — per-register verification receipt (issue #338).
 *
 * A receipt is the build's own machine-readable statement about ONE
 * register: what was built, from which source, under which run id, and
 * which sha256 the published index/manifest carry. It is emitted as
 * `public/data/{register}/verification.json` and rendered by the dataset
 * page's Verification panel, so a reader of a static site can answer "how
 * do I know this vocabulary is trustworthy" without a server.
 *
 * Two rules give the file its shape:
 *
 *   - **Pure function.** `buildVerificationReceipt` maps a plain summary to
 *     the wire object. No fs, no clock — the caller supplies `generatedAt`,
 *     so the same summary always serializes to the same JSON.
 *   - **Never guess.** A fact the build cannot know is an explicit `null`
 *     plus a `reason` saying why. `source.revision` is the canonical case:
 *     `fetch-datasets` clones and extracts but records no revision, so the
 *     receipt says so instead of inventing a sha.
 */

export const VERIFICATION_RECEIPT_SCHEMA_VERSION = '1.0.0';

/** Why the receipt carries no source revision (see module doc). */
export const REVISION_NOT_RECORDED_REASON =
  'fetch-datasets does not record a source revision for this dataset.';

/** Why the receipt carries no source repository. */
export const REPOSITORY_NOT_RECORDED_REASON =
  'Neither register.yaml nor site-config.yml declares a source repository.';

/** Why the receipt carries no SHACL verdict (the gate is its own step). */
export const SHACL_NOT_RECORDED_REASON =
  'The SHACL gate runs as a separate build step (`npm run validate:shacl`); this build recorded no verdict.';

export interface VerificationLanguageStat {
  terms: number;
  definitions: number;
}

export interface VerificationReceiptSource {
  /** Source repository URL, when the dataset declares one. */
  repository: string | null;
  /** Why `repository` is null, when it is. */
  repositoryReason?: string;
  /** Immutable source revision (commit sha) — null unless the fetch step recorded one. */
  revision: string | null;
  /** Why `revision` is null, when it is. */
  revisionReason?: string;
}

export type VerificationShaclStatus = 'pass' | 'fail' | 'not_recorded';

export interface VerificationReceiptShacl {
  status: VerificationShaclStatus;
  /** `sh:NodeShape` count in the shapes file the register is held to. */
  shapeCount: number | null;
  /** Package-relative path of that shapes file, when it was read. */
  shapesPath?: string;
  /** `pass` only: how many `.ttl` artifacts were validated. */
  validatedFiles?: number;
  /** `fail` only: how many violations the gate reported. */
  violations?: number;
  /** `not_recorded` only: why there is no verdict. */
  reason?: string;
}

export interface VerificationReceipt {
  schemaVersion: string;
  registerId: string;
  generatedAt: string;
  /** Register status as published in the manifest (`valid`, …). */
  status: string;
  /** The run id the PROV activity record uses — one id per build. */
  runId: string;
  conceptCount: number;
  languageStats: Record<string, VerificationLanguageStat>;
  relationshipCount: number;
  source: VerificationReceiptSource;
  conformance: { shacl: VerificationReceiptShacl };
  /** sha256 of the published artifacts, for reproducibility checks. */
  hashes: {
    indexSha256: string;
    manifestSha256: string;
  };
}

export interface VerificationReceiptInput {
  registerId: string;
  generatedAt: string;
  status: string;
  runId: string;
  conceptCount: number;
  languageStats: Record<string, VerificationLanguageStat>;
  relationshipCount: number;
  /** Declared source repository, or null when the dataset names none. */
  sourceRepository?: string | null;
  /** Recorded source revision, or null when the fetch step recorded none. */
  sourceRevision?: string | null;
  /** Overrides the default reason for a null revision. */
  sourceRevisionReason?: string;
  /** Overrides the default reason for a null repository. */
  sourceRepositoryReason?: string;
  /** SHACL verdict block. Omit for the honest `not_recorded` default. */
  shacl?: VerificationReceiptShacl;
  indexSha256: string;
  manifestSha256: string;
}

/**
 * Build a receipt from a dataset summary.
 *
 * Field order is fixed by construction, so `JSON.stringify` of the result
 * is byte-stable for equal inputs.
 */
export function buildVerificationReceipt(input: VerificationReceiptInput): VerificationReceipt {
  const {
    registerId,
    generatedAt,
    status,
    runId,
    conceptCount,
    languageStats,
    relationshipCount,
    sourceRepository = null,
    sourceRevision = null,
    sourceRevisionReason,
    sourceRepositoryReason,
    shacl,
    indexSha256,
    manifestSha256,
  } = input;

  const repository = typeof sourceRepository === 'string' && sourceRepository.trim()
    ? sourceRepository.trim()
    : null;
  const revision = typeof sourceRevision === 'string' && sourceRevision.trim()
    ? sourceRevision.trim()
    : null;

  const source: VerificationReceiptSource = {
    repository,
    ...(repository ? {} : { repositoryReason: sourceRepositoryReason ?? REPOSITORY_NOT_RECORDED_REASON }),
    revision,
    ...(revision ? {} : { revisionReason: sourceRevisionReason ?? REVISION_NOT_RECORDED_REASON }),
  };

  return {
    schemaVersion: VERIFICATION_RECEIPT_SCHEMA_VERSION,
    registerId,
    generatedAt,
    status,
    runId,
    conceptCount,
    languageStats,
    relationshipCount,
    source,
    conformance: {
      shacl: shacl ?? {
        status: 'not_recorded',
        shapeCount: null,
        reason: SHACL_NOT_RECORDED_REASON,
      },
    },
    hashes: { indexSha256, manifestSha256 },
  };
}
