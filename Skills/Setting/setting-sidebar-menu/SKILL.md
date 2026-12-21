---
name: setting-sidebar-menu
description: Port Settings › Sidebar control — reorder modules with up/down arrows, rename them, hide them, all on a draft that is written as one patch of MENU_ORDER + MENU_LABELS + MENUS, with admin-only modules protected from being hidden and a rename that clears itself when blank or identical to the shipped name. Use when building a reorderable menu editor, a nav customiser or per-workspace menu labels.
---

# Settings › Sidebar control

Source: Company Work Dashboard v3.4-22 — `sbmInit/Move/Toggle/Rename/Reset/Save/Rows`.
**Status: ported verbatim.** Pairs with `shell-sidebar-nav`, which *reads* what this writes.

## 1. Why a draft

Reordering is many small steps. Without a draft, every ▲ is a network write and a
half-finished arrangement is already live on everyone else's screen. The editor mutates a
local draft and `commit()` writes the three keys as one patch.

## 2. The three keys

| Key | Shape | Read by |
|---|---|---|
| `MENU_ORDER` | `['tasks','perf',…]` | `shell-sidebar-nav.order()` |
| `MENU_LABELS` | `{tasks:'Jobs'}` | `shell-sidebar-nav.label()` |
| `MENUS` | `{tasks:true, perf:false}` | the master on/off gate |

Order is saved-first-then-rest on read, so a module shipped later appears at the end
instead of vanishing behind a stale saved order.

## 3. API

| Member | Notes |
|---|---|
| `rows()` | `{key, icon, base, label, renamed, visible, adminOnly, canMoveUp, canMoveDown}` |
| `move(i, ±1)` / `moveTo(key, i)` | arrows / drag-drop. Out of range is a no-op. |
| `toggle(key)` / `setVisible(key, on)` | refuses `adminOnly` with `{reason:'adminOnly'}` |
| `rename(key, label)` | blank or identical to the shipped name **clears** the rename |
| `reset()` | discard the draft |
| `resetToDefaults()` | registry order, no renames, all visible |
| `commit()` | one patch, audited as the joined order |
| `readDraft()` / `baseline()` | for `platform-dirty-guard` |

## 4. Wiring

```js
const menu = createSidebarMenuEditor({ modules: MODULES, config: () => CONFIG,
  baseLabel: (k) => i18next.t('nav.' + k), save: (p) => core.saveSettings(p),
  audit: (e) => AUDIT.push(e), canEdit: isAdmin });

const paint = () => { body.innerHTML = menu.rows().map(rowHtml).join(''); };
window.sbmMove = (i, d) => { menu.move(i, d); paint(); };
saveBtn.onclick = () => menu.commit().then(() => { toast.ok(t('sbm.saved')); renderNav(); });
```

## 5. Pitfalls already solved

1. **Hiding Settings locks the admin out** of the screen that would unhide it.
   `adminOnly` modules refuse to be hidden, and the row's button is disabled.
2. **Saving a rename equal to the shipped name** freezes that label against future
   translation fixes and against the language switcher. Blank *and* identical clear it.
3. **An empty rename stored as `''`** blanks the sidebar entry. It deletes the key instead.
4. **Writing per keystroke** — every arrow click a round trip, and a partial order live
   for other users.
5. **A saved order containing a removed module** renders an empty row; filtered on read.
6. **Writing `MENUS` for an admin-only module** creates a flag nothing reads and that a
   later release might start honouring. `commit()` skips them.
7. **The hidden-but-admin rule**: `MENUS[k] === false` hides a module from everyone
   *except* an admin — that gate lives in `shell-sidebar-nav`, not here.

## 6. Test

```bash
npm test
```
