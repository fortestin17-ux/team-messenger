---
name: setting-staff-master
description: Port Settings › Staff master — the people list every other module refers to by code, kept deliberately separate from login accounts and linked only by the account's empCode, with auto-derived Task-ID initials, inline base64 signatures for reports, deactivate-instead-of-delete, and the delete guards (never the last admin, never yourself, account removed before the record). Use when building an employee master, staff directory or person registry in a dashboard.
---

# Settings › Staff master

Source: Company Work Dashboard v3.4-22 — `CONFIG.EMPLOYEES`, `setEmp()`, `empEdit()`,
`empSave()`, `empDel()`, `myEmp()`, `linkedAccountOf()`. **Status: ported verbatim.**

## 1. Two identities, one link

| | Staff record | Login account |
|---|---|---|
| Holds | code, name, real name, initial, team, signature, active | email, role, grants, uid |
| Lives in | workspace settings (`EMPLOYEES`) | the auth system + membership row |
| Keyed by | `code` (`ERIC`, `YS`) | `uid` |
| Linked by | — | `empCode` → staff `code` |

A person can be staff with no account (a name on a roster who files nothing), and an
account can exist with no staff record (an admin who does no assigned work). Collapsing
them into one row is what makes "delete the staff member" quietly mean "delete the login",
and makes a roster edit a security operation.

**`empCode` on the account is the single source of truth.** The source stopped using the
staff row's own `account` field for display precisely because the two could disagree.

## 2. The code

`^[A-Z0-9][A-Z0-9_-]{0,15}$`, upper-cased, immutable after creation. It appears in every
task's `assignees`, in daily reports, in monthly reports and in Task IDs. Renaming one
orphans all of that — so the UI disables the field on edit, and the way to retire a person
is `active: false`, not delete.

## 3. API

| Member | Notes |
|---|---|
| `rows()` | list for the table; a manager sees only staff who are not above them |
| `get` `name` `initial` `active` `mine` `accountOf` | lookups used across modules |
| `validate(draft,{isNew})` | `required` / `format` / `duplicate` / `tooLong` |
| `upsert(draft)` | derives the initial, trims, preserves the signature |
| `canDelete(code)` | `self` / `lastAdmin` — ask before showing the confirm |
| `remove(code,{deleteAccount})` | account first, then the record |
| `setActive(code,on)` | the preferred retirement |
| `move(index,±1)` | admin-only reorder |
| `setSignature(code,dataUrl)` | base64 only |
| `audit1()` | orphan accounts and unlinked staff — the two drift cases |

## 4. Wiring

```js
const staff = createStaffMaster({ config: () => CONFIG, users: () => AUTH.users,
  save: (p) => core.saveSettings(p), audit: (e) => AUDIT.push(e),
  viewer: () => AUTH.current, isAdmin, isManager });

// used everywhere else:
empName = (c) => staff.name(c);          // tables, reports, notifications
empInitial = (c) => staff.initial(c);    // module-task-id
myEmp = () => staff.mine();              // "is this task mine?"

delBtn.onclick = async () => {
  const g = staff.canDelete(code);
  if (!g.ok) return toast.warn(t('toast.' + g.reason));
  if (!await modals.confirm({ message: g.linked ? t('emp.delLinked', { id: g.linked.id }) : t('emp.del') })) return;
  await staff.remove(code, { deleteAccount: (a) => core.admin.deleteUser(a.uid) });
};
```

## 5. Pitfalls already solved

1. **Deleting the last admin**, or yourself, locks the workspace. Both guarded, with
   distinct reasons so the message can say which.
2. **Deleting the record but not the account** leaves a person who can still sign in and
   appears in no list. Account first; a failed account delete aborts the whole operation.
3. **Signatures as Storage objects** break every previously printed report when the signed
   URL expires (one hour). They stay inline base64 — small, and permanently embedded.
4. **Renaming a code** orphans tasks, reports and Task IDs. Immutable after creation;
   retire with `active: false`.
5. **Auto-initial overwriting a manual one.** It fills only while the field is untouched;
   `upsert` keeps an explicit value.
6. **A manager editing an admin's staff row** — `rows()` hides anyone whose linked account
   outranks them.
7. **Two sources for the link** (`account` on the staff row vs `empCode` on the account)
   drift. Only `empCode` is read; `audit1()` reports the drift that already exists.
8. **Deactivating hides history.** `active:false` removes someone from pickers but
   `name()` still resolves their code, so old reports stay readable.

## 6. Reference

`reference/record.md` — the fields, the initial rule, and the signature format.

## 7. Test

```bash
npm test
```
