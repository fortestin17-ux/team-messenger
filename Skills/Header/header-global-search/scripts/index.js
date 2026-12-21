/**
 * header-global-search — the search box in the header, with its `/` hotkey.
 *
 * Source: Company Work Dashboard v3.4-22 — `searchInput()`, the `/` keydown handler
 * (app.js L4876) and the per-module `q` filters inside each render function.
 *
 * The source filters each module separately. This kit keeps that behaviour available
 * (`filter()`) and adds the thing the source has to repeat in seven places: one scorer and
 * one index, so every module searches by the same rules.
 */

/** Field weights. Deliberately coarse — an id match must beat a body match outright. */
export const DEFAULT_WEIGHTS = { id: 100, title: 40, name: 40, code: 30, category: 12, body: 6, who: 8 };

/** Modules in the order results are grouped. Matches the sidebar order. */
export const DEFAULT_MODULES = ['tasks', 'calendar', 'timetable', 'daily', 'assign', 'perf'];

const norm = (s) => String(s ?? '').toLowerCase().normalize('NFC').trim();
const tokens = (q) => norm(q).split(/\s+/).filter(Boolean);

/**
 * Score one record against the tokens. Returns 0 when any token is unmatched: a two-word
 * query is an AND, which is what people expect from "eric thumbnail".
 */
export function scoreRecord(fields, toks, weights = DEFAULT_WEIGHTS) {
  if (!toks.length) return 0;
  let total = 0;
  for (const tok of toks) {
    let best = 0;
    for (const [field, raw] of Object.entries(fields)) {
      const value = norm(raw);
      if (!value) continue;
      const w = weights[field] ?? weights.body;
      let hit = 0;
      if (value === tok) hit = w * 3;                       // exact field
      else if (value.startsWith(tok)) hit = w * 2;          // prefix — what typing feels like
      else if (value.includes(tok)) hit = w;                // anywhere
      else if (field === 'id' && tok.length >= 3 && norm(raw).replace(/[^a-z0-9]/g, '').includes(tok.replace(/[^a-z0-9]/g, ''))) {
        hit = w;                                            // "60928 XA" found by "60928xa"
      }
      if (hit > best) best = hit;
    }
    if (!best) return 0;                                    // AND semantics
    total += best;
  }
  return total;
}

/**
 * @param {object} opts
 * @param {()=>Array<{module:string,rows:object[],map:(row)=>object}>} opts.sources
 *        `map` returns `{ id, title, fields, go }` — `fields` is what gets scored.
 * @param {object} [opts.weights]
 * @param {number} [opts.limit=30]      Total results.
 * @param {number} [opts.perModule=8]   Results per module, so one busy module cannot fill the list.
 * @param {number} [opts.minLength=1]
 */
export function createGlobalSearch(opts = {}) {
  const sources = opts.sources || (() => []);
  const weights = { ...DEFAULT_WEIGHTS, ...(opts.weights || {}) };
  const limit = opts.limit ?? 30;
  const perModule = opts.perModule ?? 8;
  const minLength = opts.minLength ?? 1;

  function search(query) {
    const toks = tokens(query);
    if (!toks.length || norm(query).length < minLength) return [];
    const groups = [];
    for (const src of sources()) {
      const hits = [];
      for (const row of src.rows || []) {
        const item = src.map ? src.map(row) : row;
        if (!item) continue;
        const score = scoreRecord(item.fields || {}, toks, weights);
        if (score > 0) hits.push({ ...item, module: src.module, score });
      }
      hits.sort((a, b) => b.score - a.score || String(a.title).localeCompare(String(b.title)));
      groups.push({ module: src.module, total: hits.length, items: hits.slice(0, perModule) });
    }
    return groups.filter((g) => g.total > 0);
  }

  return {
    search,
    /** Flat, cross-module, best first — for a single-list dropdown. */
    flat(query) {
      return search(query).flatMap((g) => g.items)
        .sort((a, b) => b.score - a.score).slice(0, limit);
    },
    /** The source's behaviour: filter one module's rows in place. */
    filter(rows, query, map) {
      const toks = tokens(query);
      if (!toks.length) return rows;
      return rows.filter((r) => scoreRecord((map ? map(r) : r).fields || {}, toks, weights) > 0);
    },
    /** `<mark>` the matched runs. Escapes first — a task title is user input. */
    highlight(text, query) {
      const toks = tokens(query).sort((a, b) => b.length - a.length);
      let out = escapeHtml(text);
      for (const tok of toks) {
        const re = new RegExp(`(${tok.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
        out = out.replace(re, '<mark>$1</mark>');
      }
      return out;
    },
    tokens,
  };
}

/**
 * The `/` hotkey. Focus the box unless the user is typing somewhere — the one detail that
 * makes or breaks this: without the guard, `/` in a task body jumps focus to the header.
 *
 * @returns {() => void} unbind
 */
export function bindSearchHotkey({ input, doc, key = '/', isSignedIn = () => true, onEscape } = {}) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!d) return () => {};
  const handler = (e) => {
    if (e.key === 'Escape' && onEscape) { onEscape(e); return; }
    if (e.key !== key || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!isSignedIn()) return;
    const el = d.activeElement;
    const tag = el && el.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (el && el.isContentEditable)) return;
    const box = typeof input === 'function' ? input() : input;
    if (!box) return;
    e.preventDefault();
    box.focus();
    if (box.select) box.select();
  };
  d.addEventListener('keydown', handler);
  return () => d.removeEventListener('keydown', handler);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
