/**
 * setting-daily-slots — Settings › Daily report items: the boxes a staff member fills in
 * each day, renamed, reordered, added and removed by an admin.
 *
 * Source: Company Work Dashboard v3.4-22 — `SLOT_DEFAULTS`, `SLOT_ICONS`,
 * `SLOT_CLASSES`, `slotSeed()`, `ensureSlotsSeeded()`, `slotList()`, `slotOrder()`,
 * `slotDef()`, the `SLOTS` Proxy, `setSlots()`, `slotEdit()`, `slotDel()`,
 * `slotDelSelected()`, `slotDelAll()`, `slotRestore()`.
 *
 * The one design choice worth copying: a slot has a **stable key** and an editable label.
 * Renaming "Before lunch" to "After lunch" then costs nothing — no migration, no orphaned
 * reports — because every stored report references `slot: 'lunch'`, never the words.
 * Compare `setting-team-roles`, where the stored value *is* the label and a rename has to
 * migrate records.
 */

/** The three shipped boxes. `due` is the hour by which it should be filed. */
export const SLOT_DEFAULTS = [
  { key: 'start', icon: '🌅', cls: 'sl-start', due: 10 },
  { key: 'lunch', icon: '🍚', cls: 'sl-lunch', due: 14 },
  { key: 'end',   icon: '🌙', cls: 'sl-end',   due: 18 },
];
export const SLOT_ICONS = ['🌅', '🍚', '🌙', '☀️', '📝', '✅', '📌', '🕘', '🚚', '📞', '🧾', '🛠️'];
export const SLOT_CLASSES = ['sl-start', 'sl-lunch', 'sl-end', 'sl-4', 'sl-5', 'sl-6'];
const KEY_RE = /^[a-z][a-z0-9_-]{0,23}$/;
const clone = (a) => JSON.parse(JSON.stringify(a ?? []));

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   Settings holding `DAILY_SLOTS`.
 * @param {(key)=>string} [opts.t]     `slots.<key>.label` / `.hint` for the shipped three.
 * @param {()=>object[]} [opts.reports] Filed reports, to count usage before a delete.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit] Admin only in the source.
 */
