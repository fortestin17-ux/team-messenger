---
name: header-theme-mode
description: Port the header's day/night switch and the "customer picks their background colour (3 options)" palette setting — a data-theme + data-palette pair on <html>, CSS custom properties per palette/mode, persistence, an optional prefers-color-scheme follow, and a boot snippet that kills the flash of wrong theme. Use when adding or debugging dark mode, a theme toggle, or selectable background palettes in any web dashboard.
---

# Day / night mode and background palettes

Source: Company Work Dashboard v3.4-22 — `UI.theme()` and the pre-render boot line
`document.documentElement.setAttribute('data-theme', localStorage.getItem(LS('theme'))||'light')`.

**Status: generalised.** The light/dark switch and its storage key are the source's.
The three-palette layer is new, added for the spec line *"Customer can choose their
background color (3 options)"*, which the dashboard does not implement yet. It reuses the
same attribute mechanism, so adopting it changes no existing CSS.

## 1. What it does

| Piece | Behaviour |
|---|---|
| Mode | `light` / `dark` on `html[data-theme]`. Default **light**, not the OS — same as source. |
| Palette | `neutral` / `warm` / `cool` on `html[data-palette]`; `neutral` is the shipped look. |
| Tokens | Each palette × mode is a set of CSS custom properties (`--bg --card --line --ink --sub`). |
| `color-scheme` | Set with the mode, so scrollbars, inputs and date pickers match. |
| Persistence | Two keys. Both reads are allow-listed, so junk falls back instead of breaking. |
| System follow | Opt-in `followSystem()` returns its own unsubscribe. |
| No flash | `bootScript()` is an inline `<head>` string that runs before first paint. |

## 2. Install

```js
import { createThemeMode, paletteCss, PALETTES } from './scripts/index.js';
```

Zero dependencies. `document`/`localStorage`/`matchMedia` are all injectable, so the
module imports cleanly in Node.

## 3. API

| Member | Returns | Notes |
|---|---|---|
| `mode` / `palette` / `state` | `string` / `string` / `{mode,palette,vars}` | |
| `toggle()` | `string` | The header button. light ⇄ dark. |
| `setMode('light'\|'dark'\|'system')` | `string` | `'system'` resolves once, now. |
| `setPalette(id)` | `string` | Unknown ids are ignored. |
| `palettes()` | `{id,label}[]` | Feed the three radio buttons. |
| `followSystem()` | `() => void` | Live OS follow; returns the unsubscribe. |
| `apply()` | `state` | Re-paint (after a palette is added at runtime). |
| `bootScript()` | `string` | Inline into `<head>`. |
| `paletteCss(palettes?)` | `string` | Static stylesheet for every palette × mode. |

## 4. Wiring

```html
<head>
  <script>/* paste theme.bootScript() output here, inline, first */</script>
  <style>/* paste paletteCss() output here */</style>
</head>
```

```js
const theme = createThemeMode({ storage: localStorage, modeKey: 'MESSENGER:work:theme' });
document.querySelector('#themeBtn').onclick = () => theme.toggle();
document.querySelector('#palettePicker').innerHTML = theme.palettes()
  .map((p) => `<button onclick="theme.setPalette('${p.id}')">${p.label}</button>`).join('');
```

Your CSS consumes tokens only — `background: var(--bg)`, `color: var(--ink)` — so neither
a new palette nor a new mode needs a component change.

## 5. Persisted state

| Key | Value | Default |
|---|---|---|
| `app:theme` (configurable) | `light` \| `dark` | `light` |
| `app:palette` (configurable) | palette id | `neutral` |

Per-browser UI preference, deliberately **not** scoped per company — in the source, theme,
language and layout stay on the shared key while anything that is company data moves to the
per-company one. See `auth-company-routing`.

## 6. Pitfalls already solved

1. **Flash of wrong theme.** Applying the theme from your bundle means one frame of white
   before dark paints. `bootScript()` is inline, synchronous and runs before `<body>`.
2. **Native widgets stay light** unless `color-scheme` is set too — a dark form with a
   blinding white date picker is the usual symptom.
3. **Defaulting to the OS changes existing installs.** The source boots `light`; this keeps
   that, and `setMode('system')` / `followSystem()` are opt-in.
4. **`followSystem()` leaks a listener** on every re-mount unless it hands back its own
   unsubscribe — it does.
5. **A stored palette that was removed** falls back to `neutral` instead of rendering an
   unstyled page.
6. **Per-element styles beat tokens.** If a component hard-codes `#fff`, no theme engine can
   fix it; `reference/tokens.md` lists the token set to convert to first.

## 7. Reference

`reference/tokens.md` — the token contract, every palette's values, and how to add a fourth.

## 8. Test

```bash
npm test
```

Covers: default is light, toggle, persistence, junk rejection, palette switching, generated
CSS for all 6 combinations, `color-scheme`, system follow + unsubscribe, boot snippet.
