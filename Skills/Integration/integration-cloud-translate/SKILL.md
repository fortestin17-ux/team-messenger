---
name: integration-cloud-translate
description: Port on-demand translation of content (task titles, comments, categories) — the original stored with the language it was written in, viewing in that language costing nothing, any other language showing the original immediately and translating in the background into a cache on the record that every later reader shares, with one language per request, in-flight deduplication, batching, and a short-reply guard. Use when adding multilingual content, lazy translation or a per-record translation cache.
---

# Cloud translation

Source: Company Work Dashboard v3.4-22 — `const TRANSLATE`, `taskI18n()`,
`lazyTranslateTask()`, `trSweep()`, `activeLangs()`. **Status: ported verbatim.**

## 1. Lazy, one language, cached on the record

The product ships **eleven** languages. Translating every task into all of them on save
means 11 API calls per write, mostly for languages nobody will open. Instead:

| Situation | Cost |
|---|---|
| Viewing in the language it was written in | **nothing** — no lookup, no request |
| Viewing in another language, already cached | nothing |
| Viewing in another language, not cached | the original renders **now**; one background request |
| A second viewer, same language | nothing — the first viewer's result was cached on the record |

The cache lives on the record (`i18n: { ko: { title, content } }`), so it is shared,
synced and backed up with the data. The field that makes it work is `record.lang` — the
language the text was *written* in. Without it, a Korean task viewed in Korean goes
through a translation path for no reason, and may come back subtly reworded.

## 2. This is not UI translation

`platform-i18n-engine` translates the interface, from shipped dictionaries. This
translates **data**, through an API, at a cost per character. Keep them apart: a UI string
must never go through here, and a task title must never end up in a language pack.

## 3. API

| Member | Notes |
|---|---|
| `readField(record, field, lang, {fallbackOrder})` | original → cache → any cached → original |
| `hasTranslation(record, field, lang)` / `cacheInto(record, lang, fields)` | |
| `translate(texts, target, {source})` | batched; `shortReply` guard |
| `one(text, target)` | deduplicated per `(text, lang)` |
| `lazy(record, fields, target, {persist})` | queued, bounded concurrency |
| `sweep(records, fields, target, {limit})` | fill gaps, bounded |
| `activeLanguages(viewed, sourceLang)` | only what people actually open |
| `setKey` / `setEnabled` / `health()` | sealed key, like `integration-gemini-ai` |

## 4. Wiring

```js
const tr = createTranslator({
  config: () => CONFIG, sealer: createSealer({ appKey: CONFIG.APP_KEY, salt: CONFIG.SALT }),
  save: (p) => core.saveSecrets(p), canEdit: isAdmin,
});

function taskTitle(t) {
  const lang = i18next.language;
  if (!tr.hasTranslation(t, 'title', lang)) {
    tr.lazy(t, ['title', 'content'], lang, { persist: (next) => STORE.write('tasks', 'update', next) })
      .then((r) => r.ok && !r.skipped && render());
  }
  return tr.readField(t, 'title', lang, { fallbackOrder: I18N_ORDER });
}
```

Render **first**, translate after. A screen that waits for a translation is a screen that
is blank for 300 ms on every row.

## 5. Pitfalls already solved

1. **Translating into all eleven languages on save.** §1.
2. **No `lang` on the record** means the original language is unknown, so text is
   round-tripped through translation even when it is already right.
3. **A short reply.** Cloud Translation returns one result per input; a shorter array
   would silently shift every later string onto the wrong source. Length is checked.
4. **The same title on twenty rows** firing twenty requests — in-flight deduplication by
   `(text, language)`.
5. **Unbounded concurrency** on a long list. One request at a time by default; `sweep` is
   bounded by `limit`.
6. **Language codes.** Cloud Translation wants `zh-TW` for Cantonese and `fil` for
   Tagalog; `API_CODE` maps them.
7. **Blocking the render.** `lazy` returns a promise the caller may ignore.
8. **Caching a failed translation** as the original, which can then never be retried —
   nothing is written unless the request succeeded.
9. **Empty strings billed.** Blank fields are filtered out before the request.

## 6. Reference

`reference/cache.md` — the cache shape, costs, and when to translate eagerly instead.

## 7. Test

```bash
npm test
```