export function createDailySlots(opts = {}) {
  const config = opts.config || (() => ({}));
  const t = opts.t || ((k) => k);
  const reports = opts.reports || (() => []);
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => true);
  const audit = opts.audit || (() => {});

  /** Translated shipped defaults — the read-only list used until something is stored. */
  const seedList = () => SLOT_DEFAULTS.map((d) => ({
    key: d.key, label: t(`slots.${d.key}.label`) || d.key, hint: t(`slots.${d.key}.hint`) || '',
    icon: d.icon, cls: d.cls, due: d.due,
  }));

  const stored = () => {
    const a = config().DAILY_SLOTS;
    return Array.isArray(a) && a.length ? a : null;
  };
  /** Not seeded? Return the defaults **without** touching config — the source is explicit
   *  about this: reading must never write. */
  const list = () => stored() || seedList();

  /** Normalised view of one slot, with every default filled in. */
  function def(key) {
    const all = list();
    const i = all.findIndex((s) => s.key === key);
    if (i < 0) return undefined;
    const s = all[i];
    return {
      n: i + 1, key: s.key, icon: s.icon || '📝',
      cls: s.cls || SLOT_CLASSES[i % SLOT_CLASSES.length],
      label: s.label || s.key, hint: s.hint || '',
      // A row saved before `due` existed defaults to 18, as the source does. An explicit
      // null is different: it means "no reminder", and must survive the normalisation.
      due: 'due' in s ? (s.due === null ? null : Number(s.due)) : 18,
    };
  }

  const api = {
    list, def, seeded: () => stored() !== null,
    order: () => list().map((s) => s.key),
    all: () => list().map((s) => def(s.key)),
    label: (key) => def(key)?.label || key,
    /** Reports reference the key; an unknown key must still render, not vanish. */
    labelOrKey: (key) => def(key)?.label || String(key || ''),

    usage() {
      return reports().reduce((m, r) => { if (r?.slot) m[r.slot] = (m[r.slot] || 0) + 1; return m; }, {});
    },
    rows() {
      const used = api.usage();
      return api.all().map((s) => ({ ...s, inUse: used[s.key] || 0, shipped: SLOT_DEFAULTS.some((d) => d.key === s.key) }));
    },

    /** Which boxes this person still owes today, given the hour. */
    missing(filedKeys, hour) {
      return api.all().filter((s) => s.due != null && hour >= s.due && !filedKeys.includes(s.key));
    },

    validate(draft, { isNew = false } = {}) {
      const errors = [];
      const key = String(draft.key || '').trim().toLowerCase();
      if (!key) errors.push({ field: 'key', code: 'required' });
      else if (!KEY_RE.test(key)) errors.push({ field: 'key', code: 'format' });
      else if (isNew && list().some((s) => s.key === key)) errors.push({ field: 'key', code: 'duplicate' });
      if (!String(draft.label || '').trim()) errors.push({ field: 'label', code: 'required' });
      if (draft.due != null && draft.due !== '') {
        const n = Number(draft.due);
        if (!Number.isInteger(n) || n < 0 || n > 23) errors.push({ field: 'due', code: 'hour' });
      }
      return { ok: errors.length === 0, errors, key };
    },

    /** Any edit materialises the list first, exactly like the team list. */
    async seed() {
      if (api.seeded()) return list();
      const next = seedList();
      await write(next, 'seed');
      return next;
    },

    async upsert(draft) {
      const key = String(draft.key || '').trim().toLowerCase();
      const isNew = !list().some((s) => s.key === key);
      const v = api.validate(draft, { isNew });
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      await api.seed();
      const next = clone(list());
      const i = next.findIndex((s) => s.key === v.key);
      const row = {
        key: v.key,
        label: String(draft.label).trim(),
        hint: String(draft.hint || '').trim(),
        icon: draft.icon || SLOT_ICONS[next.length % SLOT_ICONS.length],
        cls: draft.cls || SLOT_CLASSES[(i < 0 ? next.length : i) % SLOT_CLASSES.length],
        due: draft.due === '' || draft.due == null ? null : Number(draft.due),
      };
      if (i < 0) next.push(row); else next[i] = { ...next[i], ...row };
      await write(next, `${i < 0 ? 'add' : 'edit'}:${v.key}`);
      return { ok: true, slot: def(v.key), created: i < 0 };
    },

    /**
     * Removing a slot never touches the reports already filed under it — they keep their
     * key and still render through `labelOrKey()`. The count is reported so the admin
     * knows what will drop out of the daily grid.
     */
    async remove(keys, { force = false } = {}) {
      const want = (Array.isArray(keys) ? keys : [keys]).filter(Boolean);
      if (!want.length) return { ok: false, reason: 'empty' };
      await api.seed();
      const next = clone(list()).filter((s) => !want.includes(s.key));
      if (!next.length && !force) return { ok: false, reason: 'lastOne' };
      const used = api.usage();
      const filed = want.reduce((a, k) => a + (used[k] || 0), 0);
      if (filed && !force) return { ok: false, reason: 'inUse', count: filed, keys: want };
      await write(next, `remove:${want.join(',')}`);
      return { ok: true, removed: want, filed };
    },

    async move(index, delta) {
      await api.seed();
      const next = clone(list());
      const j = index + delta;
      if (index < 0 || index >= next.length || j < 0 || j >= next.length) return { ok: false, reason: 'range' };
      [next[index], next[j]] = [next[j], next[index]];
      await write(next, 'reorder');
      return { ok: true, order: next.map((s) => s.key) };
    },

    /** Put the three shipped boxes back, keeping anything custom. */
    async restoreDefaults() {
      await api.seed();
      const next = clone(list());
      for (const d of seedList()) if (!next.some((s) => s.key === d.key)) next.push(d);
      await write(next, 'restore');
      return { ok: true, order: next.map((s) => s.key) };
    },
    icons: () => SLOT_ICONS.slice(),
  };

  async function write(next, label) {
    if (!canEdit()) throw Object.assign(new Error('forbidden'), { reason: 'forbidden' });
    await save({ DAILY_SLOTS: next });
    config().DAILY_SLOTS = next;
    audit({ action: 'update', module: 'settings', targetId: 'daily-slots', after: label });
  }

  return api;
}
