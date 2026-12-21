---
name: setting-permissions
description: Port Settings › Permissions — a role × module × action grant matrix (read/create/update/delete) with per-role rows rather than per-account overrides, a first-run fallback that derives each role's grants from what its members can already do so nobody loses access on upgrade, write-implies-read, a manager rule where opening a module grants full CRUD, and a re-stamp of every account on save. Use when building an RBAC matrix, permission editor, or role-based access control for a dashboard.
---

# Settings › Permissions

Source: Company Work Dashboard v3.4-22 — `permModules()`, `roleGrants()`, `roleCan()`,
`roleIsMaster()`, `applyRoleGrantsTo()`, `setPerm()`. **Status: ported verbatim**,
including the manager rule and the derive-on-first-run fallback.

## 1. Per role, never per person

Per-account overrides were **retired in v3.4-4**. A stale "hide" left on one account
silently masked a grant that the role had — an access bug invisible from the role screen,
and reproducible only on that one login. One row per role is the whole truth.

Consequence: granting access is editing a role, and moving a person between roles is how
their access changes. If one person genuinely needs something different, that is a new
role, not an exception.

## 2. The rules

| Rule | Why |
|---|---|
| `admin` ⇒ `grants === '*'` | Not in the matrix. An admin that can be de-permissioned can lock everyone out. |
| Any write ⇒ read | "May edit but may not see" is not a state the UI can render. |
| Unticking read clears the row | The inverse of the above, done in one click. |
| Manager: any grant ⇒ full CRUD | v3.4-13, mirroring `private.can()` in the RLS migration. |
| Employee: read = any grant; write = that exact action | Fine-grained, per action. |
| No saved row ⇒ derive from members | Nobody loses access on upgrade. Empty role ⇒ empty grants. |

## 3. API

| Member | Notes |
|---|---|
| `table()` | `[{role, members, rows}]` — the whole screen |
| `rows(role)` | `{module, checks:{read,create,update,delete}, result:'master'\|'reader'\|'hidden'}` |
| `set(role, module, action, on)` | applies write-implies-read |
| `setModule(role, module, on)` / `setAll(role, on)` | the row and "all / clear" buttons |
| `roleCan` / `isMaster` / `members` | |
| `applyTo(user)` | push a role's grants onto one account; returns whether it changed |
| `commit()` | writes `ROLE_GRANTS` **and** re-stamps every account |
| `can(user, module, action)` | the runtime check, exported standalone |

## 4. Wiring

```js
const perms = createPermissionMatrix({
  modules: [...DATA_MODULES, 'perf'], config: () => CONFIG, users: () => AUTH.users,
  save: (p) => core.saveSettings(p), saveUsers: (list) => core.saveMembers(list),
  audit: (e) => AUDIT.push(e), canEdit: isAdmin,
});
render(perms.table());
onCheck = (role, m, a, on) => { perms.set(role, m, a, on); render(perms.table()); };
saveBtn.onclick = () => perms.commit().then((r) => toast.ok(t('perm.saved', { n: r.updated })));
```

`can()` is also what `shell-sidebar-nav` and `auth-role-guard` use. Keep one copy.

## 5. Pitfalls already solved

1. **Per-account overrides** masking role grants — removed; see §1.
2. **Switching the feature on and taking access away.** With no saved row, grants are
   derived from what the role's members can already do — the intersection, so nobody
   gains either.
3. **A role with no members deriving to "everything"** — `every()` over an empty list is
   `true`. The guard is `members.length > 0`.
4. **Write without read.** Any write ticks read automatically.
5. **Saving the matrix but not the accounts.** A signed-in session keeps its old grants
   until next login, and the matrix and the account disagree. `commit()` re-stamps.
6. **Re-stamping every account every save** writes rows nothing changed; `applyTo()`
   returns `false` when the normalised grants already match.
7. **Admin in the matrix.** Excluded, and `applyTo` forces `'*'` back.
8. **The UI matrix and the server policy drifting.** The client check is convenience;
   `reference/rls.md` says what the database must enforce regardless.

## 6. Reference

`reference/rls.md` — the grant shape, the matrix's last column, and the server-side rule.

## 7. Test

```bash
npm test
```
