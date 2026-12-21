---
name: integration-google-drive
description: Port per-task Google Drive file exchange — a GIS token client with a non-interactive path that reuses a live token (and an interactive one only inside a click, so the popup is not blocked), a refresh margin so a token cannot expire mid-upload, one subfolder per task created on demand, multipart upload in a single request, a settings check that names exactly what is missing, and counterparty resolution for notifications. Use when adding Google Drive upload, OAuth token handling, or a shared-folder file exchange.
---

# Google Drive

Source: Company Work Dashboard v3.4-22 — `const GDRIVE`, `driveCounterparts()`,
`driveMissing()`, `driveBox()`. **Status: ported verbatim**, with folder-per-task,
multipart upload and the error mapping made explicit.

## 1. Why Drive, when there is already object storage

Object storage holds the **app's** files: attachments, signatures, the guide video
(`data-file-storage`). Drive is where the **counterparty** already works. A manager
uploads a brief; the staff member opens it in Drive, edits it there, and drops the result
back. That round trip is the feature — not storage.

So the two coexist, and the choice is about who touches the file next.

## 2. Tokens

| Call | Pops a window? | Use |
|---|---|---|
| `token({ interactive: false })` | no | every API call; reuses a live token |
| `token({ interactive: true })` | yes | **only inside a click handler** |

Calling the interactive path outside a user gesture gets the popup blocked, and the
failure arrives as `popupBlocked` rather than as anything obviously about popups. Tokens
are refreshed a minute early so one cannot expire mid-upload.

A `401` drops the cached token, so the next call re-asks instead of looping on a dead one.

## 3. API

| Member | Notes |
|---|---|
| `missing()` / `configured()` | `clientId` · `folderId` · `disabled` — names the gap |
| `token({interactive})` / `hasToken()` / `forgetToken()` | |
| `test()` | folder exists **and** is a folder; records health |
| `folderForTask(taskId, {create})` | one subfolder per task, reused |
| `upload(file, {folderId, name})` | multipart, one request |
| `listFolder(folderId)` | |
| `counterparts(task, {me, isOps})` | who to notify |
| `call(path, init)` | authorised fetch with the error mapping |

Reasons: `noClientId` · `noFolderId` · `disabled` · `gisUnavailable` · `popupBlocked` ·
`denied` · `badClientId` · `unauthorised` · `forbidden` · `rateLimited` · `notFound` ·
`notAFolder` · `network` · `http`.

## 4. Scope

`drive.file` — **only** files this app created or the user explicitly picked. Not
`drive`, which reads the user's entire Drive and turns a file-exchange feature into a
request for everything they own. The consequence to know: the app cannot see a file
someone dropped into the folder by hand unless it created the folder itself, which is why
`folderForTask` creates and reuses its own subfolders.

## 5. Wiring

```js
const drive = createDrive({ config: () => CONFIG, save: (p) => core.saveSettings(p) });

connectBtn.onclick = async () => {                 // inside a click — see §2
  const t = await drive.token({ interactive: true });
  if (!t.ok) return toast.danger(t('gd.err.' + t.reason));
};

const f = await drive.folderForTask(task.taskId);
const up = await drive.upload(file, { folderId: f.id });
if (up.ok) notify(drive.counterparts(task, { me: myEmp()?.code, isOps: guard.isOpsAdmin() }), up.file.link);
```

## 6. Pitfalls already solved

1. **Popup blocked.** §2 — the single most common Drive integration failure.
2. **A token expiring mid-upload.** Refreshed 60 s early.
3. **Looping on a revoked token** — a `401` clears the cache.
4. **"Not configured" with no detail.** `missing()` names `clientId` / `folderId` /
   `disabled`; the source added this for exactly that support question.
5. **A folder id that is a *file*.** `test()` checks `mimeType`, so a pasted document id
   fails with `notAFolder` instead of "upload failed".
6. **Resumable upload for small files** is two requests and can orphan a session.
   Multipart puts metadata and bytes in one.
7. **A quoted folder or task name** breaking the `q` query — apostrophes are escaped.
8. **Asking for `drive` scope.** §4.
9. **Loading GIS twice.** The loader is memoised.

## 7. Reference

`reference/drive.md` — scopes, the folder layout, quotas and the OAuth console settings.

## 8. Test

```bash
npm test
```
