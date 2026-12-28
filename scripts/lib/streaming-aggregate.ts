// Streaming aggregate writers for the register-wide CSV and JSON-LD
// distributions (concept-browser#339).
//
// The previous aggregate path retained every parsed Concept instance and
// handed the whole set to glossarist's emitOutputSet, which materializes
// every quad and builds each document as one in-memory string. That is
// the wall the 59,953-concept ISO 10303 express register hits at the
// default heap. Here a concept is streamed through the same glossarist
// writers one at a time and its share of the output is appended to disk:
//
//   CSV      conceptsToCsv([concept], options) per concept. The UTF-8 BOM
//            + header block is written once; each concept's row block is
//            appended as the concept passes through the loop.
//   JSON-LD  writeJsonldDirect(conceptQuads) per concept, split into its
//            per-subject `@graph` nodes. Each node text is spooled to a
//            temp file next to its subject sort key; the final document is
//            a k-way merge over the per-concept runs (each run is already
//            in glossarist's subject order) — the same node order
//            writeJsonldDirect produces from the globally sorted quad
//            set.
//
// Byte parity: writeJsonldDirect over the whole quad set emits
// `{ "@context", "@graph": [nodes sorted by subject term] }` through
// JSON.stringify(…, null, 2). A node's text depends only on that
// subject's own quads, so per-concept decomposition reproduces it
// exactly (proven against the in-memory writer in the specs and against
// the isotc211 register in the #339 parity build). A subject that more
// than one concept's quads touch (e.g. a partitive relation's member
// quads are emitted onto the member concept's IRI) is detected during
// the merge and that node is rebuilt from the merged quads with the same
// writeJsonldDirect — same writer, same text.
//
// Memory stays bounded by the per-concept unit plus the merge cursors
// (one small record per concept), never the register.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CSV_COLUMNS, conceptsToCsv, type Concept } from 'glossarist';
import { conceptToQuads, sortQuads, writeJsonldDirect } from 'glossarist/rdf';

/** glossarist's own CSV header block: UTF-8 BOM + CSV_COLUMNS + CRLF. */
const CSV_PREFIX = '\uFEFF' + CSV_COLUMNS.join(',') + '\r\n';

export function aggregateCsvHeader(): string {
  return CSV_PREFIX;
}

export interface AggregateCsvOptions {
  languageOrder?: readonly string[];
  uriBase?: string;
  registerId?: string;
  conceptUriPrefix?: string;
}

/**
 * One concept's CSV rows — everything conceptsToCsv([concept], options)
 * emits after the BOM + header block, so appending the blocks in concept
 * order reproduces conceptsToCsv(allConcepts, options) byte for byte.
 */
export function conceptCsvRows(concept: Concept, options: AggregateCsvOptions = {}): string {
  const csv = conceptsToCsv([concept], options);
  if (!csv.startsWith(CSV_PREFIX)) {
    throw new Error(
      'glossarist conceptsToCsv header changed — the streaming aggregate CSV ' +
        'can no longer slice per-concept rows against the shared header',
    );
  }
  return csv.slice(CSV_PREFIX.length);
}

// ── Quad / subject shapes used by the JSON-LD decomposition ────────────────

interface QuadTerm {
  termType: string;
  value: string;
}

interface QuadLike {
  subject: QuadTerm;
  predicate: QuadTerm;
  object: QuadTerm;
  graph?: QuadTerm;
}

interface SubjectKey {
  termType: string;
  value: string;
}

/**
 * Subject order writeJsonldDirect applies to a quad set (glossarist
 * rdf/document-writer.ts compareQuad/cmpTerm): term type first, then the
 * term value under localeCompare. Mirrored here because the merge has to
 * interleave per-concept runs that are individually sorted.
 */
export function compareSubjectKeys(a: SubjectKey, b: SubjectKey): number {
  if (a.termType !== b.termType) return a.termType.localeCompare(b.termType);
  return a.value.localeCompare(b.value);
}

