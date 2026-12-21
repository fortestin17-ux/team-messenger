# Reporting

## Row

```json
{ "workspaceId": "…", "appKey": "work", "at": "2026-10-22T09:00:00Z",
  "actor": "uuid|null", "name": "TypeError",
  "message": "Cannot read properties of undefined (reading 'code')",
  "stack": "TypeError: …\n  at taskTitle (app.js:7003:18)\n  …",
  "fingerprint": "Cannot read properties of undefined (reading 'code')|app.js:7003",
  "url": "https://app.example/c/acme", "route": "tasks",
  "version": "3.4-22", "language": "ko", "userAgent": "…" }
```

`route`, `version` and `language` are what make a report actionable: "only on the Korean
task list, only since 3.4-22" is a bug you can find.

## Table

```sql
create table public.client_errors (
  id bigserial primary key,
  workspace_id uuid not null, app_key text not null,
  at timestamptz not null default now(),
  actor uuid, name text, message text, stack text,
  fingerprint text, url text, route text, version text, language text, user_agent text
);
create index on public.client_errors (workspace_id, fingerprint, at desc);
```

Shape, not a drop-in. Insert-only for members; read restricted to admins. The index on
`fingerprint` is what turns a pile of rows into "this fault, 48 times, since Tuesday".

## Triage

```sql
select fingerprint, count(*), max(at), min(version), max(version)
from public.client_errors
where at > now() - interval '7 days'
group by 1 order by 2 desc limit 20;
```

Read it by fingerprint, never by row. One fault producing 400 rows is one bug; twenty
faults producing one row each is a different week's work.

## Retention

Errors age out of usefulness fast. Keep 30–90 days and delete the rest; nothing else in
the system references them. Unlike the audit trail (`data-audit-log`), there is no reason
to keep them indefinitely.

## What NOT to report

* **Handled failures.** A failed save that the UI already explained is not a crash; it is
  a toast (`shell-toast-modal`) and, if it matters, an audit entry.
* **Network failures.** They say more about the user's train than about the app. Report
  them only if you are measuring availability, and then as their own metric.
* **Validation errors.** They are the system working.
