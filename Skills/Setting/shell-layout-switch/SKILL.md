---
name: shell-layout-switch
description: Port the "switch side bar <-> top bar" control and everything tangled with it — a persisted layout mode on html[data-layout], a persisted desktop collapse, a mobile drawer and a separate top-bar drawer, with the rule that the viewport decides what the rail button means. Use when adding a sidebar/topbar toggle, a collapsible rail, or a responsive nav drawer, or when fixing a stuck scrim or a rail that collapses on every menu click.
---

# Sidebar ⇄ top bar

Source: Company Work Dashboard v3.4-22 — `UI.drawer`, `UI.toggleSidebar`,
`UI.setLayoutMode`, `UI.toggleLayout`, `UI.topnavDrawer`. **Status: ported verbatim**,
including the 1024 px breakpoint, the storage keys' meaning and the deliberate separation
of the two drawers.

## 1. Four pieces of state

| State | Scope | Persisted | Changed by |
|---|---|---|---|
| `layout` | `sidebar` \| `topnav` | yes | header toggle **and** Settings card — one source of truth |
| `collapsed` | desktop rail | yes | the rail button, on desktop only |
| `drawer` | mobile rail overlay | no | the rail button, on mobile only |
| `topDrawer` | top-bar layout's own overlay | no | the burger in top-bar mode |

**The rule:** the viewport decides what the rail button means. One button, two meanings,
never both. This is where the source had been bitten twice — see §5.

## 2. API

| Member | Notes |
|---|---|
| `layout` `collapsed` `drawerOpen` `topDrawerOpen` `mobile` `state` | current state |
| `setLayout(mode)` / `toggleLayout()` | persists; closes both drawers on the way out |
| `toggleRail(force?)` | collapse on desktop, drawer on mobile |
| `setDrawer(on)` | no-op on desktop — there is no drawer there |
| `toggleTopDrawer(on?)` | the top-bar burger |
| `closeTransient()` | after navigating: closes overlays, keeps the collapse |
| `syncViewport()` | on resize: a mobile drawer must not survive onto desktop |
| `railButtonAttrs()` | the ARIA the two meanings require |
| `bootScript()` | inline `<head>` string — no layout flash |

## 3. Wiring

```js
const shell = createLayoutSwitch({ storage: localStorage, onChange: paintShell });

railBtn.onclick       = () => shell.toggleRail();
layoutBtn.onclick     = () => shell.toggleLayout();       // header
layoutSelect.onchange = (e) => shell.setLayout(e.target.value); // Settings → Sidebar control
scrim.onclick         = () => shell.closeTransient();
addEventListener('resize', () => shell.syncViewport());
onNavigate(() => shell.closeTransient());
```

CSS keys off the attributes, so no component knows the mode:

```css
html[data-layout="sidebar"] .shell { grid-template-columns: var(--rail) 1fr; }
html[data-layout="topnav"]  .shell { grid-template-columns: 1fr; }
html.sidebar-collapsed      { --rail: 64px; }
@media (max-width: 1024px) { html[data-layout="sidebar"] .shell { grid-template-columns: 1fr; } }
```

## 4. Persisted state

| Key | Value | Default |
|---|---|---|
| `app:layoutMode` | `sidebar` \| `topnav` | `sidebar` |
| `app:sidebarCollapsed` | `'1'` \| `'0'` | `'0'` |

Drawers are **not** persisted: reloading into an open overlay with no way to see why is a
bug, not a restored preference. Like theme and language, both keys are per-browser and not
scoped per company (`auth-company-routing`).

## 5. Pitfalls already solved

1. **Clicking a menu item collapsed the desktop rail.** Navigation calls
   `closeTransient()`; only the rail button calls `toggleRail()`. The source carries this
   as a comment because it was reported as a bug twice.
2. **Two drawers, one state.** The top-bar layout has its own overlay; sharing the flag
   leaves a scrim with nothing under it after switching layout.
3. **A drawer open at 900 px, then the window is widened** — the scrim covers the desktop
   page and nothing closes it. `syncViewport()`.
4. **Two toggles disagreeing.** The header button and the Settings card must write the same
   key and attribute; here they call the same method.
5. **Layout flash** on reload — `bootScript()` runs before first paint.
6. **ARIA inverted on mobile.** `aria-expanded` describes *the drawer* on mobile and *the
   rail* on desktop; `railButtonAttrs()` returns the right one.
7. **`localStorage` throws** in private mode; every access is wrapped.

## 6. Reference

`reference/responsive.md` — the breakpoint, the CSS contract, and the state table.

## 7. Test

```bash
npm test
```
