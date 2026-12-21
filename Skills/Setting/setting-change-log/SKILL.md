---
name: setting-change-log
description: Port Settings › Change history — the audit-trail viewer with before/after field diffs, filters by action, module, actor and date range, free-text search across the rendered summary, paging with a stable tiebreak, selection with bulk delete, and JSON/CSV export offered before anything is deleted. Use when building an audit log viewer, change history screen or activity feed for a dashboard.
---

# Settings › Change history

Source: Company Work Dashboard v3.4-22 — `setLog()`, `logRows()`, `logPick/PickAll`,
`logDelSelected/DelAll`, `openLog()`, `exportLog()`. **Status: ported verbatim**, with
CSV export and the field diff added.

## 1. Viewer, not writer

`data-audit-log` writes and stores the trail; this skill reads it. Separating them matters:
an append-only trail must be writable from everywhere (every module pushes entries) and
readable from exactly one screen, where the filtering, the diff rendering and the export
belong.

## 2. API

| Member | Notes |
|---|---|
| `page(filters, {page, size})` | `{rows, total, pages}`; newest first, stable tiebreak |
| `filter(filters)` | raw entries; `query` matches the **rendered summary** too |
| `view(entry)` | `{summary, changes:[{field, before, after}], notable, selected}` |
| `facets()` | distinct actions, modules and actors, built from the data |
| `toggle/selectPage/clearSelection/selected/selectedCount` | |
| `exportJson(filters)` / `exportCsv(filters)` | export what is **currently filtered** |
| `removeSelected()` / `clearAll({confirmed})` | admin only; clear-all needs `confirmed` |
| `diffFields(before, after)` / `summarise(entry)` | exported pure |

## 3. Wiring

```js
const log = createChangeLog({
  entries: () => AUDIT.list(), canDelete: isAdmin,
  remove: (ids) => core.audit.remove(ids), clear: () => core.audit.clear(),
});

const paint = () => { const p = log.page(filters, { page }); renderRows(p.rows); renderPager(p); };
exportBtn.onclick = () => download('audit.csv', log.exportCsv(filters));
clearBtn.onclick = async () => {
  const probe = await log.clearAll();                       // reports the count, deletes nothing
  if (!await modals.confirm({ message: t('log.clearAll', { n: probe.total }), danger: true })) return;
  await log.clearAll({ confirmed: true });
};
```

## 4. Pitfalls already solved

1. **Sorting by timestamp alone.** Entries written in the same millisecond reorder between
   renders, so paging repeats and skips rows. The tiebreak is the id.
2. **A `to` date excluding its own day.** `to: '2026-10-22'` compares against
   `2026-10-22T23:59:59.999Z`, or a same-day filter returns nothing.
3. **Search that only matches raw fields.** A user searches for what they can see —
   `query` also matches the rendered summary.
4. **Deleting with no export.** The trail is the only record; the UI offers JSON/CSV of
   the *current filter* first.
5. **Clear-all in one click.** The one action with no trail of its own, so it takes a
   two-step `confirmed` flag and reports the count first.
6. **Selection surviving a filter change** quietly deletes rows the user can no longer
   see. Clear the selection when filters change, or select only the visible page.
7. **Rendering the whole `before`/`after` blob.** A brand change carries a megabyte data
   URL; `summarise()` truncates and `diffFields()` shows only what moved.
8. **Hard-coded filter dropdowns** drift from the actions actually written. `facets()`
   builds them from the data.

## 5. Reference

`reference/entries.md` — the entry shape, the actions, and retention.

## 6. Test

```bash
npm test
```
