# Storage and providers

## Limits

| Limit | Value | Where it comes from |
|---|---|---|
| `MAX_VIDEO_BYTES` | 200 MB | The bucket's `file_size_limit`. |
| Record attachment | 3 MB | A different path — attachments are embedded in a record. |
| Signed URL life | 1 hour | Mint per view, never store. |

If the bucket's limit is `NULL` (unset), the project default applies and a 200 MB upload
can fail server-side after a long wait. Set the bucket limit explicitly to match.

## Object path

```
<workspace_id>/<app_key>/planner/<uuid>-<filename>
```

Scoped by workspace, so two companies on one deployment cannot see each other's guide, and
`data-backup-restore` must copy the bucket as well as the tables to carry it over.

## Providers

| Provider | Accepted | Embed |
|---|---|---|
| YouTube | `watch?v=`, `youtu.be/`, `/embed/`, `/shorts/` | `youtube-nocookie.com/embed/<id>` |
| Vimeo | `vimeo.com/<id>`, `vimeo.com/video/<id>` | `player.vimeo.com/video/<id>` |
| Loom | `loom.com/share/<id>` | `loom.com/embed/<id>` |
| anything else `https:` | stored as a plain link | opened in a new tab |

`youtube-nocookie.com` is chosen over `youtube.com`: the staff dashboard should not set
advertising cookies on every PC that opens the Work Calendar.

Adding a provider is one entry in `PROVIDERS`: a regex capturing the id and an `embed`
function. Keep the regex anchored at the start, or a link in a sentence matches.

## Cleanup

Replacing or removing a guide deletes the previous object **after** the settings write
succeeds, and a failed delete is swallowed. That trades a possible orphan for never losing
a working guide — the right way round, but it means orphans accumulate.

```sql
-- objects under planner/ that no workspace_settings row points at
select o.name
from storage.objects o
where o.bucket_id = 'work-files'
  and o.name like '%/planner/%'
  and not exists (
    select 1 from public.workspace_settings s
    where s.data->'TUTORIAL_FILE'->>'path' = o.name
  );
```

Review before deleting: the same prefix also holds calendar attachments.
