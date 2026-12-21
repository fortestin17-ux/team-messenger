---
name: setting-font
description: Port Settings › Font — one stored key driving one CSS variable for the whole app, four shipped stacks (Default / Rounded / Serif / Compact) that each keep a CJK face in the chain, a live preview that is discarded if not saved, and a default that renders byte-identical to the pre-feature hard-coded stack. Use when adding a global font/typeface setting to a dashboard.
---

# Settings › Font

Source: Company Work Dashboard v3.4-22 — `FONT_STACKS`, `fontKey()`, `applyFont()`,
`pickFont()`, `saveFont()`. **Status: ported verbatim**, stacks included.

## 1. Shape

One key, `CONFIG.FONT`, one variable, `--font-body`. Components never name a font.

```css
body, .chart text, input, button, select, textarea { font-family: var(--font-body); }
```

The `default` stack is exactly what the app had hard-coded before the setting existed, so
adopting this changes nothing visually until someone picks another.

## 2. Stacks

| Key | Label | Character |
|---|---|---|
| `default` | Default | System UI — `-apple-system`, `Segoe UI`, `Noto Sans KR` |
| `rounded` | Rounded | `SF Pro Rounded` / `Segoe UI Variable`, softer |
| `serif` | Serif | `Noto Serif KR`, `Nanum Myeongjo`, Georgia — for printed reports |
| `compact` | Compact | `Malgun Gothic` first — narrower, more rows per screen |

Every stack keeps a Korean face in the chain. A Latin-only stack renders Hangul from a
browser fallback that is taller and differently weighted, so a mixed line visibly jumps.

## 3. API

| Member | Notes |
|---|---|
| `current()` / `key()` | with draft / saved. An unknown key renders `default`. |
| `options()` | `{id, label, stack, sample}` — `sample` is `Ag 가 123`. |
| `apply(k?)` / `preview(k)` / `discardDraft()` | write the variable; preview is not saved |
| `commit()` | persists, audits, re-applies |
| `css()` | static `:root[data-font="…"]` rules for every stack |
| `bootScript()` | inline `<head>` string — no font flash |
| `readDraft()` / `baseline()` | for `platform-dirty-guard` |

## 4. Wiring

```js
const font = createFontSetting({ config: () => CONFIG, save: (p) => core.saveSettings(p),
                                 audit: (e) => AUDIT.push(e), canEdit: () => isAdmin() || isManager() });
font.apply();
picker.innerHTML = font.options().map((o) =>
  `<button style="font-family:${o.stack}" class="${o.id === font.current() ? 'on' : ''}"
           onclick="font.preview('${o.id}')"><b>${o.label}</b><span>${o.sample}</span></button>`).join('');
saveBtn.onclick = () => font.commit().then(() => toast.ok(t('toast.fontSaved')));
```

Leaving the Font tab calls `discardDraft()` — the source does, so an unsaved preview never
follows the user to another screen.

## 5. Pitfalls already solved

1. **A removed or misspelt key** rendering with no font at all — unknown falls to `default`.
2. **A preview that survives the tab** makes the whole app look changed when nothing was
   saved.
3. **Latin-only stacks** break mixed Korean/English lines; every stack carries a CJK face.
4. **Charts and form controls** do not inherit `body`'s font in every browser — the
   selector list in §1 is the minimum.
5. **Font flash** on reload — `bootScript()` sets `data-font` before first paint.
6. **Inline styles under a strict CSP** are dropped; ship `css()` and switch the attribute.
7. **`applyFont()` before settings load** must not throw; it is wrapped and called again
   from boot.

## 6. Reference

`reference/stacks.md` — the full stacks, how to add one, and the print/report exception.

## 7. Test

```bash
npm test
```
