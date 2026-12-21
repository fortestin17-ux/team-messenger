# Queue

## Job

```json
{ "module": "tasks", "action": "upsert",
  "payload": { "id": "t1", "title": "…", "rev": 3 },
  "at": "2026-10-22T09:00:00Z", "tries": 1, "lastError": "network" }
```

`at` is when the write was **first** queued, kept across replacements so "oldest pending"
means what it says. `tries` counts failed flushes, not jobs.

## Ordering

Jobs flush in the order they were queued, one at a time. Two cases make that non-optional:

1. `upsert` then `delete` on the same record — reversing them resurrects it.
2. `upsert` on a parent then a child that references it.

A replacement keeps the **original position**, so coalescing cannot reorder anything.

## Storage key

```
<app>:pending:<workspaceId>:<userId>
```

Both parts are required:

* Without the workspace, company A's unsent writes flush into company B
  (`auth-company-routing`).
* Without the user, a shared PC flushes one person's writes under the next person's
  session — which RLS will reject, so they are then *dropped*.

## What must NOT be queued

| | Why |
|---|---|
| File uploads | the bytes are not in the queue; queue the record, re-upload the file |
| Auth operations | a sign-in cannot be replayed later |
| Anything with a server-assigned id | the id does not exist yet |
| Payloads over a few hundred KB | `localStorage` is ~5 MB **shared** with backups, read marks and preferences |

For an attachment, write the record with the file's path once the upload succeeds. A
queued record pointing at a path that was never uploaded is worse than a failed save.

## When to flush

| Trigger | Why |
|---|---|
| `online` event | the obvious one |
| sync status → `live` | the socket proving the server is reachable |
| after a successful manual write | the connection is demonstrably back |
| on sign-in | a queue from the last session |

Not on a timer: a queue that retries every 5 seconds while a server is down is noise, and
the `online` event already covers the case that matters.

## Interaction with the cache

Optimistic UI puts the record in the cache immediately, so the user sees their edit. If
the job is later **dropped** (conflict or refusal), the cache still holds the optimistic
version until the next delta pull replaces it with the server's. Pull after a flush that
dropped anything — `data-realtime-sync`'s `syncAll()` — or the user keeps seeing an edit
that no longer exists anywhere else.
