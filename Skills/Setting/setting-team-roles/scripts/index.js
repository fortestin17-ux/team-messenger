/**
 * setting-team-roles — the editable team list behind the Staff master's Team dropdown.
 *
 * Source: Company Work Dashboard v3.4-22 — `TEAM_ROLES_DEFAULT`, `TEAM_LEGACY`,
 * `teamRolesAll()`, `ensureTeamRolesSeeded()`, `teamLabel()`, `teamOptions()`,
 * `teamRoleAddFromInput()`, `teamRoleEditPrompt()`, `teamRoleRemove()`.
 *
 * The problem it solves is unglamorous and very common: a fixed enum that customers ask
 * to change, holding values that are already written into hundreds of stored records.
 * Three rules make that safe:
 *   1. The list seeds itself on first edit — until then the shipped defaults are used,
 *      and nothing is stored.
 *   2. Values saved before the list existed (here, Korean team names) still resolve,
 *      through an alias map, in every language.
 *   3. A value in use stays selectable even after it is removed from the list, so
 *      re-saving an old record never silently changes its team.
 */

/** Shipped defaults. `key` is an i18n key; `value` is what gets stored. */
export const TEAM_ROLES_DEFAULT = [
  { value: 'Admin', key: 'team.admin' },
  { value: 'Developer (Team leader)', key: 'team.devLead' },
  { value: 'Developer (Senior)', key: 'team.devSenior' },
  { value: 'Developer (Junior)', key: 'team.devJunior' },
  { value: 'Sales', key: 'team.sales' },
  { value: 'Marketing', key: 'team.marketing' },
  { value: 'Operations', key: 'team.ops' },
  { value: 'Customer Support', key: 'team.cs' },
  { value: 'Finance', key: 'team.finance' },
];

/** Values stored before the list existed. Read-only: new data never writes these. */
export const TEAM_LEGACY = {
  '경영': 'Admin', '관리자': 'Admin', '운영': 'Operations',
  '세일즈': 'Sales', '영업': 'Sales', 'CS': 'Customer Support',
  '마케팅': 'Marketing', '재무': 'Finance', '개발': 'Developer (Senior)',
};

const clone = (a) => JSON.parse(JSON.stringify(a ?? []));

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   Settings holding `TEAM_ROLES`.
 * @param {(key)=>string} [opts.t]     i18n lookup for the shipped entries.
 * @param {()=>object[]} [opts.inUse]  Records that carry a team, to protect values in use.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit] Admin or manager in the source.
 */
export function createTeamRoles(opts = {}) {
  const config = opts.config || (() => ({}));
  const t = opts.t || ((k) => k);
  const inUse = opts.inUse || (() => []);
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => true);
  const audit = opts.audit || (() => {});

  const stored = () => {
    const a = config().TEAM_ROLES;
    return Array.isArray(a) && a.length ? a : null;
  };

  /** Until someone edits, the defaults are used and nothing is written. */
  const list = () => stored() || clone(TEAM_ROLES_DEFAULT);
  const seeded = () => stored() !== null;

  /** Translate a shipped entry; a custom one is shown as typed. */
  const labelOf = (entry) => (entry.key ? (t(entry.key) || entry.value) : entry.value);

  const usedValues = () => new Set(inUse().map((r) => r && r.team).filter(Boolean));

  const api = {
    list, seeded,
    /** Resolve any stored value — current, legacy or unknown — to something readable. */
    label(value) {
      const v = String(value || '');
      if (!v) return '';
      const hit = list().find((e) => e.value === v);
      if (hit) return labelOf(hit);
      const legacy = TEAM_LEGACY[v];
      if (legacy) {
        const mapped = list().find((e) => e.value === legacy);
        return mapped ? labelOf(mapped) : legacy;
      }
      return v;      // unknown: show it as stored, never blank
    },

    /**
     * Options for the dropdown. A `current` value that is no longer in the list is
     * appended, so re-saving an old record cannot silently change its team.
     */
    options(current, { placeholder = '' } = {}) {
      const out = list().map((e) => ({ value: e.value, label: labelOf(e), selected: e.value === current, retired: false }));
      const v = String(current || '');
      if (v && !out.some((o) => o.value === v)) {
        out.push({ value: v, label: api.label(v), selected: true, retired: true });
      }
      if (placeholder) out.unshift({ value: '', label: placeholder, selected: !v, retired: false });
      return out;
    },

    /** Rows for the editor, with a usage count so a removal is an informed one. */
    rows() {
      const used = inUse().reduce((m, r) => { if (r?.team) m[r.team] = (m[r.team] || 0) + 1; return m; }, {});
      return list().map((e, i) => ({ index: i, value: e.value, label: labelOf(e),
        shipped: !!e.key, inUse: used[e.value] || 0 }));
    },

    /** First edit of any kind materialises the list, translated as it stands today. */
    async seed() {
      if (seeded()) return list();
      const next = list().map((e) => ({ value: labelOf(e) }));
      await write(next, 'seed');
      return next;
    },

    async add(value) {
      const v = String(value || '').trim();
      if (!v) return { ok: false, reason: 'empty' };
      await api.seed();
      if (list().some((e) => e.value.toLowerCase() === v.toLowerCase())) return { ok: false, reason: 'duplicate' };
      await write(list().concat([{ value: v }]), `add:${v}`);
      return { ok: true, value: v };
    },

    /** Renaming rewrites the stored value, so every record using it must move too. */
    async rename(index, value, { migrate } = {}) {
      const v = String(value || '').trim();
      if (!v) return { ok: false, reason: 'empty' };
      await api.seed();
      const next = clone(list());
      if (index < 0 || index >= next.length) return { ok: false, reason: 'range' };
      const from = next[index].value;
      if (from === v) return { ok: true, value: v, migrated: 0 };
      if (next.some((e, i) => i !== index && e.value.toLowerCase() === v.toLowerCase())) {
        return { ok: false, reason: 'duplicate' };
      }
      next[index] = { value: v };
      let migrated = 0;
      if (typeof migrate === 'function' && usedValues().has(from)) migrated = (await migrate(from, v)) || 0;
      await write(next, `rename:${from}->${v}`);
      return { ok: true, value: v, migrated, from };
    },

    async remove(index, { force = false } = {}) {
      await api.seed();
      const next = clone(list());
      if (index < 0 || index >= next.length) return { ok: false, reason: 'range' };
      const value = next[index].value;
      const count = inUse().filter((r) => r?.team === value).length;
      // Removing a team in use is allowed, but never by accident: the caller must say so.
      if (count && !force) return { ok: false, reason: 'inUse', count, value };
      next.splice(index, 1);
      await write(next, `remove:${value}`);
      return { ok: true, value, orphaned: count };
    },

    async move(index, delta) {
      await api.seed();
      const next = clone(list());
      const j = index + delta;
      if (index < 0 || index >= next.length || j < 0 || j >= next.length) return { ok: false, reason: 'range' };
      [next[index], next[j]] = [next[j], next[index]];
      await write(next, 'reorder');
      return { ok: true, order: next.map((e) => e.value) };
    },

    /** Back to the shipped list — stored, not cleared, so translations stay frozen as seeded. */
    async resetToDefaults() {
      await write(clone(TEAM_ROLES_DEFAULT), 'reset');
      return list();
    },
  };

  async function write(next, label) {
    if (!canEdit()) throw Object.assign(new Error('forbidden'), { reason: 'forbidden' });
    await save({ TEAM_ROLES: next });
    config().TEAM_ROLES = next;
    audit({ action: 'update', module: 'settings', targetId: 'team-roles', after: label });
  }

  return api;
}
