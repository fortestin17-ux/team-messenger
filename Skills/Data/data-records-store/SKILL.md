---
name: data-records-store
description: Port the one-table JSONB record store — every module's documents in one table keyed by workspace/app/module/id, reads that page to the end, delta reads with a 5-second overlap so rows committed out of order are never skipped, soft deletes that travel as tombstones so clients learn about them, server-assigned revisions with conflicts surfaced rather than overwritten, size-batched imports, and an in-memory cache that ignores stale writes. Use when designing a multi-module document store, a sync cursor, or an offline-capable cache.
---

# Record store

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/records.ts` and the core
migration. **Status: ported verbatim**, including `PAGE_SIZE`, `DELTA_OVERLAP_MS` and the
import batch budget.

## 1. One table, seven modules

```sql
records(workspace_id, app_key, module, id)  →  data jsonb, rev, deleted, created_at, updated_at
```

| Benefit | |
|---|---|
| One set of RLS policies | not seven, drifting |
| One sync path | realtime, delta, cache — written once |
| One backup | `data-backup-restore` walks modules, not tables |
| A new module is a **column value** | no migration |

## 2. What it costs

| Cost | Mitigation |
|---|---|
| No per-field constraints | validate in the app; the shapes live in the module skills |
| No foreign keys between records | links are ids inside JSON, checked by the app |
| Queries cannot index a JSON field cheaply | filter in the client; the working set is small |
| A column with a different audience cannot be hidden | **move it to its own table** — `module-performance-index` §1 |

The last row is the one to take seriously: RLS protects a *row*, so anything with a
narrower audience than its record does not belong in `data`.

## 3. API

| Member | Notes |
|---|---|
| `list(module)` | live rows, paged to the end |
| `get(module, id)` | `{record, deleted}` — a tombstone is reported, not hidden |
| `delta(module, cursor)` | `{created, updated, deleted, cursor}` |
| `upsert(module, record)` | `{status:'ok'\|'conflict', record}` |
| `remove(module, id)` | soft delete |
| `importRows(module, rows)` | batched by bytes; per-batch failures |
| `purgeDemo()` / `resetAll()` | |
| `createRecordCache()` | `read` `get` `seed` `put` `drop` `applyDelta` `clear` |
| `rowToDoc` / `batchByBytes` | exported pure |

## 4. Pitfalls already solved

1. **A `select` with no range** stops at the server's default cap (often 1,000) and the
   application silently works on a prefix. Every read pages to the end.
2. **A delta with no overlap** skips rows. Two writers, or a slow transaction, can commit
   `updated_at` values out of order; once the cursor passes them they are never read.
   Five seconds back, every time.
3. **Hard deletes are invisible to a cursor.** A deleted row has no `updated_at` to find,
   so every other client keeps showing it forever. Tombstones, travelling as `deleted` ids.
4. **Last-write-wins in the cache.** A realtime event and a delta pull can arrive out of
   order; `put` ignores a lower `rev` than the one already held.
5. **Conflicts silently overwritten.** The RPC returns `conflict` with the server's
   version so the caller can merge — see `platform-dirty-guard` for the UI side.
6. **An unbounded import payload** is rejected whole. Batched by **bytes**, not rows: one
   task with an embedded attachment can be 2 MB.
7. **`created` vs `updated` measured against the cursor** marks every overlapped row as
   new. It is measured against the overlap point.
8. **Client-generated `rev` or timestamps.** All server-assigned, through the RPC — two
   clients with skewed clocks otherwise overwrite each other by accident.

## 5. Wiring

```js
const records = createRecordsRepository({ scope: { workspaceId, appKey: 'work' }, db: supabaseAdapter });
const cache = createRecordCache();

for (const m of DATA_MODULES) cache.seed(m, await records.list(m));

const d = await records.delta('tasks', cursor);
cache.applyDelta('tasks', d);
cursor = d.cursor;

const r = await records.upsert('tasks', draft);
if (r.status === 'conflict') return showConflict(r.record);
cache.put('tasks', r.record);
```

## 6. Reference

`reference/adapter.md` — the adapter contract, the SQL shape and the RPCs.

## 7. Test

```bash
npm test
```
