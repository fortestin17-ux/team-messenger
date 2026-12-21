# Locale reference

## Shipped languages

| Code | Endonym (`label`) | English (`name`) | BCP-47 (`locale`) | Dir | Flag drawn |
|---|---|---|---|---|---|
| `en` | English (AU) | English (Australian) | `en-AU` | ltr | United States stripes |
| `zh` | 简体中文 | Mandarin Chinese (Simplified) | `zh-CN` | ltr | PRC |
| `ar` | العربية | Arabic | `ar` | **rtl** | Saudi Arabia |
| `vi` | Tiếng Việt | Vietnamese | `vi-VN` | ltr | Vietnam |
| `yue` | 粵語 | Cantonese (Traditional Chinese) | `zh-Hant-HK` | ltr | Hong Kong bauhinia |
| `pa` | ਪੰਜਾਬੀ | Punjabi (Gurmukhi) | `pa-IN` | ltr | India |
| `el` | Ελληνικά | Greek | `el-GR` | ltr | Greece |
| `it` | Italiano | Italian | `it-IT` | ltr | Italy |
| `hi` | हिन्दी | Hindi | `hi-IN` | ltr | India |
| `tl` | Tagalog | Tagalog | `fil-PH` | ltr | Philippines |
| `ko` | 한국어 | Korean | `ko-KR` | ltr | South Korea |

`en` is listed first because it is the fallback dictionary; `ko` is last because the
product's own team reads it and does not need to hunt for it.

## Why three name maps instead of one

* `label` goes on screen. Written in its own script, so a Greek speaker can find Greek
  without reading English.
* `name` goes into prompts for Gemini / Cloud Translation. "Mandarin Chinese (Simplified)"
  produces the right output where the bare tag `zh` does not.
* `locale` goes into `Intl`. `pa` and `yue` have no bare tag that browsers resolve to a
  calendar, hence `pa-IN` and `zh-Hant-HK`.

## Adding a twelfth language

1. Add the code to `LANG_ORDER` at the position you want it in the strip.
2. Add `LANG_LABELS` (endonym), `LANG_NAMES` (English) and `LANG_LOCALES` (BCP-47).
3. Add an SVG to `scripts/flags.js`. Keep the `viewBox="0 0 20 14"` / `width="18"`
   `height="13"` geometry — the strip aligns on that box, not on the artwork.
4. If the script is right-to-left, add the code to `RTL_LANGS`.
5. The test `every shipped language is complete` fails until all four maps have the code,
   which is the point.

## Interaction with the rest of the system

* The dictionary itself is **not** this skill. See `platform-i18n-engine` for the runtime
  and `setting-language-overrides` for admin-editable strings.
* Task/comment bodies are translated per language on demand — see
  `integration-cloud-translate`; switching language here is what triggers that lazily.
* The date picker follows this choice rather than the browser locale; see
  `platform-date-time-picker`, which reads the same `locale()` map.
