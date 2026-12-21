# Storage

## Limits

| Limit | Value | Where it comes from |
|---|---|---|
| Record attachment | 3 MB | the record syncs on every change |
| Files per record | 20 | UI and payload sanity |
| Bucket ceiling | 200 MB | the bucket's `file_size_limit` |
| Signed URL | 1 hour | long enough for one sitting |

The 3 MB attachment limit is a *product* choice, not a storage one: the bucket will take
200 MB, but a record carrying twenty 3 MB files is a 60 MB row in a table that syncs. The
guide video (`setting-video-guide`) deliberately bypasses it, because it is a settings
object, not a record attachment.

## Adapter

```ts
interface StorageAdapter {
  upload(path, file, opts: { contentType, upsert }): Promise<void>;
  copy(from: string, to: string): Promise<void>;
  createSignedUrl(path, ttlSeconds, opts?: { download?: string }): Promise<string>;
  remove(paths: string[]): Promise<void>;
}
```

```js
const supabaseStorage = {
  upload: async (path, file, o) => { const { error } = await sb.storage.from(BUCKET).upload(path, file, o); if (error) throw error; },
  copy: async (from, to) => { const { error } = await sb.storage.from(BUCKET).copy(from, to); if (error) throw error; },
  createSignedUrl: async (path, ttl, o) => {
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(path, ttl, o);
    if (error) throw error;
    return data.signedUrl;
  },
  remove: async (paths) => { const { error } = await sb.storage.from(BUCKET).remove(paths); if (error) throw error; },
};
```

Throw the provider's error untouched — `classifyStorageError` reads its message and status,
and "Bucket not found" only survives if nothing wraps it.

## Bucket policy

```sql
-- private bucket; the same permission function the records policies use
create policy "work-files read" on storage.objects for select using (
  bucket_id = 'work-files'
  and private.can((storage.foldername(name))[1]::uuid, (storage.foldername(name))[3], 'read')
);
```

Shape, not a drop-in. `storage.foldername(name)` splits the path, which is exactly why the
path mirrors the record key: segment 1 is the workspace, segment 3 is the module.

## Cleanup

Objects outlive their records unless something deletes them:

| When | Do |
|---|---|
| A record's attachment is removed | `remove(path)` — best effort |
| A record is deleted | `removeMany(paths)` from the record before dropping it |
| An idea is promoted to a task | **do not** remove — both records now reference the files (`module-ideas-box`) |
| Periodically | `audit(referenced, existing)` |

```js
const { missing, orphans } = files.audit(
  allRecords.flatMap((r) => (r.files || []).map((f) => f.path)),
  await listBucketPaths(),
);
```

`missing` is the serious one: a record pointing at an object that is gone. The source's own
project found five such references in live daily reports. Review before deleting anything
from `orphans` — a path belonging to a record you did not include in `referenced` looks
like an orphan and is not.
