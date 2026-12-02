/**
 * <glossarist-term> — zero-build embed widget (concept-browser#261).
 *
 *   <script type="module" src="/embed/glossarist-term.js"></script>
 *   <glossarist-term register="vim-2012" concept="1.1" lang="eng"></glossarist-term>
 *
 * Attributes:
 *   register  (required) register id, e.g. "vim-2012"
 *   concept   (required) concept id (also the notation where the dataset
 *             uses its clause number as the identifier), or an exact
 *             designation when no id matches
 *   lang      (optional, default "eng") language code for the designation;
 *             falls back to eng, then to any available language
 *   base      (optional, default "" = same origin) API origin for
 *             cross-site embeds, e.g. base="https://api.example.org"
 *
 * Data: GET {base}/v1/concepts/{concept}?register={register} — the
 * glossarist-server concept endpoint, which answers CORS for any origin.
 * On an unknown id, GET {base}/v1/search?q=…&register=… is consulted and
 * an EXACT designation match is accepted; an inexact hit is never
 * presented as the requested concept.
 *
 * Plain JavaScript, no framework runtime, no build step. Styles live in
 * the Shadow DOM; hosts theme through the --gt-* custom properties.
 */

const DEFAULT_LANG = 'eng';

/** Resolved concept records, keyed by api|register|concept (page lifetime). */
const cache = new Map();

/** Test seam: drop the resolved-record cache. */
export function clearTermCache() {
  cache.clear();
}

/**
 * Resolve one concept through the API. Returns the concept record, or
 * `{ notFound: true }` when neither the id nor an exact designation
 * matches. Throws on transport errors and non-2xx/404 responses so the
 * caller can tell "not found" from "unreachable".
 */
export async function fetchTermConcept(api, register, concept, signal) {
  const key = `${api}|${register}|${concept}`;
  if (cache.has(key)) return cache.get(key);

  const conceptUrl = `${api}/v1/concepts/${encodeURIComponent(concept)}?register=${encodeURIComponent(register)}`;
  const res = await fetch(conceptUrl, { headers: { accept: 'application/json' }, signal });
  if (res.ok) {
    const record = await res.json();
    cache.set(key, record);
    return record;
  }
  if (res.status !== 404) throw new Error(`API responded ${res.status}`);

  // Unknown id: accept an exact designation match only (case-insensitive).
  const searchUrl = `${api}/v1/search?q=${encodeURIComponent(concept)}&register=${encodeURIComponent(register)}&limit=10`;
  const search = await fetch(searchUrl, { headers: { accept: 'application/json' }, signal });
  if (!search.ok) throw new Error(`API responded ${search.status}`);
  const { hits } = await search.json();
  const wanted = concept.trim().toLowerCase();
  const hit = (Array.isArray(hits) ? hits : []).find(
    (h) => h && h.register === register && typeof h.designation === 'string' && h.designation.trim().toLowerCase() === wanted,
  );
  if (!hit || !hit.uuid) return { notFound: true };

  const byId = await fetch(`${api}/v1/concepts/${encodeURIComponent(hit.uuid)}?register=${encodeURIComponent(register)}`, {
    headers: { accept: 'application/json' },
    signal,
  });
  if (!byId.ok) throw new Error(`API responded ${byId.status}`);
  const record = await byId.json();
  cache.set(key, record);
  return record;
}

/** Pick the designation for the requested language, falling back honestly. */
export function pickDesignation(record, lang) {
  const designations = record && typeof record.designations === 'object' && record.designations ? record.designations : {};
  for (const code of [lang, DEFAULT_LANG, ...Object.keys(designations).sort()]) {
    if (typeof designations[code] === 'string' && designations[code] !== '') {
      return { designation: designations[code], lang: code, fallback: code !== lang };
    }
  }
  return { designation: '', lang: '', fallback: false };
}

const STYLE = `
:host { display: inline-block; max-width: 100%; font-family: var(--gt-font, inherit); font-size: 0.95em; color: var(--gt-ink, #1f2933); }
.card { display: inline-flex; flex-direction: column; gap: 0.2em; padding: 0.55em 0.8em; border: 1px solid var(--gt-border, #d9dee3); border-left: 3px solid var(--gt-accent, #2563eb); border-radius: 6px; background: var(--gt-bg, #ffffff); line-height: 1.35; }
.head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0.5em; }
.term { font-weight: 600; }
.id { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 0.8em; color: var(--gt-muted, #616e7c); }
.status { font-size: 0.72em; text-transform: uppercase; letter-spacing: 0.06em; padding: 0.05em 0.5em; border-radius: 999px; border: 1px solid var(--gt-border, #d9dee3); color: var(--gt-muted, #616e7c); }
.title { margin: 0; font-size: 0.88em; color: var(--gt-muted, #616e7c); }
.lang { font-size: 0.72em; color: var(--gt-muted, #616e7c); }
.note { font-size: 0.85em; color: var(--gt-muted, #616e7c); font-style: italic; }
@media (prefers-color-scheme: dark) {
  :host { color: var(--gt-ink, #e6ebf0); }
  .card { background: var(--gt-bg, #1b2430); border-color: var(--gt-border, #3a4652); }
  .id, .status, .title, .lang, .note { color: var(--gt-muted, #9aa7b4); }
  .status { border-color: var(--gt-border, #3a4652); }
}`;