function conceptQuads(concept: Concept, registerId: string, uriBase: string): QuadLike[] {
  const quads = conceptToQuads(concept, { registerId, uriBase }) as unknown as Iterable<never>;
  return sortQuads(quads) as unknown as QuadLike[];
}

function indentBlock(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return pad + text.split('\n').join('\n' + pad);
}

// Shift every line after the first — for a value that starts mid-line
// (`  "@context": {…}`), where the opening brace already sits at the
// right column.
function indentFollowingLines(text: string, spaces: number): string {
  const pad = ' '.repeat(spaces);
  return text.split('\n').join('\n' + pad);
}

// A node inside `@graph: [...]` is JSON.stringify(node, null, 2) shifted
// 4 spaces right — the same text JSON.stringify(doc, null, 2) produces
// for that element of the array.
function nodeText(node: unknown): string {
  return indentBlock(JSON.stringify(node, null, 2), 4);
}

// ── Spool record framing ────────────────────────────────────────────────────
//
// Each spooled node is one record: a 4-byte LE header length, a JSON
// header { t: 0 named | 1 blank, v: subject value, n: node byte length,
// f: emitting source file }, then the node text bytes. Offsets are
// absolute, so a cursor advances by 4 + headerLen + n.

interface NodeHeader {
  t: 0 | 1;
  v: string;
  n: number;
  f: string;
}

interface NodeRun {
  start: number;
  end: number;
}

interface NodeCursor {
  pos: number;
  end: number;
  key: SubjectKey;
  nodeStart: number;
  nodeLen: number;
  file: string;
  nextPos: number;
}

interface NodeFragment {
  key: SubjectKey;
  nodeStart: number;
  nodeLen: number;
  file: string;
}

const SPOOL_FLUSH_BYTES = 1 << 20;
const READ_BUFFER_BYTES = 1 << 16;

function readExact(fd: number, buffer: Buffer, position: number, length: number): Buffer {
  if (length > buffer.length) throw new Error(`spool read ${length} exceeds buffer ${buffer.length}`);
  let filled = 0;
  while (filled < length) {
    const got = fs.readSync(fd, buffer, filled, length - filled, position + filled);
    if (got <= 0) throw new Error(`spool truncated at offset ${position + filled}`);
    filled += got;
  }
  return buffer.subarray(0, length);
}

/** Binary min-heap of node cursors ordered by subject key. */
class CursorHeap {
  private items: NodeCursor[] = [];

  get size(): number {
    return this.items.length;
  }

