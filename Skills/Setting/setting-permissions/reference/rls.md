# Grants and server enforcement

## Grant shape

```json
{ "tasks": ["read","create","update"], "daily": ["read"] }
```

Per account, stored on the membership row; `'*'` (the string) means "everything" and is
reserved for admins. A module absent from the object means no access. `ROLE_GRANTS` in the
settings holds the same shape, keyed by role, and is the editable source.

## The matrix's last column

| `result` | Condition | Shown as |
|---|---|---|
| `master` | create **and** update **and** delete | "Manager" |
| `reader` | any grant, but not all three writes | "Staff" |
| `hidden` | no grant | "Hidden" |

This is why a Staff account with full CRUD on Task History displays as "Manager" in the
matrix while its account-level role is still `employee` — a distinction the source calls
out, and the reason it added `isTasksAdmin()` for actions that should follow the *grant*
rather than the literal role field.

## The client check is not the control

```js
can(user, 'tasks', 'delete')
```

is convenience: it hides buttons. The control is the database. Every table in this product
is `workspace_id`-scoped with RLS, and the policies call a `private.can(...)` that
implements the same rule server-side — including the manager clause, added in
`20261013000000_manager_menu_crud.sql`.

Two consequences:

1. Changing the client rule without changing `private.can()` produces a UI that offers an
   action the server then refuses — or, worse, hides one the server allows.
2. A grant removed in the matrix takes effect server-side as soon as the membership row is
   written. That is why `commit()` re-stamps accounts rather than only saving the matrix.

## Modules in the matrix

`DATA_MODULES + ['perf']` — calendar, timetable, daily, tasks, assign, perf. `settings` is
not in it: it is `adminOnly` and gated by role, not by grant. `ideas` is not in it either —
it shares the `tasks` key deliberately (`shell-sidebar-nav`).

## Audit

```
permissions · manager:tasks=rcud,daily=r | employee:tasks=ru
```

First letters of the actions, per module, per role: short enough for a log line and
specific enough to diff two entries by eye.
