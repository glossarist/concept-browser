// Editorial proposal API adapter (#47 editor CR skeleton, over #45's
// proposal API). Same-origin: the worker serves /v1 next to the SPA.
// Thin fetch wrappers + pure normalization (tested without network).

export type ProposalEvent = { at: string; state: string; actor?: string; note?: string };

/** One editor change as carried in a proposal's payload: [{op, uuid, data}]. */
export type ProposalChange = { op: string; uuid: string; data: unknown };

export type Proposal = {
  id: string;
  register: string;
  state: string;
  title: string;
  createdAt?: string;
  updatedAt?: string;
  prUrl?: string | null;
  publishedSha?: string | null;
  changes: ProposalChange[];
};

export class ProblemError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Pure: normalize the detail payload's changes array ([{op, uuid, data}]). */
export function normalizeChanges(value: unknown): ProposalChange[] {
  if (!Array.isArray(value)) return [];
  return value.map((row) => {
    const c = (row ?? {}) as Record<string, unknown>;
    return { op: String(c.op ?? ''), uuid: String(c.uuid ?? ''), data: c.data ?? null };
  });
}

/** Pure: normalize one API row into the adapter's Proposal shape. */
export function normalizeProposal(row: Record<string, unknown>): Proposal {
  return {
    id: String(row.id ?? ""),
    register: String(row.register ?? ""),
    state: String(row.state ?? ""),
    title: String(row.title ?? ""),
    createdAt: row.created_at ? String(row.created_at) : undefined,
    updatedAt: row.updated_at ? String(row.updated_at) : undefined,
    prUrl: row.pr_url ? String(row.pr_url) : null,
    publishedSha: row.published_sha ? String(row.published_sha) : null,
    // The detail response carries the changes under `payload` (glossarist-server
    // stores the submitted changes array there); list rows have none.
    changes: normalizeChanges(row.payload),
  };
}

/** Pure: normalize the list envelope ({ proposals: [...] } or a bare array). */
export function normalizeProposalList(body: unknown): Proposal[] {
  const rows = Array.isArray(body) ? body : ((body as { proposals?: unknown[] })?.proposals ?? []);
  return (rows as Record<string, unknown>[]).map(normalizeProposal);
}

/** Pure: parse a Problem-Details body into a ProblemError. */
export function parseProblem(status: number, text: string): ProblemError {
  let code = "unknown";
  let title = `request failed (${status})`;
  try {
    const body = JSON.parse(text);
    if (body?.title) title = String(body.title);
    if (body?.detail) title = `${title}: ${body.detail}`;
    code = String(body?.title ?? code)
      .toLowerCase()
      .replace(/\s+/g, "_");
    if (typeof body?.type === "string" && body.type.includes("/problems/")) {
      code = body.type.split("/problems/")[1] ?? code;
    }
  } catch {
    // non-JSON body — keep defaults
  }
  return new ProblemError(status, code, title);
}

async function jsonOrProblem(res: Response): Promise<unknown> {
  const text = await res.text();
  if (!res.ok) throw parseProblem(res.status, text);
  return JSON.parse(text);
}

export async function listProposals(): Promise<Proposal[]> {
  return normalizeProposalList(await jsonOrProblem(await fetch("/v1/proposals", { headers: { accept: "application/json" } })));
}

export async function getProposal(id: string): Promise<{ proposal: Proposal; events: ProposalEvent[] }> {
  const body = (await jsonOrProblem(await fetch(`/v1/proposals/${encodeURIComponent(id)}`, { headers: { accept: "application/json" } }))) as Record<string, unknown>;
  return {
    proposal: normalizeProposal(body),
    events: Array.isArray(body.events) ? (body.events as ProposalEvent[]) : [],
  };
}

export async function createProposalDraft(payload: { register: string; title: string; requester: string; changes: unknown }): Promise<{ id: string; state: string }> {
  const res = await fetch("/v1/proposals", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify(payload),
  });
  const body = (await jsonOrProblem(res)) as Record<string, unknown>;
  return { id: String(body.id ?? ""), state: String(body.state ?? "") };
}

export async function transitionProposal(id: string, action: string): Promise<{ state: string }> {
  const res = await fetch(`/v1/proposals/${encodeURIComponent(id)}/${encodeURIComponent(action)}`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json" },
  });
  const body = (await jsonOrProblem(res)) as Record<string, unknown>;
  return { state: String(body.state ?? "") };
}
