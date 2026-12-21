---
name: data-audit-log
description: Port the append-only audit trail writer — entries that can never fail the write they describe, secrets redacted and bulk values summarised before anything is stored, before/after reduced to the fields that actually moved, denied actions recorded because a refusal is the only trace that someone tried, batched flushing with the rows kept on failure, and a bounded buffer that sheds oldest. Use when adding an audit trail, change history or compliance log to an application.
---

# Audit log (writer)

Source: Company Work Dashboard v3.4-22 — `const AUDIT`, `src/lib/supabase/audit.ts`.
**Status: ported verbatim**, with batching, redaction and diffing added.
`setting-change-log` is the viewer.

## 1. Three rules

1. **Writing the trail must never fail the thing it records.** `push()` does not throw,
   does not return a promise to await, and a failed flush keeps the rows for next time. A
   trail that can block a save is a trail that gets switched off.
2. **No secrets, no payloads.** Admins read it and export it. Keys matching
   `token|secret|password|api_key|authorization|credential` are replaced; a base64 data
   URL becomes `«image/png 1248573B»`; a long string is truncated with its length.
3. **Record refusals.** `denied` is the only evidence that someone tried, and a run of
   them on one module almost always means a missing grant, not an intrusion.

## 2. API

| Member | Notes |
|---|---|
| `push(entry)` | fire-and-forget; returns the buffer length |
| `denied(module, targetId, label)` / `login(targetId)` | shorthands |
| `flush()` | `{ok, sent}`; rows kept on failure |
| `close()` | on sign-out and page hide |
| `entry(e)` | the built row, for testing |
| `sanitiseValue(v)` / `diffOnly(before, after)` | exported pure |
| `pending` / `droppedCount` | |

Actions: `create` `update` `delete` `stage` `login` `denied` `import` `restore`.

## 3. Wiring

```js
const audit = createAuditLog({
  write: (rows) => core.audit.insert(rows),
  scope: () => ({ workspaceId, appKey: 'work' }), user: () => AUTH.current,
});

audit.push({ action: 'stage', module: 'tasks', targetId: t.id,
             label: `${t.taskId} → approved`, before: 'review', after: 'approved' });

addEventListener('pagehide', () => audit.close());
```

Every skill in this library takes an `audit` callback: pass `audit.push`.

## 4. Pitfalls already solved

1. **`await audit.push(...)` in a write path.** One slow insert and every save is slow;
   one failed insert and every save fails. It is synchronous and swallows its own errors.
2. **A token in `after`.** Redacted by key, before the row is built — so it is never in
   memory as a row, never in a retry buffer, never in an export.
3. **A data URL in `before`.** A brand logo change wrote megabytes per save. Summarised to
   its type and length.
4. **Both whole objects stored** for a one-field change makes the log unreadable and large.
   `diffOnly` keeps the fields that moved.
5. **An entry per write, unbatched**, triples the write volume of a busy screen. Batched
   at 25 rows or 2 seconds.
6. **A failed flush losing the rows.** They go back at the **front**, preserving order.
7. **An unbounded buffer** on a long offline session. Capped at 500, shedding oldest,
   with `droppedCount` so the gap is visible rather than silent.
8. **Actor as a reference.** A deleted account must still read; `actorName` is
   denormalised at write time.
9. **A buffer that never ships** because the tab closed. `close()` on `pagehide`.

## 5. Reference

`reference/entries.md` — the row shape, what each module writes, and retention.

## 6. Test

```bash
npm test
```
