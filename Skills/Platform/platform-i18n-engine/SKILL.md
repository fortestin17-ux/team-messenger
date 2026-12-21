---
name: platform-i18n-engine
description: Port the translation runtime — `{{var}}` interpolation, a language fallback chain that never prints a raw key mid-sentence, lazily loaded language packs, and an admin override layer that lets a manager reword any string from Settings without a deploy and without touching the shipped dictionary. Use when adding i18n to a dashboard, debugging missing translations, or building admin-editable UI text.
---

# i18n engine

Source: Company Work Dashboard v3.4-22 — `const I18N`, `T()`, `i18nOverrides()`,
`applyI18nOverrides()`, `langPackToggle()`. **Status: ported verbatim** — the override
precedence, the fallback chain and the key-as-fallback behaviour are the source's.

## 1. The two ideas worth keeping

**Overrides are a layer, not an edit.** `CONFIG.I18N_OVERRIDES = { en: { 'nav.tasks':
'Jobs' } }` sits *on top* of the shipped dictionary. Deleting the override restores the
original instantly — no reload, no lost original, no merge conflict on the next release.
That is what makes "let the admin reword it" safe to offer at all.

**The fallback chain is by language, not by key.** A string missing in Vietnamese falls
back to English, then down the configured order. Only when no language has it does `t()`
return the key — visibly, so it is reportable, instead of leaving a blank button.

## 2. API

| Member | Notes |
|---|---|
| `t(key, vars)` | Override → current language → fallback → chain → the key itself. |
| `plural(key, n, vars)` | `key` / `key_plural`, falls back to `key`. |
| `setLang(next)` | Lazily loads the pack; **keeps the working language if it fails**. |
| `addPack(lang, table, {merge})` | Runtime pack, e.g. a fetched `i18n-lang-ar.js`. |
| `has(key, lang?)` / `keys()` / `missingIn(lang)` | Coverage, and the Settings editor list. |
| `apply(root)` | Replaces `data-i18n` / `data-i18n-attr` nodes. |
| `onChange(fn)` | Returns its unsubscribe. |
| `interpolate(tpl, vars)` | Exported separately; `{{a.b}}` paths work. |

## 3. Wiring

```js
const i18n = createI18n({
  resources: { en: EN, ko: KO, vi: VI },
  lang: 'en',
  overrides: () => CONFIG.I18N_OVERRIDES,      // read LIVE, so a sync repaints instantly
  loadPack: (l) => import(`./i18n-lang-${l}.js`).then((m) => m.default),
  onMissing: ({ key, lang }) => reportClientError(`i18n missing ${lang}:${key}`),
});
const T = (k, v) => i18n.t(k, v);
i18n.onChange(() => { i18n.apply(document.body); render(); });
```

`overrides` is a **function** on purpose: the overrides arrive over the same settings
sync as every other setting, so reading them live means another admin's edit appears on
this screen without a reload. See `setting-language-overrides` for the editor.

## 4. Pitfalls already solved

1. **A failed pack load switching the UI to a blank language.** `setLang` keeps the
   working language when the pack does not arrive.
2. **`t()` returning `''`** for a missing key — a blank button nobody can report. It
   returns the key.
3. **Flooding the error reporter**: each missing key is reported once per language.
4. **An empty override blanking a string.** `''` is treated as "no override", so clearing
   the field in the editor restores the shipped text instead of erasing the label.
5. **Mutating the shipped dictionary** to apply overrides — then the original is gone and
   the next release cannot be diffed. The layer is read-only over the pack.
6. **Variables printed literally.** `t('soundHint')` without `{ w }` renders `{{w}}` on
   screen; `interpolate` leaves an unknown placeholder visible precisely so it is caught.
7. **A listener that throws** blocking every other listener on a language change.

## 5. Reference

`reference/keys.md` — key naming, the override storage shape, and the coverage workflow.

## 6. Related

`header-language-switcher` (the flag strip), `setting-language-overrides` (the admin
editor), `integration-cloud-translate` (translating *content*, not UI chrome).

## 7. Test

```bash
npm test
```
