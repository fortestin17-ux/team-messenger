/**
 * setting-staff-master — Settings › Staff master: the people list the whole product
 * refers to by code.
 *
 * Source: Company Work Dashboard v3.4-22 — `CONFIG.EMPLOYEES`, `setEmp()`,
 * `empEdit()`, `empAutoInitial()`, `empSave()`, `empDel()`, `myEmp()`,
 * `linkedAccountOf()`, `pickSign()`, `clearSign()`.
 *
 * Two identities, deliberately separate:
 *   · the **staff record** — code, display name, real name, initial, team, signature;
 *   · the **login account** — an auth user with an email and a role.
 * They are linked by the account's `empCode`. One person can exist as staff with no
 * account (a name on a roster), and an account can exist with no staff record (an admin
 * who does no assigned work). Collapsing them into one row is what makes "delete the
 * staff member" quietly mean "delete the login".
 */

const clone = (o) => JSON.parse(JSON.stringify(o ?? null));
const CODE_RE = /^[A-Z0-9][A-Z0-9_-]{0,15}$/;

/** First letter of the display name, upper-cased. Used in Task IDs — see `module-task-id`. */
export const autoInitial = (name) => String(name || '').trim()[0]?.toUpperCase() || '';

/**
 * @param {object} opts
 * @param {()=>object} opts.config        Settings holding `EMPLOYEES`.
 * @param {()=>object[]} [opts.users]     Auth accounts, each with `empCode`, `role`, `uid`.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>object} [opts.viewer]      The signed-in account.
 * @param {()=>boolean} [opts.isAdmin]
 * @param {()=>boolean} [opts.isManager]
 */
