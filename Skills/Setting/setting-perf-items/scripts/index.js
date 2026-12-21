/**
 * setting-perf-items — Settings › Rating items: what a task is scored on, and how much
 * each is worth.
 *
 * Source: Company Work Dashboard v3.4-22 — `DEFAULT_CONFIG.PERF_ITEMS`,
 * `PI_DEFAULT_KO`, `piLocal()`, `perfItems()`, `perfMaxTotal()`, `itemPoint()`,
 * `taskScoreDetail()`, `setPerfItem()`, `piEdit/Save/Toggle/Del/Reset`.
 *
 * The idea: scoring is **configuration, not code**. An item is `{id, name, max, auto}`,
 * and `auto` decides who awards the points:
 *   'ontime'   — the system, from the submission time vs the deadline
 *   'approved' — the system, from the final approval
 *   ''         — a person, per task
 * Adding a criterion is a settings edit; the scoring engine never changes.
 */

export const AUTO_RULES = ['', 'ontime', 'approved'];

export const PERF_ITEMS_DEFAULT = [
  { id: 'PI-ontime',  name: 'On-time completion', desc: 'Awarded automatically when submitted before the deadline.', max: 30, auto: 'ontime',   active: true },
  { id: 'PI-quality', name: 'Quality of work',    desc: 'Scored by a manager from the result and how well the goal was met.', max: 50, auto: '',  active: true },
  { id: 'PI-approve', name: 'Approved',           desc: 'Awarded automatically once a manager gives final approval.', max: 20, auto: 'approved', active: true },
];

const clone = (a) => JSON.parse(JSON.stringify(a ?? []));
const ID_RE = /^[A-Za-z][\w-]{0,31}$/;
/** A clockless deadline is the end of its day — see `header-clock`. */
const dueInstant = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) ? `${s}T23:59:59` : s);

/** How many points this item awards for this task. Pure, and the heart of the feature. */
export function itemPoint(task, item) {
  const max = Number(item.max) || 0;
  if (item.auto === 'ontime') {
    return (task.submittedAt && task.due && new Date(task.submittedAt) <= new Date(dueInstant(task.due))) ? max : 0;
  }
  if (item.auto === 'approved') return task.status === 'approved' ? max : 0;
  const v = (task.scores || {})[item.id];
  // Clamped: a manual score typed as 999 must not make a task worth more than its maximum.
  return v == null ? 0 : Math.max(0, Math.min(max, Number(v) || 0));
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]  Settings holding `PERF_ITEMS`.
 * @param {(item)=>object} [opts.localise]  Translate shipped names — see SKILL.md §5.5.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit]  Admin or manager in the source.
 */
