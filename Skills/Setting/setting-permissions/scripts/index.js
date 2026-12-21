/**
 * setting-permissions — Settings › Permissions: a role × module × action matrix.
 *
 * Source: Company Work Dashboard v3.4-22 — `permModules()`, `roleGrantsAll()`,
 * `roleGrants()`, `roleCan()`, `roleIsMaster()`, `applyRoleGrantsTo()`, `setPerm()`
 * and the `settings.perm.roleDesc` note that per-account overrides were retired.
 *
 * The decision that shapes everything: **permissions are per role, not per person.**
 * Per-account overrides were removed in v3.4-4 because a stale "hide" left on one account
 * silently masked a grant the role had — an access bug nobody could find by looking at
 * the role. One row per role is the whole truth.
 */

export const ACTIONS = ['read', 'create', 'update', 'delete'];
/** Roles the matrix edits. `admin` is not here: admin is always `'*'`. */
export const PERM_ROLES = ['manager', 'employee'];

const WRITE_ACTIONS = ['create', 'update', 'delete'];
const clone = (o) => JSON.parse(JSON.stringify(o ?? {}));

/** The runtime check. Keep this identical to the server's — see reference/rls.md. */
export function can(user, moduleKey, action) {
  if (!user || user.active === false) return false;
  if (user.role === 'admin' || user.grants === '*') return true;
  const g = (user.grants || {})[moduleKey] || [];
  // A manager who can open a module gets full CRUD inside it (v3.4-13), mirroring
  // private.can() in migration 20261013000000_manager_menu_crud.sql.
  if (user.role === 'manager') return g.length > 0;
  return action === 'read' ? g.length > 0 : g.includes(action);
}

/**
 * @param {object} opts
 * @param {string[]} opts.modules     Modules the matrix covers.
 * @param {()=>object} opts.config    Settings holding `ROLE_GRANTS`.
 * @param {()=>object[]} [opts.users] For the "derive from today" fallback and member counts.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(users)=>Promise<void>} [opts.saveUsers]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit] Admin only.
 */
export function createPermissionMatrix(opts = {}) {
  const modules = opts.modules || [];
  const config = opts.config || (() => ({}));
  const users = opts.users || (() => []);
  const save = opts.save || (async () => {});
  const saveUsers = opts.saveUsers || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);
  const roles = opts.roles || PERM_ROLES;

  const storedAll = () => {
    const g = config().ROLE_GRANTS;
    return g && typeof g === 'object' ? g : {};
  };

  /**
   * No saved row for a role? Derive it from what that role's accounts can do **today**,
   * taking only what EVERY member already has. Nobody loses access the moment the feature
   * is switched on — and with no members, the role starts empty rather than wide open.
   */
  function derive(role) {
    const members = users().filter((u) => u.role === role);
    const out = {};
    for (const m of modules) {
      const acts = ACTIONS.filter((a) => members.length > 0 && members.every((u) => can(u, m, a)));
      if (acts.length) out[m] = acts;
    }
    return out;
  }

  const grantsOf = (role) => {
    const saved = storedAll()[role];
    return saved && typeof saved === 'object' ? clone(saved) : derive(role);
  };

  let draft = Object.fromEntries(roles.map((r) => [r, grantsOf(r)]));

  const roleCan = (role, m, a) => {
    const g = draft[role]?.[m] || [];
    return a === 'read' ? g.length > 0 : g.includes(a);
  };
  const isMaster = (role, m) => WRITE_ACTIONS.every((a) => roleCan(role, m, a));

  const api = {
    roles: () => roles.slice(), modules: () => modules.slice(), actions: () => ACTIONS.slice(),
    reset() { draft = Object.fromEntries(roles.map((r) => [r, grantsOf(r)])); return api.table(); },
    get draft() { return clone(draft); },
    roleCan, isMaster,
    members: (role) => users().filter((u) => u.role === role),

    /**
     * Ticking any write implies read — a user who may edit but not see is a broken state
     * the UI cannot represent. Unticking read clears the whole row.
     */
    set(role, moduleKey, action, on) {
      if (!roles.includes(role) || !modules.includes(moduleKey) || !ACTIONS.includes(action)) {
        return { ok: false, reason: 'unknown' };
      }
      const row = new Set(draft[role]?.[moduleKey] || []);
      if (on) { row.add(action); if (action !== 'read') row.add('read'); }
      else if (action === 'read') row.clear();
      else row.delete(action);
      const next = ACTIONS.filter((a) => row.has(a));
      draft = { ...draft, [role]: { ...(draft[role] || {}) } };
      if (next.length) draft[role][moduleKey] = next; else delete draft[role][moduleKey];
      return { ok: true, row: next };
    },
    setAll(role, on) {
      for (const m of modules) for (const a of ACTIONS) api.set(role, m, a, on);
      return api.rows(role);
    },
    setModule(role, moduleKey, on) {
      for (const a of ACTIONS) api.set(role, moduleKey, a, on);
      return draft[role]?.[moduleKey] || [];
    },

    rows(role) {
      return modules.map((m) => ({
        module: m,
        checks: Object.fromEntries(ACTIONS.map((a) => [a, roleCan(role, m, a)])),
        /** What the role effectively is for this module, as the matrix's last column. */
        result: isMaster(role, m) ? 'master' : (roleCan(role, m, 'read') ? 'reader' : 'hidden'),
      }));
    },
    table: () => roles.map((role) => ({ role, members: api.members(role).length, rows: api.rows(role) })),

    /** Push a role's grants onto one account. Admin is always `'*'`. */
    applyTo(user) {
      if (!user) return false;
      if (user.role === 'admin') {
        if (user.grants !== '*') { user.grants = '*'; return true; }
        return false;
      }
      const want = draft[user.role] || {};
      const norm = (g) => JSON.stringify(modules.map((m) => [m, ((g && g[m]) || []).slice().sort()]));
      const next = {};
      for (const m of modules) { const a = (want[m] || []).slice(); if (a.length) next[m] = a; }
      if (norm(user.grants === '*' ? {} : user.grants) === norm(next)) return false;
      user.grants = next;
      user.updatedAt = new Date().toISOString();
      return true;
    },

    async commit() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const patch = { ROLE_GRANTS: clone(draft) };
      await save(patch);
      config().ROLE_GRANTS = patch.ROLE_GRANTS;
      // Accounts must be re-stamped, or a signed-in session keeps its old grants until
      // its next sign-in — and the matrix and the account disagree in the meantime.
      const changed = users().filter((u) => api.applyTo(u));
      if (changed.length) await saveUsers(changed);
      audit({ action: 'update', module: 'settings', targetId: 'permissions',
        after: roles.map((r) => `${r}:${summarise(draft[r])}`).join(' | ') });
      return { ok: true, patch, updated: changed.length };
    },

    readDraft: () => clone(draft),
    baseline: () => Object.fromEntries(roles.map((r) => [r, grantsOf(r)])),
  };

  function summarise(g) {
    return modules.filter((m) => (g?.[m] || []).length)
      .map((m) => `${m}=${(g[m] || []).map((a) => a[0]).join('')}`).join(',') || 'none';
  }

  return api;
}
