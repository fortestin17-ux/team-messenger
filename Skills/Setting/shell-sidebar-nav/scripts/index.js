/**
 * shell-sidebar-nav — the module registry behind the sidebar, the permissions gate,
 * the routing and the version badge.
 *
 * Source: Company Work Dashboard v3.4-22 — `const MODULES` (app.js L3595),
 * `menuOrder()`, `moduleLabel()`, `moduleBaseLabel()`, `menuVisible()`, `renderNav()`,
 * `go()`, `paintVersion()`.
 *
 * One registry is the single source of truth for the sidebar, the permission matrix and
 * the router. Adding a module means adding one entry — not touching three lists that then
 * drift apart (which is exactly what the comment on `const MODULES` warns about).
 */

/** The shipped registry. `key` is also the permission key and the route. */
export const DEFAULT_MODULES = {
  calendar:  { icon: '🗓', label: 'Work Calendar',    order: 1 },
  timetable: { icon: '⏱', label: 'Work Timetable',   order: 2 },
  daily:     { icon: '📝', label: 'Daily Report',     order: 3 },
  tasks:     { icon: '📋', label: 'Task History',     order: 4 },
  assign:    { icon: '🎯', label: 'Task Assignment',  order: 5 },
  perf:      { icon: '📈', label: 'Performance Index', order: 6 },
  settings:  { icon: '⚙️', label: 'Settings',         order: 7, adminOnly: true },
};

/** Modules that hold records. `settings` and `perf` are derived, not stored. */
export const DATA_MODULES = ['calendar', 'timetable', 'daily', 'tasks', 'assign'];
export const ACTIONS = ['read', 'create', 'update', 'delete'];

/**
 * @param {object} [opts]
 * @param {object} [opts.modules]      Registry; defaults to DEFAULT_MODULES.
 * @param {()=>object} [opts.config]   `{ MENU_ORDER, MENU_LABELS, MENUS }`.
 * @param {()=>object} [opts.user]     `{ role, grants, active }`.
 * @param {(user,key,action)=>boolean} [opts.can]  Grant check — see `auth-role-guard`.
 * @param {(key)=>string} [opts.t]     Label lookup for the shipped names.
 * @param {(key)=>number} [opts.badge] Unread count per module.
 * @param {string} [opts.version]
 */
export function createNav(opts = {}) {
  const modules = opts.modules || DEFAULT_MODULES;
  const config = opts.config || (() => ({}));
  const user = opts.user || (() => null);
  const t = opts.t || ((k) => k);
  const badge = opts.badge || (() => 0);
  const can = opts.can || defaultCan;

  const keys = () => Object.keys(modules);

  /** Shipped name, ignoring any admin rename — used by the Settings editor. */
  const baseLabel = (key) => t(`nav.${key}`) || modules[key]?.label || key;

  /** What the sidebar shows: an admin rename wins over the shipped name. */
  const label = (key) => {
    const custom = (config().MENU_LABELS || {})[key];
    return (custom && String(custom).trim()) || baseLabel(key);
  };

  /**
   * Saved order first, then anything the registry has gained since — so shipping a new
   * module never hides it behind a stale saved order, and never silently reorders the
   * admin's arrangement either.
   */
  function order() {
    const saved = (config().MENU_ORDER || []).filter((k) => modules[k]);
    const rest = keys()
      .filter((k) => !saved.includes(k))
      .sort((a, b) => (modules[a].order ?? 99) - (modules[b].order ?? 99));
    return saved.concat(rest);
  }

  /**
   * Visibility, in the source's order of precedence:
   *   1. `adminOnly` (settings also opens for a manager)
   *   2. the master on/off switch — an admin still sees a switched-off module
   *   3. the role's read grant — settings is exempt, it has its own gate
   */
  function visible(key) {
    const u = user();
    const m = modules[key];
    if (!u || !m) return false;
    if (m.adminOnly && u.role !== 'admin' && !(key === 'settings' && u.role === 'manager')) return false;
    if ((config().MENUS || {})[key] === false && u.role !== 'admin') return false;
    if (u.role !== 'admin' && key !== 'settings' && !can(u, key, 'read')) return false;
    return true;
  }

  function items(current) {
    return order().filter(visible).map((key) => ({
      key,
      label: label(key),
      icon: modules[key].icon || '',
      href: `#${key}`,
      active: key === current,
      badge: badge(key) || 0,
    }));
  }

  return {
    modules: () => modules,
    keys,
    dataModules: () => keys().filter((k) => (modules[k].data ?? DATA_MODULES.includes(k))),
    order, visible, label, baseLabel, items,

    /** First module this user may open — where `go()` lands after sign-in. */
    landing() { return order().find(visible) || null; },

    /** Route guard. Returns the key to render, or the landing module, or null. */
    resolve(key) {
      if (key && visible(key)) return key;
      return this.landing();
    },

    html({ current, onPick = 'go', className = 'nav' } = {}) {
      return `<nav class="${className}">` + items(current).map((it) =>
        `<a class="nav-item${it.active ? ' on' : ''}" href="${it.href}"`
        + ` ${it.active ? 'aria-current="page"' : ''}`
        + ` onclick="event.preventDefault();${onPick}('${it.key}')">`
        + `<span class="nav-icon" aria-hidden="true">${it.icon}</span>`
        + `<span class="nav-label">${escapeHtml(it.label)}</span>`
        + (it.badge ? `<span class="nav-badge">${it.badge > 99 ? '99+' : it.badge}</span>` : '')
        + '</a>').join('') + '</nav>';
    },

    /** `v3.4-22` — shown at the foot of the rail. */
    versionLabel: () => (opts.version ? `v${String(opts.version).replace(/^v/, '')}` : ''),
  };
}

/** Mirrors `auth-role-guard`: admin and `'*'` pass everything; a manager who can open a
 *  module gets full CRUD inside it. */
function defaultCan(u, moduleKey, action) {
  if (!u || u.active === false) return false;
  if (u.role === 'admin' || u.grants === '*') return true;
  const g = (u.grants || {})[moduleKey] || [];
  if (u.role === 'manager') return g.length > 0;
  return action === 'read' ? g.length > 0 : g.includes(action);
}

export function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
