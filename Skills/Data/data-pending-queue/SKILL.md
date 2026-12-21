---
name: data-pending-queue
description: Port the offline write queue — writes kept in browser storage when the server cannot be reached, retried only on network failures (a conflict or refusal would fail identically forever, so it is dropped and the server's copy wins), coalesced per record so only the final state is sent, flushed in order so a delete cannot overtake an edit, bounded by try count and storage quota, and keyed per company and per user. Use when adding offline support, a retry queue or optimistic writes.
---

# Pending write queue

Source: Company Work Dashboard v3.4-22 — `const PENDING`, `paintPending()`.
**Status: ported verbatim**, including the retry classification and `tries < 5`.

## 1. Only network failures are retried

| Failure | Retry? | Why |
|---|---|---|
| `network`, `timeout`, `offline`, `unknown` | **yes** | the request never arrived |
| `conflict` | no | the server has a newer version; it already won |
| `forbidden` | no | permission will not change by retrying |
| `invalid` | no | the payload is wrong and will stay wrong |
| anything unrecognised | **no** | fail closed: an unknown error retried forever is a loop |

A queue that retries everything grows without bound and keeps re-sending work the server
has already refused. The source's comment is blunt about it: on a conflict or refusal,
*"the server copy wins (already in the cache)"*.

## 2. API

| Member | Notes |
|---|---|
| `add(module, action, payload)` | `upsert` \| `delete`; **replaces** an earlier job for the same record |
| `flush()` | `{sent, kept, dropped, droppedJobs}`; one flush at a time |
| `drop(module, id)` / `clear()` | escape hatches for a stuck queue |
| `state` / `length` / `rows` | `{pending, oldest, flushing}` |
| `label(t, lastSyncAt)` | the header pill text |
| `reload()` | re-read after another tab wrote |
| `classify(error)` | exported pure |

## 3. Wiring

```js
const pending = createPendingQueue({
  storage: localStorage,
  key: `${LSC('pending')}:${session.user.id}`,      // company AND user — see §4.3
  upsert: (m, rec) => records.upsert(m, rec),
  remove: (m, id) => records.remove(m, id),
  online: () => navigator.onLine, signedIn: () => !!AUTH.current,
  onChange: (s) => paintPendingPill(s),
});

try { await records.upsert('tasks', draft); }
catch (e) { if (classify(e) === 'retry') pending.add('tasks', 'upsert', draft); else throw e; }

addEventListener('online', () => pending.flush());
sync.onState((s) => { if (s.status === 'live') pending.flush(); });
```

## 4. Pitfalls already solved

1. **Retrying a conflict** re-sends a losing write forever, and on each attempt it looks
   like the user's edit vanished. Dropped; the server's copy is already in the cache.
2. **Flushing out of order.** A delete queued after an edit must not be sent first.
   Strictly in order, one at a time.
3. **A key that is only per company, or only per user.** Shared-PC accounts flush each
   other's writes; a company-only key flushes company A's writes into B. Use **both**.
4. **Growing without a cap.** `tries < 5` and a storage-size guard that rolls back a write
   it cannot persist.
5. **Every keystroke queued separately.** A later write to the same record replaces the
   earlier job — only the final state matters — while keeping the original `at`, so the
   pill's "oldest" stays honest.
6. **Flushing while signed out** produces a cascade of 401s and drops everything.
   Refused before the first request.
7. **Overlapping flushes** send the same job twice. Guarded.
8. **No way out of a stuck queue.** `drop()` and `clear()`, surfaced in the UI.
9. **Another tab flushing** leaves this one showing a stale count — `reload()`.

## 5. Reference

`reference/queue.md` — the job shape, ordering, and what must not be queued.

## 6. Test

```bash
npm test
```
