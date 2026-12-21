---
name: shell-sidebar-nav
description: Port the module registry that drives the sidebar, the permission matrix and the router at once — ordering that puts the admin's saved arrangement first and newly shipped modules after it, admin renames, a three-step visibility gate (adminOnly, master switch, role read grant), per-module unread badges, a landing module and a route guard, plus the version badge. Use when building a dashboard sidebar, a nav permission gate, or a reorderable menu.
---

# Sidebar, module registry and routing

Source: Company Work Dashboard v3.4-22 — `const MODULES`, `menuOrder()`,
`moduleLabel()`, `menuVisible()`, `renderNav()`, `go()`, `paintVersion()`.
**Status: ported verbatim**, including the precedence order of the three visibility checks.

## 1. One registry, three consumers

```
MODULES ──┬── sidebar       (order, label, icon, badge)
          ├── permissions   (the key IS the permission key — see setting-permissions)
          └── router        (the key IS the route — #tasks, /c/acme#tasks)
```

The source carries the comment *"single source of truth for sidebar · permissions ·
routing"* because keeping three lists in step by hand is what produced menus that could be
opened but not read, and permission rows for modules that no longer existed.

## 2. Visibility — the order matters

1. **`adminOnly`** — `settings` is the only one; it also opens for a manager.
2. **Master switch** (`CONFIG.MENUS[key] === false`) — hides it for everyone **except an
   admin**, who must still be able to find the switch that turned it off.
3. **Role read grant** — `settings` is exempt, it has its own gate at step 1.

Reorder these and you get the two classic failures: an admin who cannot re-enable a module
they switched off, or a staff member who sees a module they cannot read.

## 3. Ordering

`order()` = the admin's saved `MENU_ORDER` (filtered to modules that still exist), then
every module not in it, by the registry's `order` field. A module shipped in a later
release therefore appears at the end rather than disappearing, and the admin's arrangement
is never silently rewritten.

## 4. API

| Member | Notes |
|---|---|
| `items(current)` | `[{key,label,icon,href,active,badge}]` — already filtered and ordered |
| `html({current,onPick})` | Ready-to-inject nav with `aria-current` and the badge |
| `order()` / `visible(key)` / `label(key)` / `baseLabel(key)` | the parts |
| `landing()` | first module this user may open — where to go after sign-in |
| `resolve(key)` | route guard: the key, else the landing module, else `null` |
| `dataModules()` | modules that hold records (`calendar timetable daily tasks assign`) |
| `versionLabel()` | `v3.4-22` |

## 5. Wiring

```js
const nav = createNav({
  config: () => CONFIG, user: () => AUTH.current, can,
  t: (k) => i18next.t(k), version: '3.4-22',
  badge: (k) => (k === 'tasks' ? unreadTotal() : 0),
});

function go(key) {
  const target = nav.resolve(key);
  if (!target) return signOut();                       // no module at all -> no access
  location.hash = target;
  railEl.innerHTML = nav.html({ current: target });
  MODULE_RENDERERS[target]();
  shell.closeTransient();                              // shell-layout-switch
}
addEventListener('hashchange', () => go(location.hash.slice(1)));
```

Keep render functions **out** of the registry (the source puts them in). A registry that
holds functions cannot be serialised, sent to the Settings editor, or diffed against the
permission rows.

## 6. Pitfalls already solved

1. **A stale saved order hides a new module.** Saved-first-then-rest, never
   "saved order only".
2. **A deleted module left in `MENU_ORDER`** renders an empty row — filtered out.
3. **An admin locked out of their own switch** — see §2, step 2.
4. **`settings` double-gated.** It is `adminOnly`, so it must be exempt from the read-grant
   check, or a manager loses it.
5. **A rename to whitespace** blanks the sidebar; `label()` falls back on an empty trim.
6. **Badge overflow** — displayed as `99+`, while the real count stays available.
7. **Routing to a module you cannot see** — `resolve()` returns the landing module rather
   than rendering a forbidden view.

## 7. Reference

`reference/registry.md` — the registry fields, adding a module, and the permission link.

## 8. Test

```bash
npm test
```