export function createPerfItems(opts = {}) {
  const config = opts.config || (() => ({}));
  const localise = opts.localise || ((i) => i);
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => true);
  const audit = opts.audit || (() => {});

  const stored = () => (Array.isArray(config().PERF_ITEMS) ? config().PERF_ITEMS : null);
  const all = () => stored() || clone(PERF_ITEMS_DEFAULT);

  /** Only active items score. An item switched off stops counting immediately, for every
   *  task, including ones already approved — which is why the total is always recomputed. */
  const items = () => all().filter((i) => i.active !== false).map(localise);
  const maxTotal = () => items().reduce((a, i) => a + (Number(i.max) || 0), 0);

  const api = {
    all, items, maxTotal,
    rows: () => all().map((i, index) => ({ ...localise(i), index, active: i.active !== false })),
    autoRules: () => AUTO_RULES.slice(),

    /** Per-item breakdown plus the percentage the Performance Index uses. */
    detail(task) {
      const list = items();
      const rows = list.map((i) => ({
        item: i,
        point: itemPoint(task, i),
        // A manual item nobody has scored yet is PENDING, not zero — the difference is
        // what makes the "unrated" notification possible.
        pending: !i.auto && (task.scores || {})[i.id] == null,
      }));
      const got = rows.reduce((a, r) => a + r.point, 0);
      const max = maxTotal();
      return { rows, got, max, pct: max ? Math.round((got / max) * 100) : 0,
        pending: rows.some((r) => r.pending) };
    },
    score: (task) => api.detail(task).pct,
    /** Items a person must still score on this task. */
    unrated: (task) => items().filter((i) => !i.auto && (task.scores || {})[i.id] == null),

    validate(draft, { isNew = false } = {}) {
      const errors = [];
      const id = String(draft.id || '').trim();
      if (!id) errors.push({ field: 'id', code: 'required' });
      else if (!ID_RE.test(id)) errors.push({ field: 'id', code: 'format' });
      else if (isNew && all().some((i) => i.id === id)) errors.push({ field: 'id', code: 'duplicate' });
      if (!String(draft.name || '').trim()) errors.push({ field: 'name', code: 'required' });
      const max = Number(draft.max);
      if (!Number.isFinite(max) || max <= 0) errors.push({ field: 'max', code: 'positive' });
      else if (!Number.isInteger(max)) errors.push({ field: 'max', code: 'integer' });
      if (draft.auto != null && !AUTO_RULES.includes(draft.auto)) errors.push({ field: 'auto', code: 'unknown' });
      return { ok: errors.length === 0, errors, id };
    },

    async upsert(draft) {
      const id = String(draft.id || '').trim();
      const isNew = !all().some((i) => i.id === id);
      const v = api.validate(draft, { isNew });
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      const next = clone(all());
      const row = { id: v.id, name: String(draft.name).trim(), desc: String(draft.desc || '').trim(),
        max: Number(draft.max), auto: draft.auto || '', active: draft.active !== false };
      const i = next.findIndex((x) => x.id === v.id);
      if (i < 0) next.push(row); else next[i] = { ...next[i], ...row };
      await write(next, `${i < 0 ? 'add' : 'edit'}:${v.id}`);
      return { ok: true, item: row, created: i < 0, maxTotal: maxTotal() };
    },

    /** Switching off keeps the item and any scores stored against it, so it can return. */
    async setActive(id, on) {
      const next = clone(all());
      const i = next.findIndex((x) => x.id === id);
      if (i < 0) return { ok: false, reason: 'missing' };
      next[i].active = !!on;
      await write(next, `${on ? 'enable' : 'disable'}:${id}`);
      return { ok: true, maxTotal: maxTotal() };
    },

    /**
     * Removing an item is destructive in a way switching it off is not: past scores for
     * it stay in the task records but stop being counted, and the maximum changes, so
     * every historical percentage moves.
     */
    async remove(id, { force = false } = {}) {
      const next = clone(all()).filter((x) => x.id !== id);
      if (next.length === all().length) return { ok: false, reason: 'missing' };
      if (!next.some((x) => x.active !== false) && !force) return { ok: false, reason: 'lastActive' };
      if (!force) return { ok: false, reason: 'rescoresHistory', id };
      await write(next, `remove:${id}`);
      return { ok: true, maxTotal: maxTotal() };
    },

    async move(index, delta) {
      const next = clone(all());
      const j = index + delta;
      if (index < 0 || index >= next.length || j < 0 || j >= next.length) return { ok: false, reason: 'range' };
      [next[index], next[j]] = [next[j], next[index]];
      await write(next, 'reorder');
      return { ok: true, order: next.map((x) => x.id) };
    },

    async reset() { await write(clone(PERF_ITEMS_DEFAULT), 'reset'); return { ok: true, maxTotal: maxTotal() }; },

    /** The usual sanity check for a scoring scheme. */
    warnings() {
      const out = [];
      const total = maxTotal();
      if (total !== 100) out.push({ code: 'totalNot100', total });
      if (!items().some((i) => !i.auto)) out.push({ code: 'noManualItem' });
      if (!items().length) out.push({ code: 'noActiveItem' });
      return out;
    },
  };

  async function write(next, label) {
    if (!canEdit()) throw Object.assign(new Error('forbidden'), { reason: 'forbidden' });
    await save({ PERF_ITEMS: next });
    config().PERF_ITEMS = next;
    audit({ action: 'update', module: 'settings', targetId: 'perf-items', after: label });
  }

  return api;
}
