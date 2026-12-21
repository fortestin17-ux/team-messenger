/**
 * setting-sidebar-menu — Settings › Sidebar control: reorder with ▲▼, rename, hide.
 *
 * Source: Company Work Dashboard v3.4-22 — `sbmInit()`, `sbmMove()`, `sbmToggle()`,
 * `sbmRename()`, `sbmRenameOk()`, `sbmReset()`, `sbmSave()`, `sbmRows()`.
 *
 * It edits a draft and writes three keys at once — `MENU_ORDER`, `MENU_LABELS`, `MENUS`.
 * A draft matters here because reordering is many small steps: without one, every ▲ is a
 * network write, and a half-finished arrangement is already live for everyone else.
 */

const clone = (o) => JSON.parse(JSON.stringify(o ?? {}));

/**
 * @param {object} opts
 * @param {object} opts.modules        The registry — see `shell-sidebar-nav`.
 * @param {()=>object} opts.config     `MENU_ORDER`, `MENU_LABELS`, `MENUS`.
 * @param {(key)=>string} [opts.baseLabel]  Shipped name, ignoring any rename.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit] Admin only in the source.
 */
export function createSidebarMenuEditor(opts = {}) {
  const modules = opts.modules || {};
  const config = opts.config || (() => ({}));
  const baseLabel = opts.baseLabel || ((k) => modules[k]?.label || k);
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);

  const keys = () => Object.keys(modules);
  let draft = init();

  /** Saved order first, then anything the registry has gained — same rule as the nav. */
  function savedOrder() {
    const cfg = config();
    const saved = (cfg.MENU_ORDER || []).filter((k) => modules[k]);
    return saved.concat(keys().filter((k) => !saved.includes(k)));
  }

  function init() {
    const cfg = config();
    return {
      order: savedOrder(),
      labels: clone(cfg.MENU_LABELS),
      on: Object.fromEntries(keys().map((k) => [k, (cfg.MENUS || {})[k] !== false])),
    };
  }

  const api = {
    reset() { draft = init(); return api.rows(); },
    /** Back to shipped defaults — registry order, no renames, everything visible. */
    resetToDefaults() {
      draft = { order: keys(), labels: {}, on: Object.fromEntries(keys().map((k) => [k, true])) };
      return api.rows();
    },

    /** Swap with the neighbour. Out of range is a no-op, so ▲ on row 0 does nothing. */
    move(index, delta) {
      const j = index + delta;
      if (index < 0 || index >= draft.order.length || j < 0 || j >= draft.order.length) return false;
      const t = draft.order[index];
      draft.order[index] = draft.order[j];
      draft.order[j] = t;
      return true;
    },
    moveTo(key, index) {
      const from = draft.order.indexOf(key);
      if (from < 0 || index < 0 || index >= draft.order.length) return false;
      draft.order.splice(index, 0, draft.order.splice(from, 1)[0]);
      return true;
    },

    /** An admin-only module cannot be hidden: it is the only route back to this screen. */
    toggle(key) {
      if (!modules[key] || modules[key].adminOnly) return { ok: false, reason: 'adminOnly' };
      draft.on[key] = !draft.on[key];
      return { ok: true, on: draft.on[key] };
    },
    setVisible(key, on) {
      if (!modules[key] || modules[key].adminOnly) return { ok: false, reason: 'adminOnly' };
      draft.on[key] = !!on;
      return { ok: true, on: draft.on[key] };
    },

    /** Blank or identical to the shipped name clears the rename, it does not store `''`. */
    rename(key, label) {
      if (!modules[key]) return false;
      const v = String(label ?? '').trim();
      if (!v || v === baseLabel(key)) delete draft.labels[key];
      else draft.labels[key] = v;
      return true;
    },

    rows() {
      const last = draft.order.length - 1;
      return draft.order.map((key, i) => ({
        key, index: i,
        icon: modules[key]?.icon || '',
        base: baseLabel(key),
        label: draft.labels[key] || baseLabel(key),
        renamed: !!draft.labels[key],
        visible: draft.on[key] !== false,
        adminOnly: !!modules[key]?.adminOnly,
        canMoveUp: i > 0,
        canMoveDown: i < last,
      }));
    },

    get draft() { return clone(draft); },
    /** For `platform-dirty-guard`. */
    readDraft: () => clone(draft),
    baseline: () => init(),

    async commit() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const cfg = config();
      const menus = { ...(cfg.MENUS || {}) };
      for (const k of keys()) if (!modules[k].adminOnly) menus[k] = !!draft.on[k];
      const patch = { MENU_ORDER: draft.order.slice(), MENU_LABELS: clone(draft.labels), MENUS: menus };
      await save(patch);
      Object.assign(cfg, patch);
      audit({ action: 'update', module: 'settings', targetId: 'sidebar', after: patch.MENU_ORDER.join(',') });
      draft = init();
      return { ok: true, patch };
    },
  };
  return api;
}
