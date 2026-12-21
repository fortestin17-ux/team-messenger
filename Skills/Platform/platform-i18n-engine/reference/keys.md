# Keys and overrides

## Naming

`area.thing` or `area.group.thing`, lower camel after the dot:

```
nav.tasks            common.save           toast.saved
tasks.act.start      settings.tab.brand    nt.overdue
```

Rules that keep the dictionary usable at ~2,000 keys:

* The prefix is the **feature**, not the component — `tasks.act.start`, not
  `button.taskStart`. Moving a button does not rename a string.
* Never build a key at runtime (`'nav.' + key` is fine — a fixed prefix plus a registry
  key; `'msg.' + serverCode` is not: nothing can report what is missing).
* One key, one sentence. Concatenating two translated fragments produces word order that
  is wrong in at least Korean, Vietnamese and Arabic.
* Variables are `{{named}}`, never positional.

## Override storage

```json
{ "en": { "nav.tasks": "Jobs" }, "ko": { "nav.tasks": "업무" } }
```

Stored in `workspace_settings` under `I18N_OVERRIDES`, so it syncs to every PC like any
other setting — see `data-records-store`. Per language, per key. An empty string means
"no override": that is what lets the editor's `−` button restore the shipped text.

Size: it is one JSON column shared with the rest of the settings. Keep overrides to
wording changes; a whole translated dictionary belongs in a pack file.

## Coverage workflow

```js
i18n.missingIn('vi');   // keys present in English, absent in Vietnamese
```

Run it in CI against the shipped packs and fail on a non-empty result for the languages
you promise. For the long-tail languages the dashboard ships as separate files
(`i18n-lang-ar.js` and friends), load the pack first, then report.

`onMissing` covers the runtime half: anything the coverage report cannot see — keys built
behind a condition — shows up once, in the error log, with the language that lacked it.

## Fallback chain

```
override[lang]  →  pack[lang]  →  override[fallbackLang]  →  pack[fallbackLang]
                →  …fallbackOrder…  →  the key itself
```

Put the languages that share vocabulary next to each other in `fallbackOrder` (e.g.
`['zh']` after `yue`), so a gap degrades to something readable rather than to English.
