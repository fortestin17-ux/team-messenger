# Entries

## Shape

```json
{ "id": 1861, "at": "2026-10-22T09:00:00Z",
  "actor": "u1", "actorName": "Eric",
  "action": "stage", "module": "tasks", "targetId": "t-26",
  "label": "60928_2343 XA → Approved",
  "before": "review", "after": "approved" }
```

| Field | Note |
|---|---|
| `id` | Server-assigned, monotonic. The sort tiebreak. |
| `at` | UTC ISO. Server time, not the app clock. |
| `actor` / `actorName` | Who. The name is denormalised so a deleted account still reads. |
| `action` | One of the known set, below. |
| `module` | Which feature. `settings` for every Settings card. |
| `targetId` | The record, or `emp:ERIC` / `brand` / `demo-mode` for settings targets. |
| `label` | A pre-rendered one-liner. When present it wins over the diff. |
| `before` / `after` | Objects → diffed field by field; scalars → shown as-is. |

## Actions

| Action | Written by | Notable |
|---|---|---|
| `create` `update` `delete` | every module | `delete` |
| `stage` | `module-task-stages` | |
| `login` | `auth-email-login` | |
| `denied` | any refused action — the permission trail | ✓ |
| `import` `restore` | `data-backup-restore` | ✓ |

`denied` matters more than it looks: it is the only record that someone *tried*. A run of
`denied` on one module is usually a permission that needs granting, not an intrusion.

## What must never be in an entry

* **Secrets.** Tokens and API keys — `integration-gemini-ai` records `'set'`/`''`, never
  the value.
* **Large payloads.** A brand logo data URL, a file's bytes. Record that it changed.
* **Message bodies.** `setting-admin-notice` stores the first 60 characters, because the
  text already lives in settings.

## Retention

The trail grows without bound — the source project had 1,697 rows at 225 records. Options,
in order of preference:

1. Leave it. A few thousand rows cost nothing and the trail is the point.
2. Export (`exportCsv`) on a schedule, then delete a date range.
3. Clear all — last resort, and the one action that leaves no trace of itself.

Deleting is admin-only and the UI must offer the export first. See `data-audit-log` for
the write side and the table's RLS.
