---
name: header-language-switcher
description: Port the dashboard header's flag language switcher — 11 locales (en/zh/ar/vi/yue/pa/el/it/hi/tl/ko) drawn as inline SVG flags, endonym labels, RTL for Arabic, browser-preference detection with a zh-Hant→Cantonese rule, and a persisted choice. Use when adding or debugging a language picker, flag strip, locale selector or RTL switch in any web dashboard (vanilla JS, React, Vue, Svelte).
---

# Header language switcher

Extracted from the Company Work Dashboard v3.4-22 (`public/legacy/app.js`, `const I18N`).
**Status: ported verbatim** — the language set, the display order and every flag glyph are
the source's, unchanged. Only the DOM coupling was removed.

## 1. What it does

| Piece | Behaviour |
|---|---|
| Language set | `en zh ar vi yue pa el it hi tl ko`, in that header order. |
| Glyphs | Inline SVG per language (`scripts/flags.js`) — no image hosting, no emoji font. |
| Labels | Endonyms (`한국어`, `Tiếng Việt`, `العربية`), never English names. |
| Detection | First `navigator.languages` entry whose base tag ships; `zh-Hant/HK/TW` → `yue`. |
| Persistence | One key, default `app:lang`. Survives private mode by swallowing the throw. |
| RTL | `dir="rtl"` for Arabic, via a set so more scripts can be added without code change. |
| Hand-off | `apply(lang)` is awaited, so a lazily-fetched language pack blocks the repaint. |

## 2. Install

Copy the folder, or just `scripts/`. Zero dependencies, ESM, works in Node and the browser.

```js
import { createLanguageSwitcher } from './scripts/index.js';
```

## 3. API

| Member | Returns | Notes |
|---|---|---|
| `current` | `string` | Active code. |
| `set(lang)` | `Promise<string>` | Persists → `await apply(lang)` → `onChange(lang)`. Ignores unknown codes and no-ops on the current one. |
| `next()` | `Promise<string>` | Cycles — wire to a shortcut. |
| `list()` | `string[]` | The configured subset, in order. |
| `label/name/locale/dir/flag(lang)` | `string` | Endonym · English name (for an AI prompt) · BCP-47 tag · `ltr\|rtl` · inline SVG. |
| `html({ onPick, className })` | `string` | Ready-to-inject flag strip with `aria-pressed`. |

## 4. Wiring

```js
const lang = createLanguageSwitcher({
  storage: localStorage,
  storageKey: 'MESSENGER:work:lang',
  apply: async (l) => {
    await loadPack(l);                       // lazy <script> / fetch of the dictionary
    i18next.changeLanguage(l);
    document.documentElement.lang = l;
    document.documentElement.dir = lang.dir(l);
  },
  onChange: () => render(),
});
window.setLang = (l) => lang.set(l);
document.querySelector('#langStrip').innerHTML = lang.html({ onPick: 'setLang' });
```

React: `const [l, setL] = useState(sw.current)` and call `sw.set(x).then(setL)`.

## 5. Persisted state

| Key | Value | Default |
|---|---|---|
| `app:lang` (configurable) | one of the 11 codes | browser preference, else `en` |

Nothing else is stored. Language is a *per-browser UI preference*, not workspace data —
in the source it deliberately lives on the shared `LS()` key, not the per-company `LSC()`
key, so it survives switching company.

## 6. Pitfalls already solved

1. **Flag emoji do not render on Windows.** 🇰🇷 is two regional-indicator letters there, not
   a flag. Every glyph is inline SVG instead.
2. **`zh-HK` is not Mandarin.** Traditional-script Chinese preferences resolve to `yue`.
3. **A stored code that is no longer shipped** (pack removed) silently falls back to
   detection instead of rendering an empty strip.
4. **`localStorage` throws** in Safari private mode — every access is wrapped.
5. **Awaiting `apply`** matters: without it, a lazily loaded pack repaints the UI with the
   old dictionary and the user sees the language flicker back.
6. **`dir` must move with the language**, on `<html>`, not on one container — otherwise the
   Arabic sidebar renders LTR inside an RTL page.

## 7. Reference

`reference/locales.md` — the full per-language table (endonym, English name, BCP-47 tag,
direction, flag notes) and how to add a 12th language.

## 8. Test

```bash
npm test     # node --test tests/
```

Covers: detection order, the `zh-Hant → yue` rule, persistence, rejection of unknown codes,
`apply` being awaited before `onChange`, RTL, and that every shipped code has a flag, a
label, a name and a locale.