  push(cursor: NodeCursor): void {
    const items = this.items;
    items.push(cursor);
    let i = items.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (compareSubjectKeys(items[parent].key, items[i].key) <= 0) break;
      const tmp = items[parent];
      items[parent] = items[i];
      items[i] = tmp;
      i = parent;
    }
  }

  pop(): NodeCursor | undefined {
    const items = this.items;
    if (items.length === 0) return undefined;
    const top = items[0];
    const last = items.pop()!;
    if (items.length > 0) {
      items[0] = last;
      let i = 0;
      for (;;) {
        const left = i * 2 + 1;
        const right = left + 1;
        let smallest = i;
        if (left < items.length && compareSubjectKeys(items[left].key, items[smallest].key) < 0) smallest = left;
        if (right < items.length && compareSubjectKeys(items[right].key, items[smallest].key) < 0) smallest = right;
        if (smallest === i) break;
        const tmp = items[smallest];
        items[smallest] = items[i];
        items[i] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

/** Buffered sequential writer (string/Buffer chunks → one fd). */
class BufferedFileWriter {
  private fd: number;
  private chunks: Buffer[] = [];
  private pending = 0;
  bytes = 0;

  constructor(filePath: string) {
    this.fd = fs.openSync(filePath, 'w');
  }

  write(chunk: string | Buffer): void {
    const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
    if (buf.length === 0) return;
    this.chunks.push(buf);
    this.pending += buf.length;
    this.bytes += buf.length;
    if (this.pending >= SPOOL_FLUSH_BYTES) this.flush();
  }

  flush(): void {
    if (this.pending === 0) return;
    const data = Buffer.concat(this.chunks, this.pending);
    let written = 0;
    while (written < data.length) {
      written += fs.writeSync(this.fd, data, written, data.length - written);
    }
    this.chunks = [];
    this.pending = 0;
  }

  end(): void {
    this.flush();
    fs.closeSync(this.fd);
  }

  abort(): void {
    try { fs.closeSync(this.fd); } catch {}
  }
}

export interface StreamingAggregateOptions {
  /** Register id — same contract as emitOutputSet options.registerId. */
  registerId: string;
  /** Deployment canonical URI root — never defaulted (same as emitOutputSet). */
  uriBase: string;
  /** Preferred language order for the CSV projection. */
  languageOrder?: readonly string[];
  /** Site-navigation URI prefix for the CSV `uri` column. */
  conceptUriPrefix?: string;
  /** Final aggregate paths ({register}.csv / {register}.jsonld). Replaced atomically on finish(). */
  csvPath: string;
  jsonldPath: string;
  /**
   * Re-parse a concept from its source file. Only consulted when a
   * subject node draws quads from more than one concept (the node is then
   * rebuilt from the merged quads). The file argument is the same
   * identifier addConcept() was given.
   */
  reloadConcept?: (file: string) => Concept | null;
  /** Directory for the node spool (temp file); defaults to os.tmpdir(). */
  spoolDir?: string;
}

export interface StreamingAggregateResult {
  concepts: number;
  nodes: number;
  /** Subjects whose node drew quads from more than one concept. */
  sharedNodes: number;
  csvBytes: number;
  jsonldBytes: number;
}

/**
 * Incremental replacement for emitOutputSet([...concepts], { formats:
 * ['csv', 'jsonld'] }). Feed concepts in order with addConcept(), then
 * call finish() once. If the build aborts before finish(), dispose() (or
 * the process exit hook) removes the partial outputs and the spool.
 */
export class StreamingAggregate {
  private readonly opts: StreamingAggregateOptions;
  private readonly csvTmp: string;
  private readonly jsonldTmp: string;
  private readonly spoolPath: string;
  private csvFd: number | null;
  private csvBytes: number;
  private spoolFd: number | null;
  private spoolPending: Buffer[];
  private spoolPendingBytes: number;
  private spoolEnd: number;
  private runs: NodeRun[];
  private concepts: number;
  private nodes: number;
  private sharedNodes: number;
  private context: Record<string, unknown> | null;
  private contextText: string | null;
  private jsonldBytes: number;
  private done: boolean;
  private exitHook: (() => void) | null;

  constructor(options: StreamingAggregateOptions) {
    if (!options?.registerId) throw new Error('StreamingAggregate requires options.registerId');
    if (!options?.uriBase) {
      throw new Error('StreamingAggregate requires options.uriBase — the deployment canonical URI root is never defaulted');
    }
    this.opts = options;
    this.csvTmp = `${options.csvPath}.partial`;
    this.jsonldTmp = `${options.jsonldPath}.partial`;
    fs.mkdirSync(path.dirname(options.csvPath), { recursive: true });
    fs.mkdirSync(path.dirname(options.jsonldPath), { recursive: true });
    this.csvFd = fs.openSync(this.csvTmp, 'w');
    fs.writeSync(this.csvFd, CSV_PREFIX);
    this.csvBytes = Buffer.byteLength(CSV_PREFIX);
    const spoolDir = options.spoolDir ?? os.tmpdir();
    fs.mkdirSync(spoolDir, { recursive: true });
    const token = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    this.spoolPath = path.join(spoolDir, `gcb-aggregate-${options.registerId}-${token}.spool`);
    this.spoolFd = fs.openSync(this.spoolPath, 'w+');
    this.spoolPending = [];
    this.spoolPendingBytes = 0;
    this.spoolEnd = 0;
    this.runs = [];
    this.concepts = 0;
    this.nodes = 0;
    this.sharedNodes = 0;
    this.context = null;
    this.contextText = null;
    this.jsonldBytes = 0;
    this.done = false;
    this.exitHook = () => this.dispose();
    process.once('exit', this.exitHook);
  }

  /**
   * Stream one concept's aggregate contribution to disk. Call in the
   * same order the register's concepts are listed: CSV rows follow it.
   */
  addConcept(concept: Concept, sourceFile: string): void {
    if (this.done) throw new Error('StreamingAggregate: addConcept after finish()');
    this.concepts += 1;

    const rows = conceptCsvRows(concept, {
      languageOrder: this.opts.languageOrder,
      uriBase: this.opts.uriBase,
      registerId: this.opts.registerId,
      conceptUriPrefix: this.opts.conceptUriPrefix,
    });
    if (rows.length > 0) {
      fs.writeSync(this.csvFd as number, rows);
      this.csvBytes += Buffer.byteLength(rows);
    }

    const quads = conceptQuads(concept, this.opts.registerId, this.opts.uriBase);
    if (quads.length === 0) return;

    const doc = JSON.parse(writeJsonldDirect(quads as never)) as Record<string, unknown>;
    const context = doc['@context'] as Record<string, unknown>;
    const contextText = JSON.stringify(context);
    if (this.context === null) {
      this.context = context;
      this.contextText = contextText;
    } else if (contextText !== this.contextText) {
      throw new Error('StreamingAggregate: JSON-LD context differs between concepts');
    }

    let nodeList: unknown[];
    if (Array.isArray(doc['@graph'])) {
      nodeList = doc['@graph'] as unknown[];
    } else {
      // writeJsonldDirect folds a single-node graph into the root
      // ({ "@context": …, ...node }); writeJsonldDirect([]) is the empty
      // document ({ "@context": … }). Neither carries a node.
      const { '@context': _ctx, ...rest } = doc;
      nodeList = Object.keys(rest).length > 0 ? [rest] : [];
    }

    // Distinct subjects in sorted-quad order — the order writeJsonldDirect
    // emits the nodes of a graph in.
    const subjects: SubjectKey[] = [];
    let prevType = '';
    let prevValue = '';
    for (const q of quads) {
      const s = q.subject;
      if (subjects.length === 0 || s.termType !== prevType || s.value !== prevValue) {
        subjects.push({ termType: s.termType, value: s.value });
        prevType = s.termType;
        prevValue = s.value;
      }
    }
    if (subjects.length !== nodeList.length) {
      throw new Error(
        `StreamingAggregate: ${subjects.length} subjects but ${nodeList.length} JSON-LD nodes for ${concept.termid ?? concept.id}`,
      );
    }

    const runStart = this.spoolEnd;
    for (let i = 0; i < nodeList.length; i++) {
      this.appendNode(subjects[i], nodeText(nodeList[i]), sourceFile);
    }
    if (nodeList.length > 0) this.runs.push({ start: runStart, end: this.spoolEnd });
  }

  /**
   * Write the merged JSON-LD document, rename both aggregate files into
   * place, and release the spool. Returns the run summary.
   */
  finish(): StreamingAggregateResult {
    if (this.done) throw new Error('StreamingAggregate: finish() called twice');
    this.detachExitHook();

    // CSV: the header + every concept's rows are already in the partial file.
    const csvFd = this.csvFd as number;
    this.csvFd = null;
    fs.closeSync(csvFd);

    this.flushSpool();
    const writer = new BufferedFileWriter(this.jsonldTmp);
    try {
      if (this.nodes === 0) {
        const ctx = this.context ?? (JSON.parse(writeJsonldDirect([]))['@context'] as Record<string, unknown>);
        writer.write(JSON.stringify({ '@context': ctx }, null, 2));
      } else if (this.nodes === 1) {
        const single = this.readOnlyNode();
        writer.write(JSON.stringify({ '@context': this.context, ...(single as Record<string, unknown>) }, null, 2));
      } else {
        this.writeGraph(writer);
      }
      writer.end();
    } catch (e) {
      writer.abort();
      throw e;
    }
    this.jsonldBytes = writer.bytes;
    // Both partial files are complete — swap them into place together so a
    // failed build never leaves one aggregate file from this run and the
    // other from the previous one.
    fs.renameSync(this.csvTmp, this.opts.csvPath);
    fs.renameSync(this.jsonldTmp, this.opts.jsonldPath);

    this.releaseSpool();
    this.done = true;
    return {
      concepts: this.concepts,
      nodes: this.nodes,
      sharedNodes: this.sharedNodes,
      csvBytes: this.csvBytes,
      jsonldBytes: this.jsonldBytes,
    };
  }

  /** Remove partial outputs and the spool; safe to call after finish() or twice. */
  dispose(): void {
    this.detachExitHook();
    if (this.done) return;
    this.done = true;
    if (this.csvFd !== null) {
      try { fs.closeSync(this.csvFd); } catch {}
      this.csvFd = null;
    }
    try { fs.unlinkSync(this.csvTmp); } catch {}
    try { fs.unlinkSync(this.jsonldTmp); } catch {}
    this.releaseSpool();
  }

  // ── internals ──────────────────────────────────────────────────────────

  private detachExitHook(): void {
    if (this.exitHook) {
      process.removeListener('exit', this.exitHook);
      this.exitHook = null;
    }
  }

  private releaseSpool(): void {
    if (this.spoolFd !== null) {
      try { fs.closeSync(this.spoolFd); } catch {}
      this.spoolFd = null;
    }
    try { fs.unlinkSync(this.spoolPath); } catch {}
  }

  private appendNode(key: SubjectKey, text: string, file: string): void {
    const nodeBuf = Buffer.from(text, 'utf8');
    const header = Buffer.from(JSON.stringify({
      t: key.termType === 'BlankNode' ? 1 : 0,
      v: key.value,
      n: nodeBuf.length,
      f: file,
    } satisfies NodeHeader), 'utf8');
    const len = Buffer.allocUnsafe(4);
    len.writeUInt32LE(header.length, 0);
    this.appendSpool(len);
    this.appendSpool(header);
    this.appendSpool(nodeBuf);
    this.spoolEnd += 4 + header.length + nodeBuf.length;
    this.nodes += 1;
  }

  private appendSpool(buf: Buffer): void {
    this.spoolPending.push(buf);
    this.spoolPendingBytes += buf.length;
    if (this.spoolPendingBytes >= SPOOL_FLUSH_BYTES) this.flushSpool();
  }

  private flushSpool(): void {
    if (this.spoolPendingBytes === 0) return;
    const data = Buffer.concat(this.spoolPending, this.spoolPendingBytes);
    let written = 0;
    while (written < data.length) {
      written += fs.writeSync(this.spoolFd as number, data, written, data.length - written);
    }
    this.spoolPending = [];
    this.spoolPendingBytes = 0;
  }

  /** Parse the record header at `position`; null when the run is exhausted. */
  private readNodeHeader(position: number, end: number, scratch: Buffer): NodeCursor | null {
    if (position >= end) return null;
    if (end - position < 4) throw new Error(`StreamingAggregate: spool record truncated at ${position}`);
    readExact(this.spoolFd as number, scratch, position, 4);
    const headerLen = scratch.readUInt32LE(0);
    if (headerLen === 0 || headerLen > 1 << 20) {
      throw new Error(`StreamingAggregate: corrupt spool record header at ${position}`);
    }
    readExact(this.spoolFd as number, scratch, position + 4, headerLen);
    const header = JSON.parse(scratch.subarray(0, headerLen).toString('utf8')) as NodeHeader;
    const nodeStart = position + 4 + headerLen;
    return {
      pos: position,
      end,
      key: { termType: header.t === 1 ? 'BlankNode' : 'NamedNode', value: header.v },
      nodeStart,
      nodeLen: header.n,
      file: header.f,
      nextPos: nodeStart + header.n,
    };
  }

  private readNodeText(cursor: NodeFragment, scratch: Buffer): string {
    let buf = scratch;
    if (cursor.nodeLen > buf.length) buf = Buffer.allocUnsafe(cursor.nodeLen);
    readExact(this.spoolFd as number, buf, cursor.nodeStart, cursor.nodeLen);
    return buf.subarray(0, cursor.nodeLen).toString('utf8');
  }

  private readOnlyNode(): unknown {
    if (this.runs.length !== 1) throw new Error('StreamingAggregate: single-node document spans multiple runs');
    const scratch = Buffer.allocUnsafe(READ_BUFFER_BYTES);
    const cursor = this.readNodeHeader(this.runs[0].start, this.runs[0].end, scratch);
    if (!cursor) throw new Error('StreamingAggregate: single-node document has no record');
    return JSON.parse(this.readNodeText(cursor, scratch));
  }

  private writeGraph(writer: BufferedFileWriter): void {
    const ctx = this.context as Record<string, unknown>;
    writer.write('{\n  "@context": ');
    writer.write(indentFollowingLines(JSON.stringify(ctx, null, 2), 2));
    writer.write(',\n  "@graph": [\n');

    const scratch = Buffer.allocUnsafe(READ_BUFFER_BYTES);
    const heap = new CursorHeap();
    for (const run of this.runs) {
      const cursor = this.readNodeHeader(run.start, run.end, scratch);
      if (cursor) heap.push(cursor);
    }

    let pending: NodeFragment[] = [];
    let pendingKey: SubjectKey | null = null;
    let first = true;
    const emit = (text: string | Buffer) => {
      if (!first) writer.write(',\n');
      first = false;
      writer.write(text);
    };
    const flushPending = () => {
      if (pending.length === 0) return;
      if (pending.length === 1) {
        emit(this.readNodeText(pending[0], scratch));
      } else {
        emit(this.rebuildSharedNode(pending));
        this.sharedNodes += 1;
      }
      pending = [];
      pendingKey = null;
    };

    for (;;) {
      const cursor = heap.pop();
      if (!cursor) break;
      const fragment: NodeFragment = {
        key: cursor.key,
        nodeStart: cursor.nodeStart,
        nodeLen: cursor.nodeLen,
        file: cursor.file,
      };
      if (pendingKey !== null && compareSubjectKeys(fragment.key, pendingKey) === 0) {
        pending.push(fragment);
      } else {
        flushPending();
        pendingKey = fragment.key;
        pending.push(fragment);
      }
      const next = this.readNodeHeader(cursor.nextPos, cursor.end, scratch);
      if (next) heap.push(next);
    }
    flushPending();

    writer.write('\n  ]\n}');
  }

  /**
   * A subject that more than one concept emits quads for: re-parse the
   * emitting concepts, pool the quads on that subject and run them
   * through writeJsonldDirect again — the same node text the global
   * writer produces.
   */
  private rebuildSharedNode(fragments: NodeFragment[]): string {
    const key = fragments[0].key;
    const reload = this.opts.reloadConcept;
    if (!reload) {
      throw new Error(
        `StreamingAggregate: subject ${key.value} is emitted by ${fragments.length} concepts ` +
          'and no reloadConcept() resolver was provided to rebuild it',
      );
    }
    const quads: QuadLike[] = [];
    const files = new Set(fragments.map(f => f.file));
    for (const file of files) {
      const concept = reload(file);
      if (!concept) {
        throw new Error(`StreamingAggregate: could not reload ${file} to rebuild shared subject ${key.value}`);
      }
      for (const q of conceptToQuads(concept, { registerId: this.opts.registerId, uriBase: this.opts.uriBase }) as unknown as Iterable<QuadLike>) {
        if (q.subject.termType === key.termType && q.subject.value === key.value) quads.push(q);
      }
    }
    const doc = JSON.parse(writeJsonldDirect(sortQuads(quads as never) as never)) as Record<string, unknown>;
    if (Array.isArray(doc['@graph'])) {
      const nodes = doc['@graph'] as unknown[];
      if (nodes.length !== 1) {
        throw new Error(`StreamingAggregate: shared subject ${key.value} rebuilt into ${nodes.length} nodes`);
      }
      return nodeText(nodes[0]);
    }
    const { '@context': _ctx, ...node } = doc;
    if (Object.keys(node).length === 0) {
      throw new Error(`StreamingAggregate: shared subject ${key.value} rebuilt into an empty node`);
    }
    return nodeText(node);
  }
}
