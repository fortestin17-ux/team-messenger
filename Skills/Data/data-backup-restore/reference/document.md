# Document

```json
{ "_meta": { "format": "workspace-snapshot", "version": 1, "at": "2026-10-22T09:00:00Z",
             "company": "Company", "app": "work", "version": "3.4-22",
             "notIncluded": ["authUsers","storageObjects","auditLog","tombstones","taskScores"] },
  "planner": [ … ], "timetable": [ … ], "tasks": [ … ], "notes": [ … ],
  "reports": [ … ], "daily": [ … ], "assigns": [ … ],
  "members": [ { "id","name","empCode","role","active","grants" } ],
  "config": { "…": "every setting, secrets blanked" } }
```

`_meta.format` is what makes a foreign file refusable. Without it the restore is a guess,
and a guess that writes is the worst kind.

## A real backup

What this module produces, plus:

| Also needed | How |
|---|---|
| Auth users | the provider's admin export — ids, emails, identities |
| Storage objects | copy the bucket; paths are in the records |
| Audit log | its own table export (`data-audit-log`) |
| Task scores | its own table (`module-performance-index`) |
| Tombstones | the deleted rows of `records` |
| Secrets | **not** exported; re-enter them after a restore |

The source's own project documentation says this plainly: *"Backup migration must keep
both document and object bytes and Storage policies, not only the 11 public tables."*
A verified restore into an empty project is the only way to know a backup works.

## Restore order

```
1. (replace only) delete existing records
2. records, module by module
3. settings — with empty secrets dropped
4. reset sync cursors
5. re-enter secrets by hand
```

Settings last, on purpose: a half-restored set of records with the old settings is a
workspace that still works, while new settings over missing records is one that does not.

## Merge vs replace

| | `merge` | `replace` |
|---|---|---|
| Existing rows | upserted by id | **deleted first** |
| Rows not in the file | kept | gone |
| Use for | importing one module's data, topping up | restoring a known-good state |

`merge` cannot remove anything, so a record deleted after the snapshot was taken comes
back. That is usually what people want from "import"; it is not what they want from
"restore".

## Migrating between projects

1. Export from the source.
2. Export auth users and copy the bucket separately.
3. Create the target workspace, with the **same** workspace id if the records reference
   it in storage paths — otherwise every path must be rewritten.
4. Restore with `replace`.
5. Re-enter secrets, reset cursors, and sign in as a real user to verify.

Step 3 is the one that gets missed: a Storage path embeds the workspace id
(`data-file-storage`), so a new id orphans every attachment.
