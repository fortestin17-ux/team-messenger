# Module registry

## Entry

```js
tasks: { icon: '📋', label: 'Task History', order: 4, adminOnly: false, data: true }
```

| Field | Required | Meaning |
|---|---|---|
| key (object key) | ✓ | permission key **and** route. Lower-case, no spaces, never renamed. |
| `icon` | | Sidebar glyph. |
| `label` | ✓ | Shipped English name, the fallback when no i18n key resolves. |
| `order` | | Position for modules not in the admin's saved order. |
| `adminOnly` | | Hidden from non-admins; `settings` additionally opens for a manager. |
| `data` | | Holds records. Defaults from `DATA_MODULES`. |

The key is a contract: it appears in `records.module`, in `member_app_access`, in every
grant row and in the URL. Renaming one orphans data and permissions. Add a new key and
migrate instead.

## Shipped modules

| Key | Label | Records | Permission key |
|---|---|---|---|
| `calendar` | Work Calendar | planner, notes | `calendar` |
| `timetable` | Work Timetable | timetable | `timetable` |
| `daily` | Daily Report | daily | `daily` |
| `tasks` | Task History | tasks, ideas | `tasks` |
| `assign` | Task Assignment | assigns | `assign` |
| `perf` | Performance Index | — (derived) | `perf` |
| `settings` | Settings | — | admin / manager only |

`ideas` shares the `tasks` permission key deliberately: it is the same audience and the
same data sensitivity, and a separate key would have meant a migration for a feature that
is one more record type.

## Adding a module

1. Add the registry entry.
2. Add `nav.<key>` to every language pack (`platform-i18n-engine`).
3. Add the key to the permission matrix rows (`setting-permissions`) — it appears
   automatically, because the matrix iterates the registry.
4. Register the renderer in your own route table, not in the registry.
5. If it stores records, add it to `DATA_MODULES` or set `data: true`, so backup,
   restore and sync pick it up (`data-backup-restore`, `data-realtime-sync`).

Nothing else. If you find yourself editing a fourth list, that list should have been
reading the registry.

## Relationship to permissions

`visible()` calls `can(user, key, 'read')`. The grant shape, the manager rule and the
`'*'` wildcard live in `auth-role-guard`; the admin UI that writes them lives in
`setting-permissions`. The default `can` in this package is a faithful copy so the module
is usable standalone — in a real app, pass the real one.
