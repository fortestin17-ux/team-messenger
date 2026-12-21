# Demo lifecycle

## Stored state

| Key | Type | Meaning |
|---|---|---|
| `DEMO_MODE` | bool | Default **false**. Live mode is always the default. |
| `DEMO_EXPIRE_HOURS` | `0\|1\|3\|6\|12\|24\|48\|72` | `0` = never expires. Default `12`. |
| `DEMO_STARTED_AT` | UTC ISO | When it was switched on. The expiry anchor. |

Rows carry `demo: true`. Nothing else distinguishes them — same table, same module, same
RLS. That is deliberate: a separate table would need a parallel set of policies and would
drift from the real one.

## Visibility matrix

| | demo ON | demo OFF |
|---|---|---|
| Admin | sees demo + live | live only |
| Manager | live only | live only |
| Staff | live only | live only |

## Transitions

| From → to | Who | Side effects |
|---|---|---|
| OFF → ON | admin | sets `DEMO_STARTED_AT`, records an audit entry |
| ON → OFF (manual) | admin | purges demo rows, clears the stamp, audits with the count |
| ON → OFF (expired) | admin session | same, plus `label: 'demo auto-expire'` |
| ON → OFF (expired) | staff session | local flag off, local rows dropped, **no write** |

## Audit entries

```json
{ "action":"update", "module":"settings", "targetId":"demo-mode",
  "label":"demo auto-expire",
  "before":{"DEMO_MODE":true,"DEMO_STARTED_AT":"2026-10-22T01:00:00Z","DEMO_EXPIRE_HOURS":12},
  "after":"OFF · auto-expired after 12h · samples deleted: 37" }
```

The count goes in the entry because it is the only record that the rows existed — they are
gone by the time anyone reads the log.

## Seeding demo rows

Mark every seeded row `demo: true` at creation, in the same write path as real rows, so
they get the same ids, timestamps and RLS treatment. Do not bulk-insert server-side with a
different shape: the subtle differences (no `createdBy`, a different id format) are what
make a demo row behave oddly in exactly the screen you are demonstrating.

Everything that reads records must go through `filter()` — including exports
(`data-backup-restore`), search (`header-global-search`) and notifications
(`header-notification-center`). A demo row that leaks into a backup is the one that gets
restored over real data.
