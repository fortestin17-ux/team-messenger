# Staff record

```json
{ "code": "ERIC", "name": "Eric", "realName": "Eric Kim", "initial": "C",
  "team": "Admin", "sign": "data:image/png;base64,…", "active": true }
```

| Field | Rule |
|---|---|
| `code` | `^[A-Z0-9][A-Z0-9_-]{0,15}$`, upper-cased, **immutable**. The join key everywhere. |
| `name` | Display name. Shown in tables, pickers, reports, notifications. |
| `realName` | Legal name, printed on monthly reports where the display name is a nickname. |
| `initial` | 1–2 characters. Goes into the Task ID. Defaults to `name[0]`. |
| `team` | One of `setting-team-roles`; free text is preserved, never silently remapped. |
| `sign` | `data:image/*` base64, or `''`. |
| `active` | `false` hides them from pickers; lookups still resolve. |

## Why the initial matters

A Task ID ends `… <assigner initial><assignee initial>` — `60928_2343 XA`. Two people
sharing an initial make IDs ambiguous to read, though not to the system (the ID also
carries a timestamp and is de-duplicated; see `module-task-id`). Two characters are
allowed exactly to break those ties.

The field fills itself from the name while untouched, and stops the moment it is edited —
so the common case needs no thought and the tie-break case is possible.

## Signatures

Base64, inline, deliberately. A monthly report printed in March must still show the same
signature in December; a Storage signed URL lives one hour. They are a few kilobytes of
PNG, they ride the settings sync like the rest of the master, and they are included in a
settings backup with no bucket dependency (`data-backup-restore`).

Keep them small: strip to the ink, 150×56 or thereabouts, PNG with transparency. A photo
of a signature on paper at full camera resolution is 3 MB in a settings row that syncs on
every change.

## Drift between staff and accounts

`audit1()` returns:

* `orphanAccounts` — accounts whose `empCode` matches no staff record. They can sign in
  but have no identity in any module: their name resolves to the raw code.
* `unlinkedStaff` — staff with no account. Legitimate (a roster entry), but worth showing
  so an admin can see who cannot sign in.

Run it after an import or a migration; those are the two moments the link breaks.