export function createStaffMaster(opts = {}) {
  const config = opts.config || (() => ({}));
  const users = opts.users || (() => []);
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const viewer = opts.viewer || (() => null);
  const isAdmin = opts.isAdmin || (() => false);
  const isManager = opts.isManager || (() => false);

  const all = () => (Array.isArray(config().EMPLOYEES) ? config().EMPLOYEES : []);

  /** The single source of truth for account↔staff: the account's `empCode`. */
  const accountOf = (code) => users().find((u) => u.empCode && u.empCode === code) || null;

  const api = {
    all, accountOf,
    get: (code) => all().find((e) => e.code === code) || null,
    active: () => all().filter((e) => e.active !== false),
    /** The signed-in person's own staff record, or null. */
    mine: () => { const v = viewer(); return v?.empCode ? api.get(v.empCode) : null; },

    name: (code) => api.get(code)?.name || code || '',
    initial: (code) => { const e = api.get(code); return e?.initial || autoInitial(e?.name) || '-'; },

    /** A manager may manage staff, but not the people who outrank them. */
    rows() {
      const limited = !isAdmin() && isManager();
      return all()
        .filter((e) => !limited || !accountOf(e.code) || accountOf(e.code).role === 'employee')
        .map((e, i) => {
          const acc = accountOf(e.code);
          return { ...e, index: i, account: acc ? { id: acc.id, role: acc.role, uid: acc.uid } : null,
            hasSign: !!e.sign, canReorder: !limited };
        });
    },

    validate(draft, { isNew = false } = {}) {
      const errors = [];
      const code = String(draft.code || '').trim().toUpperCase();
      if (!code) errors.push({ field: 'code', code: 'required' });
      else if (!CODE_RE.test(code)) errors.push({ field: 'code', code: 'format' });
      else if (isNew && api.get(code)) errors.push({ field: 'code', code: 'duplicate' });
      if (!String(draft.name || '').trim()) errors.push({ field: 'name', code: 'required' });
      const ini = String(draft.initial || '').trim();
      if (ini.length > 2) errors.push({ field: 'initial', code: 'tooLong' });
      return { ok: errors.length === 0, errors, code };
    },

    async upsert(draft, options = {}) {
      if (!isAdmin() && !isManager()) return { ok: false, reason: 'forbidden' };
      // Normalise first: `  eric  ` is an edit of ERIC, not a new duplicate code.
      const normalised = String(draft.code || '').trim().toUpperCase();
      const isNew = 'isNew' in options ? options.isNew : !api.get(normalised);
      const v = api.validate(draft, { isNew });
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      const list = clone(all());
      const row = {
        code: v.code,
        name: String(draft.name).trim(),
        realName: String(draft.realName || '').trim(),
        initial: (String(draft.initial || '').trim() || autoInitial(draft.name)).toUpperCase(),
        team: String(draft.team || '').trim(),
        sign: draft.sign !== undefined ? draft.sign : api.get(v.code)?.sign || '',
        active: draft.active !== false,
      };
      const i = list.findIndex((e) => e.code === v.code);
      if (i < 0) list.push(row); else list[i] = { ...list[i], ...row };
      await save({ EMPLOYEES: list });
      config().EMPLOYEES = list;
      audit({ action: i < 0 ? 'create' : 'update', module: 'settings', targetId: `emp:${v.code}` });
      return { ok: true, employee: row, created: i < 0 };
    },

    /**
     * Guards before a delete, mirroring the source. Returns why it is refused, so the UI
     * can say which one applies instead of a generic "cannot delete".
     */
    canDelete(code) {
      const acc = accountOf(code);
      if (!acc) return { ok: true, linked: null };
      const v = viewer();
      if (v && acc.uid && acc.uid === v.uid) return { ok: false, reason: 'self', linked: acc };
      if (acc.role === 'admin' && users().filter((u) => u.role === 'admin').length <= 1) {
        return { ok: false, reason: 'lastAdmin', linked: acc };
      }
      return { ok: true, linked: acc };
    },

    /** The linked account must go first: a deleted staff row with a live login is a
     *  person who can still sign in and appears nowhere. */
    async remove(code, { deleteAccount } = {}) {
      if (!isAdmin() && !isManager()) return { ok: false, reason: 'forbidden' };
      const guard = api.canDelete(code);
      if (!guard.ok) return { ok: false, ...guard };
      if (guard.linked) {
        if (typeof deleteAccount !== 'function') return { ok: false, reason: 'needAccountHandler', linked: guard.linked };
        try { await deleteAccount(guard.linked); } catch (error) { return { ok: false, reason: 'accountDelete', error }; }
      }
      const list = all().filter((e) => e.code !== code);
      await save({ EMPLOYEES: list });
      config().EMPLOYEES = list;
      audit({ action: 'delete', module: 'settings', targetId: `emp:${code}` });
      return { ok: true, deletedAccount: !!guard.linked };
    },

    /** Deactivate instead of delete: history keeps resolving the code to a name. */
    async setActive(code, on) {
      const e = api.get(code);
      if (!e) return { ok: false, reason: 'missing' };
      return api.upsert({ ...e, active: !!on });
    },

    async move(index, delta) {
      if (!isAdmin()) return { ok: false, reason: 'forbidden' };
      const list = clone(all());
      const j = index + delta;
      if (index < 0 || index >= list.length || j < 0 || j >= list.length) return { ok: false, reason: 'range' };
      [list[index], list[j]] = [list[j], list[index]];
      await save({ EMPLOYEES: list });
      config().EMPLOYEES = list;
      return { ok: true, order: list.map((e) => e.code) };
    },

    /** Signatures stay inline base64, never a signed URL — see SKILL.md §5.3. */
    async setSignature(code, dataUrl) {
      const e = api.get(code);
      if (!e) return { ok: false, reason: 'missing' };
      if (dataUrl && !/^data:image\//.test(String(dataUrl))) return { ok: false, reason: 'format' };
      return api.upsert({ ...e, sign: dataUrl || '' });
    },

    /** Codes that have no staff record, and staff with no account — the two drift cases. */
    audit1() {
      const codes = new Set(all().map((e) => e.code));
      return {
        orphanAccounts: users().filter((u) => u.empCode && !codes.has(u.empCode)).map((u) => u.id),
        unlinkedStaff: all().filter((e) => !accountOf(e.code)).map((e) => e.code),
      };
    },
  };
  return api;
}
