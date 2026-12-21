---
name: data-file-storage
description: Port private-bucket file storage — object paths that mirror the record key so one RLS policy covers both, signed URLs minted on demand and never stored, server-side copies so one upload attached to several records gives each its own object (a shared path means one delete destroys all of them), "bucket not created" told apart from "file too big", and per-file results on a multi-upload. Use when adding attachments, private file storage or signed-URL downloads.
---

# File storage

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/files.ts`, `pickFiles()`,
`fileErrText()`. **Status: ported verbatim**, with the audit helper added.

## 1. The path mirrors the record key

```
<workspaceId>/<appKey>/<module>/<uuid>-<safe name>
```

Records are keyed `workspace_id / app_key / module / id`. Making the object path the same
shape means **one** policy expression gates both — the storage policy calls the same
`private.can(workspace, module, action)` the records policies do. No second permission
model to keep in step.

It also makes a path self-describing: `parseObjectPath` tells you whose it is, which is
how `inScope()` can refuse to sign a path that arrived in a record from somewhere else.

## 2. A signed URL is never stored

It expires in an hour. Any copy saved into a record is a stale hint, and the symptom is a
file that works right after it is attached and 404s the next day. Mint one at the moment
of opening:

```js
const u = await files.url(f.path, { downloadName: f.name });
if (u.ok) window.open(u.url);
```

`downloadName` sets `Content-Disposition`, which is the only thing that forces a download
cross-origin — the HTML `download` attribute is ignored there.

## 3. One upload, several records → copy

`remove()` deletes the **object**, not a per-record reference. So attaching one upload to
three tasks by storing the same `path` three times means the first task to delete its
attachment destroys it for the other two. `copy()` gives each record its own object,
server-side, with no re-upload. This is exactly the AI fan-out case
(`module-task-assign`).

## 4. API

| Member | Notes |
|---|---|
| `validate(file)` / `upload(module, file)` | `empty` · `too_large` |
| `uploadMany(module, files, {limitCount})` | per-file results; `too_many` beyond the cap |
| `copy(module, source)` | §3 |
| `url(path, {downloadName})` | §2 |
| `remove(path)` / `removeMany(paths)` | best effort |
| `inScope(path)` / `parseObjectPath(path)` | before trusting a stored path |
| `audit(referenced, existing)` | `{missing, orphans}` |
| `messageKey(reason)` / `classifyStorageError(error)` | one mapping |

## 5. Pitfalls already solved

1. **"Bucket not found" shown as a file error.** It means the migration was not pushed.
   The source gave it its own code precisely so nobody shrinks a 39 KB image to get under
   a limit that is not the problem.
2. **Storing the signed URL.** §2.
3. **Sharing one path across records.** §3.
4. **`upsert: true` on upload** silently overwrites on a path collision. It is `false`, so
   a collision is an error.
5. **Unsanitised file names** in the path: spaces, slashes and non-ASCII break the object
   key. Sanitised and length-capped, with the extension kept (the slice takes the tail).
6. **A multi-upload failing as a block** loses the files that did upload.
7. **A failed delete failing the flow.** Best effort — an orphan is a cleanup job, not a
   user-facing error. `audit()` finds them later.
8. **Trusting a path from a record.** A restored or imported record can carry another
   workspace's path. `inScope()` before signing.
9. **A zero-byte file** uploads successfully and downloads as nothing; rejected as `empty`.

## 6. Reference

`reference/storage.md` — limits, the adapter, the bucket policy and cleanup.

## 7. Test

```bash
npm test
```
