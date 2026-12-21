/**
 * setting-change-log — Settings › Change history: the audit trail viewer.
 *
 * Source: Company Work Dashboard v3.4-22 — `setLog()`, `logRows()`, `logSelected()`,
 * `logPick()`, `logPickAll()`, `logDelSelected()`, `logDelAll()`, `openLog()`,
 * `exportLog()`.
 *
 * This is the *viewer*. `data-audit-log` is the writer and the storage. They are separate
 * on purpose: an append-only trail should be writable from everywhere and readable from
 * one screen, with the filtering, the diff rendering and the export living here.
 */

export const ACTIONS = ['create', 'update', 'delete', 'stage', 'login', 'denied', 'import', 'restore'];
/** Rows a reader should notice. Rendered with emphasis. */
export const NOTABLE = new Set(['delete', 'denied', 'import', 'restore']);

const lower = (v) => String(v ?? '').toLowerCase();

/** `{a: 1, b: 2}` vs `{a: 1, b: 3}` → `[{field:'b', before:2, after:3}]`. */
export function diffFields(before, after) {
  const a = before && typeof before === 'object' ? before : {};
  const b = after && typeof after === 'object' ? after : {};
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
  const out = [];
  for (const field of keys) {
    const x = a[field]; const y = b[field];
    if (JSON.stringify(x ?? null) === JSON.stringify(y ?? null)) continue;
    out.push({ field, before: x, after: y });
  }
  return out;
}

/** One line for a list row. Long values are cut — the detail view has the full value. */
export function summarise(entry, { max = 70 } = {}) {
  if (entry.label) return String(entry.label).slice(0, max);
  const d = diffFields(entry.before, entry.after);
  if (d.length) return d.map((f) => `${f.field}: ${short(f.before)} → ${short(f.after)}`).join(' · ').slice(0, max);
  if (entry.after != null && typeof entry.after !== 'object') return String(entry.after).slice(0, max);
  return '';
  function short(v) {
    if (v == null) return '—';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return s.length > 24 ? `${s.slice(0, 24)}…` : s;
  }
}

/**
 * @param {object} [opts]
 * @param {()=>object[]} [opts.entries]  Newest-first or not; the viewer sorts.
 * @param {(ids)=>Promise<void>} [opts.remove]
 * @param {()=>Promise<void>} [opts.clear]
 * @param {()=>boolean} [opts.canDelete]  Admin only in the source.
 * @param {(code)=>string} [opts.t]
 * @param {number} [opts.pageSize]
 */
export function createChangeLog(opts = {}) {
  const entries = opts.entries || (() => []);
  const removeFn = opts.remove || (async () => {});
  const clearFn = opts.clear || (async () => {});
  const canDelete = opts.canDelete || (() => false);
  const pageSize = opts.pageSize ?? 50;

  let selection = new Set();

  /** Newest first. A stable tiebreak on id, so paging cannot repeat or skip a row. */
  const sorted = () => entries().slice().sort((x, y) =>
    String(y.at || '').localeCompare(String(x.at || '')) || String(y.id || '').localeCompare(String(x.id || '')));

  function filter({ query = '', action = '', module = '', actor = '', from = '', to = '' } = {}) {
    const q = lower(query).trim();
    return sorted().filter((e) => {
      if (action && e.action !== action) return false;
      if (module && e.module !== module) return false;
      if (actor && lower(e.actorName || e.actor) !== lower(actor)) return false;
      if (from && String(e.at || '') < from) return false;
      // `to` is a date: compare against the end of that day, or a same-day filter is empty.
      if (to && String(e.at || '') > `${to}T23:59:59.999Z`) return false;
      if (!q) return true;
      return [e.action, e.module, e.targetId, e.label, e.actorName, e.actor, summarise(e)]
        .some((v) => lower(v).includes(q));
    });
  }

  const api = {
    filter,
    /** Page of view-models, plus the counts the toolbar shows. */
    page(filters = {}, { page = 0, size = pageSize } = {}) {
      const rows = filter(filters);
      const start = Math.max(0, page) * size;
      return {
        total: rows.length,
        page, size,
        pages: Math.max(1, Math.ceil(rows.length / size)),
        rows: rows.slice(start, start + size).map((e) => api.view(e)),
      };
    },

    view(entry) {
      const changes = diffFields(entry.before, entry.after);
      return {
        id: entry.id, at: entry.at, action: entry.action, module: entry.module,
        targetId: entry.targetId, actor: entry.actorName || entry.actor || '',
        summary: summarise(entry), changes,
        notable: NOTABLE.has(entry.action),
        selected: selection.has(entry.id),
      };
    },

    /** Distinct values, for the filter dropdowns — built from the data, not hard-coded. */
    facets() {
      const f = { action: new Set(), module: new Set(), actor: new Set() };
      for (const e of entries()) {
        if (e.action) f.action.add(e.action);
        if (e.module) f.module.add(e.module);
        const a = e.actorName || e.actor;
        if (a) f.actor.add(a);
      }
      return { action: [...f.action].sort(), module: [...f.module].sort(), actor: [...f.actor].sort() };
    },

    /* ---- selection ---- */
    toggle(id, on) {
      const next = typeof on === 'boolean' ? on : !selection.has(id);
      if (next) selection.add(id); else selection.delete(id);
      return selection.size;
    },
    selectPage(filters, pageOpts, on = true) {
      for (const r of api.page(filters, pageOpts).rows) api.toggle(r.id, on);
      return selection.size;
    },
    clearSelection() { selection = new Set(); return 0; },
    get selected() { return [...selection]; },
    get selectedCount() { return selection.size; },

    /* ---- export BEFORE delete ---- */
    exportJson(filters = {}) {
      return JSON.stringify({ at: new Date().toISOString(), entries: filter(filters) }, null, 2);
    },
    exportCsv(filters = {}) {
      const head = ['at', 'actor', 'action', 'module', 'targetId', 'summary'];
      const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      return [head.join(','), ...filter(filters).map((e) => {
        const v = api.view(e);
        return [v.at, v.actor, v.action, v.module, v.targetId, v.summary].map(esc).join(',');
      })].join('\n');
    },

    /* ---- deletion ---- */
    async removeSelected() {
      if (!canDelete()) return { ok: false, reason: 'forbidden' };
      const ids = [...selection];
      if (!ids.length) return { ok: false, reason: 'empty' };
      await removeFn(ids);
      selection = new Set();
      return { ok: true, removed: ids.length };
    },
    async clearAll({ confirmed = false } = {}) {
      if (!canDelete()) return { ok: false, reason: 'forbidden' };
      // Deleting the whole trail is the one action with no trail of its own.
      if (!confirmed) return { ok: false, reason: 'needConfirm', total: entries().length };
      const n = entries().length;
      await clearFn();
      selection = new Set();
      return { ok: true, removed: n };
    },
  };
  return api;
}
