# Responsive contract

## Breakpoint

`MOBILE_MAX = 1024`. One number, used by the module and by the stylesheet. If you change
it, change both — `createLayoutSwitch({ mobileMax })` and the `@media` query — or the rail
button and the layout disagree in the gap between the two values.

## What the root element carries

| Attribute / class | Meaning | Written when |
|---|---|---|
| `data-layout="sidebar\|topnav"` | the layout mode | always |
| `.sidebar-collapsed` | narrow rail | `collapsed && !mobile` |
| `.drawer-open` | mobile rail overlay visible | `drawer && mobile` |
| `.topnav-drawer-open` | top-bar overlay visible | `topDrawer` |

`.sidebar-collapsed` is deliberately **not** written on mobile even when the preference is
stored: on mobile the rail is a drawer, and a "collapsed drawer" is not a state.

## State transitions

| Event | desktop | mobile |
|---|---|---|
| rail button | toggle `collapsed` (persisted) | toggle `drawer` |
| menu item clicked | nothing | close `drawer` |
| scrim clicked | — | close `drawer` |
| layout changed | close both drawers, persist layout | same |
| resized to desktop | close both drawers | — |
| `Escape` | close overlays (wire it yourself) | same |

## Minimum CSS

```css
:root { --rail: 248px; }
html.sidebar-collapsed { --rail: 64px; }

html[data-layout="sidebar"] .shell { display: grid; grid-template-columns: var(--rail) 1fr; }
html[data-layout="topnav"]  .shell { display: block; }
html[data-layout="topnav"]  #sidebar { display: none; }
html[data-layout="sidebar"] #topnav  { display: none; }

@media (max-width: 1024px) {
  html[data-layout="sidebar"] .shell { grid-template-columns: 1fr; }
  #sidebar { position: fixed; inset: 0 auto 0 0; transform: translateX(-100%); transition: transform .18s; }
  html.drawer-open #sidebar { transform: none; }
  html.drawer-open #scrim, html.topnav-drawer-open #scrim { opacity: 1; pointer-events: auto; }
}
```

The transition belongs on the drawer, not on the grid column: animating
`grid-template-columns` relayouts the whole page on every frame, which is what makes a
collapse feel heavy on a long table.