/**
 * Render the card into a ShadowRoot. Everything from the API is set via
 * textContent — never markup. `state` is one of loading | ready |
 * notfound | error.
 */
export function renderCard(shadow, view) {
  if (!shadow) return;
  const root = document.createElement('div');
  root.className = 'card';
  root.setAttribute('role', 'group');

  const put = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = text;
    root.append(el);
    return el;
  };

  if (view.state === 'loading') {
    put('span', 'note', 'Loading…');
  } else if (view.state === 'error') {
    put('span', 'note', `Could not load concept “${view.concept}” from register ${view.register}.`);
  } else if (view.state === 'notfound') {
    put('span', 'note', `Concept “${view.concept}” not found in register ${view.register}.`);
  } else {
    const { designation, lang, fallback } = pickDesignation(view.record, view.lang);
    const head = put('span', 'head');
    const term = document.createElement('span');
    term.className = 'term';
    term.textContent = designation;
    head.append(term);
    // The concept id callers address (`uuid`); `identifier` only as a fallback.
    const record = view.record ?? {};
    const id = typeof record.uuid === 'string' && record.uuid !== ''
      ? record.uuid
      : typeof record.identifier === 'string' && record.identifier !== ''
        ? record.identifier
        : view.concept;
    const idEl = document.createElement('span');
    idEl.className = 'id';
    idEl.textContent = id;
    head.append(idEl);
    const status = typeof record.status === 'string' ? record.status : '';
    if (status !== '') {
      const st = document.createElement('span');
      st.className = 'status';
      st.textContent = status;
      head.append(st);
    }
    if (typeof record.title_eng === 'string' && record.title_eng !== '') {
      put('p', 'title', record.title_eng);
    }
    if (lang !== '') {
      put('span', 'lang', fallback ? `designation in ${lang} (no ${view.lang})` : lang);
    }
    root.setAttribute('aria-label', `${designation} (${id}) — ${view.register}`);
  }

  const style = document.createElement('style');
  style.textContent = STYLE;
  shadow.replaceChildren(style, root);
}

export class GlossaristTermElement extends HTMLElement {
  static observedAttributes = ['register', 'concept', 'lang', 'base'];

  #record = null;
  #state = 'loading';
  #request = 0;
  #controller = null;

  connectedCallback() {
    if (!this.shadowRoot) this.attachShadow({ mode: 'open' });
    this.#load();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue || !this.isConnected) return;
    if (name === 'lang') {
      this.#render();
      return;
    }
    this.#load();
  }

  disconnectedCallback() {
    this.#abort();
  }

  get #api() {
    return (this.getAttribute('base') || '').replace(/\/+$/, '');
  }

  #abort() {
    if (this.#controller) this.#controller.abort();
    this.#controller = null;
  }

  #render() {
    renderCard(this.shadowRoot, {
      state: this.#state,
      record: this.#record,
      lang: this.getAttribute('lang') || DEFAULT_LANG,
      register: this.getAttribute('register') || '',
      concept: this.getAttribute('concept') || '',
    });
  }

  async #load() {
    const register = this.getAttribute('register') || '';
    const concept = this.getAttribute('concept') || '';
    if (!register || !concept) {
      this.#abort();
      this.#record = null;
      this.#state = 'error';
      this.#render();
      return;
    }

    this.#abort();
    const controller = new AbortController();
    this.#controller = controller;
    const request = ++this.#request;
    this.#record = null;
    this.#state = 'loading';
    this.#render();

    try {
      const record = await fetchTermConcept(this.#api, register, concept, controller.signal);
      if (request !== this.#request) return; // a newer request owns the element
      this.#record = record.notFound ? null : record;
      this.#state = record.notFound ? 'notfound' : 'ready';
    } catch (error) {
      if (request !== this.#request || (error && error.name === 'AbortError')) return;
      this.#state = 'error';
    }
    this.#render();
  }
}

/** Define the element (idempotent). Returns the class. */
export function defineGlossaristTerm(tagName = 'glossarist-term') {
  if (typeof customElements === 'undefined') return GlossaristTermElement;
  if (!customElements.get(tagName)) customElements.define(tagName, GlossaristTermElement);
  return GlossaristTermElement;
}

defineGlossaristTerm();
