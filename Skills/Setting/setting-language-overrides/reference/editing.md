# Editing model

## Stored shape

```json
{ "en": { "nav.tasks": "Jobs" },
  "ko": { "nav.tasks": "작업", "custom.footer": "내부 전용" } }
```

Lives in `workspace_settings.data.I18N_OVERRIDES`, so it syncs to every PC on the same
channel as the rest of the settings and is per workspace — two companies on one
deployment reword independently (`auth-company-routing`).

## Resolution order

```
override[lang][key]  →  pack[lang][key]  →  override[fallback][key]  →  pack[fallback][key]  →  key
```

`platform-i18n-engine` implements it. This skill only ever writes the first layer.

## The editor table

| Column | Source |
|---|---|
| Key | `row.key`, monospace. Shown so support can be told exactly what to change. |
| Default | `row.shipped` — read-only, the shipped string. `—` for a custom key. |
| Value | `row.value`, editable. Bold when `row.overridden`. |
| Actions | ✎ edit · − clear (disabled when not overridden) |

Filters: free-text `query` across key, default and value; `onlyOverridden` to review what
this workspace has changed.

## Safe import

1. `exportJson()` the target workspace first — it is the undo.
2. `importJson(text)` merges; `{replace:true}` discards what is there.
3. Values identical to the target's shipped strings are dropped automatically, so an
   export taken from a workspace on an older release does not re-freeze strings that have
   since been fixed.
4. Review `rows(lang, {onlyOverridden:true})` before `commit()`.

Non-string values are skipped. A malformed document returns `{ok:false, reason:'malformed'}`
and leaves the draft untouched.

## When NOT to use an override

* **A whole translation.** Ship a language pack file; overrides live in one JSON column
  shared with every other setting.
* **Renaming a sidebar entry.** `setting-sidebar-menu` does that in one place for all
  languages.
* **Content** — task titles, comments. That is `integration-cloud-translate`.
