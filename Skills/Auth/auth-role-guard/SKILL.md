---
name: auth-role-guard
description: Port the runtime permission check — can(user, module, action) with the manager rule (any grant on a module means full CRUD inside it), a display role that differs from the account role when staff hold full CRUD, module-admin checks that follow the grant rather than the role field, the three-step menu gate, audited refusals, and a DOM pass that disables rather than hides. Use when adding role checks, gating buttons, or debugging "I can see it but cannot use it" in a dashboard.
---

# Role guard

Source: Company Work Dashboard v3.4-22 — `can()`, `isMasterOf()`, `roleKeyOf()`,
`isOpsAdmin()`, `isTasksAdmin()`, `menuVisible()`, `applyPermissions()`.
**Status: ported verbatim.**

## 1. The rule

| User | `can(user, m, a)` |
|---|---|
| inactive / missing | `false` |
| `role === 'admin'` or `grants === '*'` | `true` |
| `role === 'manager'` | any grant on `m` ⇒ **true for every action** |
| `role === 'employee'` | `read`: any grant · write: that exact action |

The manager clause (v3.4-13) mirrors `private.can()` in the RLS migration: if a manager
can open a module at all, they can work in it. Granting a manager read-only access is not
expressible — by design, and it must stay that way in the database too.

## 2. Two roles, not one

`user.role` is the **account** role. `roleKeyOf(user, module)` is the role to *display* for
a module: an employee holding create+update+delete on Task History shows as "Manager"
there. The permission matrix's result column says the same thing.

That distinction is why `isModuleAdmin(m)` exists. A tasks-admin action — backups, bulk
operations — must follow the **grant**, not the role field; using `isOpsAdmin()` alone
silently excluded exactly those accounts, which is the bug the source's `isTasksAdmin()`
was added for.

## 3. API

| Member | Notes |
|---|---|
| `can(m, a)` / `isMasterOf(m)` / `roleKey(m)` | the check |
| `isAdmin()` `isManager()` `isOpsAdmin()` | account-role shortcuts |
| `isModuleAdmin(m)` | ops **or** full CRUD on that module |
| `exportAllowed()` / `attachmentsVisible()` | ops-only, regardless of module grants |
| `menuVisible(key)` | the same three-step gate as `shell-sidebar-nav` |
| `require(m, a, {targetId})` | guards an action and **audits the refusal** |
| `applyTo(root)` | disables `[data-perm="m:a"]` elements |
| `summary(modules)` | the whole picture, for support |

Standalone exports: `can`, `isMasterOf`, `roleKeyOf`, `isAdmin`, `isManager`, `isOpsAdmin`.

## 4. Wiring

```js
const guard = createRoleGuard({ user: () => AUTH.current, modules: MODULES,
  config: () => CONFIG, audit: (e) => AUDIT.push(e) });

const g = guard.require('tasks', 'delete', { targetId: task.id });
if (!g.ok) return toast.warn(t('common.noPerm'));

// after every render
guard.applyTo(document.querySelector('#view'), { title: t('common.noPermTitle') });
```

```html
<button data-perm="tasks:delete">Delete</button>
```

## 5. Pitfalls already solved

1. **`isOpsAdmin()` where the grant was meant.** §2 — a Staff account with full CRUD
   loses actions it was explicitly granted. Use `isModuleAdmin(m)`.
2. **Hiding instead of disabling.** A missing button is a support ticket; a disabled one
   with a title is an answer. `applyTo` disables, dims and explains.
3. **Client-only enforcement.** This hides buttons. The database enforces. If the two
   disagree, the UI offers actions the server refuses — see `reference/parity.md`.
4. **Refusals not recorded.** `denied` entries are the only trace that someone tried, and
   usually mean a grant is missing rather than an intrusion.
5. **An inactive account** with grants still in the row. `active === false` short-circuits
   everything, first.
6. **`settings` double-gated** in `menuVisible` — it is `adminOnly`, so it must be exempt
   from the read-grant step or managers lose it.
7. **A module hidden by the master switch** must still be visible to an admin, who is the
   only one who can turn it back on.
8. **Export and attachment visibility** treated as module grants. They are ops decisions:
   data leaving the system, and other people's attachments.

## 6. Reference

`reference/parity.md` — keeping the client, the matrix and RLS in step.

## 7. Test

```bash
npm test
```
