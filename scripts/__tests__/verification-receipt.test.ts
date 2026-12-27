/**
 * Verification receipt emitter tests — `data/{register}/verification.json`
 * (issue #338).
 *
 * The emitter is a pure function over a fixture dataset summary: same
 * summary in, same JSON out. These tests pin the wire shape, the honest
 * null-plus-reason states (revision, repository, SHACL verdict), and the
 * byte stability of the serialized receipt.
 */
import { describe, it, expect } from 'vitest';
import {
  buildVerificationReceipt,
  REVISION_NOT_RECORDED_REASON,
  SHACL_NOT_RECORDED_REASON,
  REPOSITORY_NOT_RECORDED_REASON,
  VERIFICATION_RECEIPT_SCHEMA_VERSION,
  type VerificationReceiptInput,
} from '../lib/verification-receipt';

/** A fixture dataset summary — the shape generate-data feeds the emitter. */
function fixtureInput(overrides: Partial<VerificationReceiptInput> = {}): VerificationReceiptInput {
  return {
    registerId: 'isotc211',
    generatedAt: '2026-12-27T10:00:00.000Z',
    status: 'valid',
    runId: '12345-1',
    conceptCount: 1633,
    languageStats: { eng: { terms: 1633, definitions: 1507 } },
    relationshipCount: 2802,
    sourceRepository: 'https://github.com/iso-tc211/terminology',
    sourceRevision: null,
    indexSha256: 'a'.repeat(64),
    manifestSha256: 'b'.repeat(64),
    ...overrides,
  };
}

describe('buildVerificationReceipt', () => {
  it('carries schema version, register facts, run id, source and hashes', () => {
    const receipt = buildVerificationReceipt(fixtureInput());

    expect(receipt.schemaVersion).toBe(VERIFICATION_RECEIPT_SCHEMA_VERSION);
    expect(receipt.registerId).toBe('isotc211');
    expect(receipt.generatedAt).toBe('2026-12-27T10:00:00.000Z');
    expect(receipt.status).toBe('valid');
    expect(receipt.runId).toBe('12345-1');
    expect(receipt.conceptCount).toBe(1633);
    expect(receipt.languageStats).toEqual({ eng: { terms: 1633, definitions: 1507 } });
    expect(receipt.relationshipCount).toBe(2802);
    expect(receipt.source.repository).toBe('https://github.com/iso-tc211/terminology');
    expect(receipt.hashes).toEqual({ indexSha256: 'a'.repeat(64), manifestSha256: 'b'.repeat(64) });
  });

  it('is stable: equal input serializes to byte-identical JSON', () => {
    const first = JSON.stringify(buildVerificationReceipt(fixtureInput()));
    const second = JSON.stringify(buildVerificationReceipt(fixtureInput()));
    expect(second).toBe(first);
    // field order is fixed by construction, so the key sequence is pinned
    expect(Object.keys(JSON.parse(first))).toEqual([
      'schemaVersion', 'registerId', 'generatedAt', 'status', 'runId',
      'conceptCount', 'languageStats', 'relationshipCount', 'source',
      'conformance', 'hashes',
    ]);
  });

  it('emits an explicit null revision with a reason — never a guessed sha', () => {
    const receipt = buildVerificationReceipt(fixtureInput({ sourceRevision: null }));
    expect(receipt.source.revision).toBeNull();
    expect(receipt.source.revisionReason).toBe(REVISION_NOT_RECORDED_REASON);
  });

  it('honours a custom revision reason and drops the reason when a revision is recorded', () => {
    const custom = buildVerificationReceipt(fixtureInput({ sourceRevision: null, sourceRevisionReason: 'localPath in place' }));
    expect(custom.source.revisionReason).toBe('localPath in place');

    const recorded = buildVerificationReceipt(fixtureInput({ sourceRevision: 'cafe1234' }));
    expect(recorded.source.revision).toBe('cafe1234');
    expect(recorded.source.revisionReason).toBeUndefined();
  });

  it('emits an explicit null repository with a reason when none is declared', () => {
    const receipt = buildVerificationReceipt(fixtureInput({ sourceRepository: null }));
    expect(receipt.source.repository).toBeNull();
    expect(receipt.source.repositoryReason).toBe(REPOSITORY_NOT_RECORDED_REASON);
  });

  it('defaults the SHACL block to an honest not_recorded verdict with a reason', () => {
    const receipt = buildVerificationReceipt(fixtureInput());
    expect(receipt.conformance.shacl).toEqual({
      status: 'not_recorded',
      shapeCount: null,
      reason: SHACL_NOT_RECORDED_REASON,
    });
  });

  it('passes a recorded SHACL verdict through untouched', () => {
    const pass = buildVerificationReceipt(fixtureInput({
      shacl: { status: 'pass', shapeCount: 59, shapesPath: 'data/concept-model/shapes/glossarist.shacl.ttl', validatedFiles: 42 },
    }));
    expect(pass.conformance.shacl.status).toBe('pass');
    expect(pass.conformance.shacl.shapeCount).toBe(59);
    expect(pass.conformance.shacl.validatedFiles).toBe(42);

    const fail = buildVerificationReceipt(fixtureInput({
      shacl: { status: 'fail', shapeCount: 59, violations: 3 },
    }));
    expect(fail.conformance.shacl.status).toBe('fail');
    expect(fail.conformance.shacl.violations).toBe(3);
  });
});
