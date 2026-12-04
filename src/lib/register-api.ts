// Same-origin client for the register's machine surfaces, used by the
// showcase views (ask, SPARQL, entities, agents, conformance, verification).
//
// Non-2xx responses become ProblemError carrying the register's own RFC 9457
// title/detail; a transport failure becomes status 0 with an honest message.
// A site may point at another origin with `features.apiBase`; the default is
// same-origin, where the worker serves /v1 next to the SPA.

export class ProblemError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ProblemError';
    this.status = status;
    this.code = code;
  }
}

export function apiUrl(path: string, base = ''): string {
  return `${base.replace(/\/+$/, '')}${path}`;
}

async function request<T>(url: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init.headers ?? {}) } });
  } catch {
    throw new ProblemError(0, 'unreachable', 'The register service could not be reached.');
  }
  const text = await res.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) {
    const p = (body ?? {}) as Record<string, unknown>;
    const title = p.title ? String(p.title) : `request failed (${res.status})`;
    const detail = p.detail ? String(p.detail) : '';
    let code = 'http';
    if (typeof p.type === 'string' && p.type.includes('/problems/')) code = p.type.split('/problems/').pop() as string;
    else if (p.code) code = String(p.code);
    throw new ProblemError(res.status, code, detail ? `${title}: ${detail}` : title);
  }
  return body as T;
}

// === Ask the register ===

export type Citation = {
  register: string;
  uuid: string;
  identifier?: string | null;
  designation?: string | null;
  lang?: string;
  score?: number;
  definition?: string | null;
};

export type AskResponse = {
  query: string;
  mode: string;
  backend?: string;
  model?: string;
  answer: string | null;
  citations: Citation[];
};

export function askRegister(q: string, opts: { mode?: 'search' | 'answer'; lang?: string; base?: string } = {}): Promise<AskResponse> {
  const params = new URLSearchParams({ q, mode: opts.mode ?? 'search' });
  if (opts.lang) params.set('lang', opts.lang);
  return request<AskResponse>(apiUrl(`/v1/ask?${params}`, opts.base));
}

// === SPARQL ===

export type SparqlJson = {
  head?: { vars?: string[] };
  results?: { bindings?: Record<string, { type: string; value: string }>[] };
};

export type SparqlTable = { vars: string[]; rows: Record<string, string>[] };

/** Pure: flatten a SPARQL JSON result into a table of plain string cells. */
export function sparqlRows(json: SparqlJson): SparqlTable {
  const vars = json.head?.vars ?? [];
  const rows = (json.results?.bindings ?? []).map((b) => {
    const row: Record<string, string> = {};
    for (const v of vars) row[v] = b[v]?.value ?? '';
    return row;
  });
  return { vars, rows };
}

export function sparqlQuery(query: string, base = ''): Promise<SparqlJson> {
  const params = new URLSearchParams({ query });
  return request<SparqlJson>(apiUrl(`/sparql?${params}`, base), { headers: { accept: 'application/sparql-results+json' } });
}

// === Entities + credentials ===

export type VerificationSummary = { verified: number; invalid: number; stale: number; unresolvable: number };

export type VerifiedAttestation = {
  id: string;
  type: string;
  issuer: string;
  subject?: string | null;
  proofSuite: string;
  validFrom?: string;
  validTo?: string;
  source?: string;
  recordedAt?: string;
  valid: boolean;
  reason?: string;
};

export type VerifyResponse = {
  register: string;
  uuid: string;
  checkedAt: string;
  summary: VerificationSummary;
  attestations: VerifiedAttestation[];
};

export function verifyItem(register: string, uuid: string, base = ''): Promise<VerifyResponse> {
  return request<VerifyResponse>(apiUrl(`/v1/registers/${encodeURIComponent(register)}/verify`, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ uuid }),
  });
}

export type EntitySummary = {
  uuid: string;
  name: string;
  kind: string;
  status?: string;
  /** Roles the recognition credential names, as the procedure config spells them. */
  roles?: string[];
  attestations: number;
  last_verification?: { verified?: number } | null;
};

export function listEntities(register: string, base = ''): Promise<{ entities: EntitySummary[] }> {
  return request<{ entities: EntitySummary[] }>(apiUrl(`/v1/entities?${new URLSearchParams({ register })}`, base));
}

export type EntityAttestation = Omit<VerifiedAttestation, 'valid' | 'reason' | 'subject'>;

export type EntityDetail = {
  register: string;
  uuid: string;
  name: string;
  kind: string;
  roles?: string[];
  identifier?: string | null;
  country?: string | null;
  status?: string;
  attestations: EntityAttestation[];
  lastVerification?: VerifyResponse | null;
};

export function getEntity(register: string, uuid: string, base = ''): Promise<EntityDetail> {
  return request<EntityDetail>(apiUrl(`/v1/entities/${encodeURIComponent(uuid)}?${new URLSearchParams({ register })}`, base));
}

/** Pure: a role key as words ("registerOwner" → "register owner"). */
export function roleLabel(role: string): string {
  return role.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
}

/** Pure: one-line summary for verification chips. */
export function formatSummary(s: VerificationSummary): string {
  return `${s.verified} verified · ${s.invalid} invalid · ${s.stale} stale · ${s.unresolvable} unresolved`;
}

// === Discovery ===

export type ConformanceReport = {
  service: string;
  build: string;
  generatedAt: string;
  conformanceClasses: { id: string; description: string; status: string; evidence?: string; evidenceNote?: string }[];
};

export function conformance(base = ''): Promise<ConformanceReport> {
  return request<ConformanceReport>(apiUrl('/conformance', base));
}

export type McpTool = { name: string; description?: string };

export function mcpTools(base = ''): Promise<McpTool[]> {
  return request<{ result?: { tools?: McpTool[] } }>(apiUrl('/mcp', base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
  }).then((body) => body.result?.tools ?? []);
}

export type IssuerKeys = { issuer: string; proofSuites: string[]; keys: { kid: string; kty?: string; crv?: string }[] };

export function issuerKeys(base = ''): Promise<IssuerKeys> {
  return request<IssuerKeys>(apiUrl('/v1/keys', base));
}
