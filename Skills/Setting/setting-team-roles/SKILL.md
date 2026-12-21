---
name: setting-team-roles
description: Port the editable team list behind a Staff master's Team dropdown — a fixed enum customers can change, that seeds itself on first edit, keeps legacy values readable through an alias map, keeps a retired value selectable while any record still uses it, refuses to delete a team in use unless forced, and migrates records on rename. Use when turning a hard-coded list (teams, departments, categories, statuses) into an admin-editable one without orphaning stored data.
---

# Settings › Team list

Source: Company Work Dashboard v3.4-22 — `TEAM_ROLES_DEFAULT`, `TEAM_LEGACY`,
`ensureTeamRolesSeeded()`, `teamLabel()`, `teamOptions()`, `teamRoleAdd/Edit/Remove`.
**Status: ported verbatim.**

## 1. The general problem

A fixed enum that customers ask to change, whose values are already written into hundreds
of stored records. Three rules make it safe, and they generalise to any such list —
categories, statuses, departments:

1. **Seed on first edit.** Until someone edits, the shipped defaults are used and
   *nothing is stored*. So a release that changes or translates a default reaches every
   workspace that never customised it.
2. **Legacy values still resolve.** Values written before the list existed (here, Korean
   team names) map through a read-only alias table, in every language.
3. **A value in use stays selectable** even after it is removed from the list. Re-saving
   an old record must never silently change its team.

## 2. API

| Member | Notes |
|---|---|
| `list()` / `seeded()` | current entries; whether anything is stored yet |
| `label(value)` | current → legacy alias → the raw value. Never blank. |
| `options(current, {placeholder})` | dropdown; appends a `retired: true` entry when needed |
| `rows()` | editor rows with `shipped` and `inUse` counts |
| `add(value)` | `empty` / `duplicate` (case-insensitive) |
| `rename(i, value, {migrate})` | rewrites records through your `migrate(from, to)` |
| `remove(i, {force})` | refuses with `{reason:'inUse', count}` unless forced |
| `move(i, ±1)` / `resetToDefaults()` | |

Every mutation calls `seed()` first, so the first edit materialises the list.

## 3. Wiring

```js
const teams = createTeamRoles({
  config: () => CONFIG, t: (k) => i18next.t(k),
  inUse: () => CONFIG.EMPLOYEES || [],          // records carrying `.team`
  save: (p) => core.saveSettings(p), audit: (e) => AUDIT.push(e),
  canEdit: () => isAdmin() || isManager(),
});

select.innerHTML = teams.options(emp.team, { placeholder: t('settings.emp.teamPick') })
  .map((o) => `<option value="${esc(o.value)}" ${o.selected ? 'selected' : ''}>${esc(o.label)}${o.retired ? ' ·' : ''}</option>`).join('');

await teams.rename(i, newName, {
  migrate: async (from, to) => {
    const list = CONFIG.EMPLOYEES.map((e) => (e.team === from ? { ...e, team: to } : e));
    await core.saveSettings({ EMPLOYEES: list });
    return list.filter((e) => e.team === to).length;
  },
});
```

## 4. Pitfalls already solved

1. **Seeding at boot** freezes the list in whatever language the first user happened to
   have, in every workspace. Seed on first *edit*.
2. **Deleting a team in use** blanks a dropdown on every record that had it. Refused
   unless the caller passes `force`, and the result reports how many were orphaned.
3. **Renaming without migrating** silently orphans every record: the stored value is the
   identity. `rename` takes a `migrate` and reports the count.
4. **Dropping a retired value from the options** means the next save of an old record
   writes a different team than it had. It is appended, flagged `retired`.
5. **Case-insensitive duplicates** (`Sales` / `sales`) produce two entries that look like
   one and split reporting.
6. **An unknown value rendering blank** hides data. `label()` falls through to the raw
   value.
7. **Writing legacy values** — the alias map is read-only; new data uses current values.

## 5. Reference

`reference/list.md` — the defaults, the alias table, and applying this to other lists.

## 6. Test

```bash
npm test
```
