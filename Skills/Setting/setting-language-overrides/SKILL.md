---
name: setting-language-overrides
description: Port Settings › Language — an admin rewords any UI string per language, stored as a layer over the shipped dictionary so the original is never lost, with the invariant that a blank or unchanged value is deleted rather than stored, plus search over key AND text, add-your-own keys, per-language clear, and JSON export/import. Use when building admin-editable UI text, per-tenant wording, or a translation override editor.
---

# Settings › Language overrides

Source: Company Work Dashboard v3.4-22 — `i18nOverrides()`, `langKeys()`,
`langDefault()`, `langCollect()`, `langEditOk()`, `langAddOk()`, `langDel()`,
`langResetAll()`. **Status: ported verbatim**, with JSON export/import added.

## 1. The invariant

> An override that is **blank**, or **equal to the shipped string**, is deleted — not
> stored.

Everything the feature promises follows from it:

* `−` restoring the original is just "store nothing".
* The settings row stays small: it holds only genuine differences.
* A workspace cannot accidentally freeze a string against a future translation fix by
  saving it unchanged.
* `export → import` into another workspace carries only the real edits.

The one exception is a key the shipped dictionary never had: there is nothing to fall back
to, so a custom key is kept even when blank.

## 2. API

| Member | Notes |
|---|---|
| `rows(lang, {query, onlyOverridden})` | `{key, shipped, value, overridden, custom}`; search matches key **and** both texts |
| `effective(lang,key)` / `shippedOf` / `overrideOf` / `isOverridden` | |
| `set(lang,key,value)` / `setMany(lang, entries)` | normalising writes |
| `add(lang,key,value)` | a key the dictionary never had |
| `remove(lang,key)` / `clear(lang?)` | |
| `count(lang?)` / `prune()` | |
| `commit()` | writes `I18N_OVERRIDES`, audits a count, never the text |
| `exportJson()` / `importJson(text,{replace})` | support, and moving between workspaces |
| `readDraft()` / `baseline()` | for `platform-dirty-guard` |

## 3. Wiring

```js
const ov = createLanguageOverrides({
  config: () => CONFIG,
  shipped: (lang, key) => SHIPPED[lang]?.[key],       // the pack WITHOUT overrides
  languages: () => i18n.languages, keys: () => i18n.keys(),
  save: (p) => core.saveSettings(p), audit: (e) => AUDIT.push(e),
  canEdit: () => isAdmin() || isManager(),
});

// platform-i18n-engine reads the SAVED object live:
createI18n({ resources: SHIPPED, overrides: () => CONFIG.I18N_OVERRIDES });

table.innerHTML = ov.rows(tab, { query: searchBox.value }).map(rowHtml).join('');
saveBtn.onclick = () => ov.commit().then(() => { i18n.apply(document.body); render(); });
```

`shipped` must be the **raw** dictionary. Passing `i18n.t` makes an override compare equal
to itself, so nothing is ever stored and nothing can be cleared.

## 4. Pitfalls already solved

1. **Storing a value equal to the shipped string** freezes it against future translation
   fixes and makes `−` do nothing visible.
2. **`''` stored as an override** blanks the label with no way back from the UI.
3. **Searching keys only.** An admin sees `Task History` on screen, not `nav.tasks`;
   search matches both texts too.
4. **A custom key deleted on blank** destroys the row the admin just added — the one
   documented exception.
5. **Empty language buckets** (`{ko:{}}`) bloat the settings row and show as a diff on
   every save; `prune()` drops them.
6. **Mutating the live settings object while editing** means an abandoned edit is already
   applied for everyone. All edits are on a draft.
7. **The override text in the audit log** duplicates data that is already in settings; the
   entry records a count.
8. **An import containing junk** (numbers, arrays, nested objects) — non-string values are
   skipped rather than written and later crashing `t()`.

## 5. Reference

`reference/editing.md` — the storage shape, the editor table, and a safe import workflow.

## 6. Test

```bash
npm test
```
