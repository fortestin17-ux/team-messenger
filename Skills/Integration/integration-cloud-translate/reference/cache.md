# Cache

## Shape

```json
{ "id": "t1", "lang": "en",
  "title": "Thumbnail redesign", "content": "…",
  "i18n": { "ko": { "title": "썸네일 재디자인", "content": "…" },
            "vi": { "title": "Thiết kế lại hình thu nhỏ" } } }
```

| Field | Meaning |
|---|---|
| `lang` | the language the text was **written** in. The short-circuit. |
| `title` / `content` | the original, always |
| `i18n[lang][field]` | a cached translation. Partial is fine. |

Lives on the record, so it syncs (`data-realtime-sync`), is backed up
(`data-backup-restore`) and is shared: the first person to open a task in Korean pays for
the translation, everyone after reads it free.

## Read order

```
record.lang === lang   →  record[field]          (no lookup at all)
i18n[lang][field]      →  the cached translation
i18n[any in order]     →  any other cached language, better than nothing
record[field]          →  the original
```

The third step matters in a mixed-language team: a Vietnamese reader is better served by a
cached English title than by nothing while the request is in flight.

## Cost and size

Cloud Translation bills per character. A task title and body is typically 200–800
characters, so one task in one language is a fraction of a cent — but eleven languages ×
every task is a different number, which is the whole reason for the lazy approach.

Size on the record: each cached language roughly doubles the translated fields. Cache
titles and short bodies; do not cache a 5,000-character description into eleven languages
inside a record that syncs on every change.

## When to translate eagerly

Eager (at write time) is right for text that **will** be read in another language within
seconds, and where a delay is visible:

| Case | Why eager |
|---|---|
| A task assigned to someone known to use another language | they open it immediately |
| A comment on a task with mixed-language participants | a chat that lags reads badly |
| Short fields with a small set — categories, report project names | cheap, reused everywhere |

The source does exactly this: `eagerTranslateTaskActive()` and
`eagerTranslateCommentActive()` translate into the **active** languages only — the ones
people in the workspace are actually using — while everything else stays lazy.

```js
const targets = tr.activeLanguages(viewedLanguagesInWorkspace, task.lang);
await Promise.all(targets.map((l) => tr.lazy(task, ['title', 'content'], l, { persist })));
```

## Sweeping

`sweep(records, fields, target, { limit })` fills gaps for the language currently being
viewed, a bounded number at a time. Run it when a list is idle, not while scrolling, and
stop when `remaining` is 0. It is a background convenience, not a migration — translating
a year of tasks into eleven languages should be a deliberate, costed decision.
