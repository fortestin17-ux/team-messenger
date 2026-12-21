/**
 * auth-role-guard — the one function every screen asks before showing a button.
 *
 * Source: Company Work Dashboard v3.4-22 — `can()`, `isMasterOf()`, `roleKeyOf()`,
 * `isAdmin()`, `isManager()`, `isOpsAdmin()`, `isTasksAdmin()`, `menuVisible()`,
 * `applyPermissions()`, `exportAllowed()`, `attachmentsVisible()` (app.js L3856-3890,
 * L5016, L5103).
 *
 * `setting-permissions` is the editor; this is the runtime. They must implement the same
 * rule, and so must the database — see reference/parity.md.
 */

export const ROLES = ['admin', 'manager', 'employee'];
export const ACTIONS = ['read', 'create', 'update', 'delete'];
const WRITE = ['create', 'update', 'delete'];

/**
 * The check.
 *
 *   inactive            → nothing
 *   admin or grants='*' → everything
 *   manager             → any grant on a module ⇒ full CRUD inside it   (v3.4-13)
 *   employee            → read = any grant; write = that exact action
 */
export function can(user, moduleKey, action) {
  if (!user || user.active === false) return false;
  if (user.role === 'admin' || user.grants === '*') return true;
  const g = (user.grants || {})[moduleKey] || [];
  if (user.role === 'manager') return g.length > 0;
  return action === 'read' ? g.length > 0 : g.includes(action);
}

/** Holds every write on a module — "manager-equivalent" for that module. */
export const isMasterOf = (user, moduleKey) => WRITE.every((a) => can(user, moduleKey, a));

/**
 * The role to DISPLAY for this user in this module. An employee with full CRUD on a
 * module shows as "Manager" there, which is what the permission matrix's result column
 * says too — the account-level role and the per-module standing are different things.
 */
export function roleKeyOf(user, moduleKey) {
  if (!user) return '';
  if (user.role === 'admin') return 'admin';
  if (user.role === 'manager') return 'manager';
  return moduleKey && isMasterOf(user, moduleKey) ? 'manager' : 'employee';
}

export const isAdmin = (u) => !!u && u.role === 'admin';
export const isManager = (u) => !!u && u.role === 'manager';
/** Operational staff: admin or manager. The gate for approvals, reports and oversight. */
export const isOpsAdmin = (u) => isAdmin(u) || isManager(u);

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.user]
 * @param {object} [opts.modules]   Registry — for `menuVisible`.
 * @param {()=>object} [opts.config] `MENUS` master switches.
 * @param {(entry)=>void} [opts.audit]
 */
export function createRoleGuard(opts = {}) {
  const userOf = opts.user || (() => null);
  const modules = opts.modules || {};
  const config = opts.config || (() => ({}));
  const audit = opts.audit || (() => {});

  const api = {
    get user() { return userOf(); },
    can: (m, a) => can(userOf(), m, a),
    isMasterOf: (m) => isMasterOf(userOf(), m),
    roleKey: (m) => roleKeyOf(userOf(), m),
    isAdmin: () => isAdmin(userOf()),
    isManager: () => isManager(userOf()),
    isOpsAdmin: () => isOpsAdmin(userOf()),

    /**
     * Follows the *grant*, not the literal role field. A Staff account given full CRUD on
     * Task History must be able to do the tasks-admin actions (backups, bulk ops) — using
     * `isOpsAdmin()` alone silently misses it. The source added this for exactly that bug.
     */
    isModuleAdmin: (m) => isOpsAdmin(userOf()) || isMasterOf(userOf(), m),

    /** Exports leave the system, so they are an ops action regardless of module grants. */
    exportAllowed: () => isOpsAdmin(userOf()),
    /** Attachments on other people's task history stay hidden from staff. */
    attachmentsVisible: () => isOpsAdmin(userOf()),

    /** Same three-step gate as `shell-sidebar-nav`, kept here so a headless check matches. */
    menuVisible(key) {
      const u = userOf();
      const m = modules[key];
      if (!u || !m) return false;
      if (m.adminOnly && u.role !== 'admin' && !(key === 'settings' && u.role === 'manager')) return false;
      if ((config().MENUS || {})[key] === false && u.role !== 'admin') return false;
      if (u.role !== 'admin' && key !== 'settings' && !can(u, key, 'read')) return false;
      return true;
    },

    /**
     * Guard an action. A refusal is recorded: a run of `denied` on one module is almost
     * always a permission that needs granting, and it is the only trace that someone tried.
     */
    require(moduleKey, action, { targetId = '', label = '' } = {}) {
      if (can(userOf(), moduleKey, action)) return { ok: true };
      audit({ action: 'denied', module: moduleKey, targetId, label: label || action });
      return { ok: false, reason: 'forbidden', moduleKey, action };
    },

    /**
     * Mark a rendered tree. Elements carrying `data-perm="module:action"` are disabled and
     * dimmed rather than removed — a missing button is a mystery, a disabled one with a
     * title is an answer.
     */
    applyTo(root, { title = 'You do not have permission.' } = {}) {
      if (!root?.querySelectorAll) return 0;
      let n = 0;
      for (const el of root.querySelectorAll('[data-perm]')) {
        const [m, a = 'read'] = String(el.getAttribute('data-perm')).split(':');
        if (can(userOf(), m, a)) continue;
        el.setAttribute('disabled', 'disabled');
        el.setAttribute('aria-disabled', 'true');
        el.setAttribute('title', title);
        el.classList?.add('no-perm');
        n += 1;
      }
      return n;
    },

    /** Everything this user may do, for a debug panel or a support answer. */
    summary(moduleKeys = Object.keys(modules)) {
      const u = userOf();
      return {
        role: u?.role || null, active: u?.active !== false, wildcard: u?.grants === '*',
        modules: Object.fromEntries(moduleKeys.map((m) => [m, {
          actions: ACTIONS.filter((a) => can(u, m, a)),
          master: isMasterOf(u, m), visible: api.menuVisible(m), displayRole: roleKeyOf(u, m),
        }])),
      };
    },
  };
  return api;
}
