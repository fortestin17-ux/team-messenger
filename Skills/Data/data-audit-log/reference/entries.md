# Entries

```json
{ "workspaceId": "…", "appKey": "work", "at": "2026-10-22T09:00:00Z",
  "actor": "uuid", "actorName": "Eric",
  "action": "stage", "module": "tasks", "targetId": "t-26",
  "label": "60928_2343 XA → approved",
  "before": { "stage": "review" }, "after": { "stage": "approved" } }
```

| Field | Rule |
|---|---|
| `at` | server-ish time; the viewer sorts on it with `id` as the tiebreak |
| `actor` / `actorName` | id **and** name — the name survives a deleted account |
| `action` | one of the known set; anything else is stored as `update` |
| `module` | the feature, `settings` for every Settings card |
| `targetId` | record id, or `emp:ERIC` / `brand` / `demo-mode` for settings targets |
| `label` | ≤ 120 chars, pre-rendered; wins over the diff in the viewer |
| `before` / `after` | only the fields that changed, sanitised |

## What each module writes

| Module | Action | `targetId` |
|---|---|---|
| `module-task-stages` | `stage` | task id, with `label: '<taskId> → <stage>'` |
| `setting-brand` | `update` | `brand` — logo as `'set'`/`''`, never the bytes |
| `setting-permissions` | `update` | `permissions`, with a per-role summary |
| `setting-staff-master` | `create`/`update`/`delete` | `emp:<CODE>` |
| `setting-demo-mode` | `update` | `demo-mode`, with the purged count |
| `auth-email-login` | `login` / `denied` | the email |
| `auth-role-guard` | `denied` | whatever was refused |
| `data-backup-restore` | `import` / `restore` | counts, never the data |

## Retention

The trail grows without bound — the source's project carried 1,697 rows against 225
records. That is fine; a few thousand rows cost nothing and the trail is the point.

When it does need trimming: export first (`setting-change-log.exportCsv`), then delete a
date range. "Clear all" is the one action that leaves no trace of itself, which is why the
viewer makes it a two-step confirmation.

## Table

```sql
create table public.audit_log (
  id           bigserial primary key,
  workspace_id uuid not null,
  app_key      text not null,
  at           timestamptz not null default now(),
  actor        uuid, actor_name text,
  action       text not null,
  module       text, target_id text, label text,
  before       jsonb, after jsonb
);
create index on public.audit_log (workspace_id, app_key, at desc);
```

Shape, not a drop-in. **Insert-only** policies: nobody should be able to update a row of
the trail, and only an admin should be able to delete one. A log that its subject can edit
is not a log.
