# Drive

## Scopes

| Scope | Reaches | Verdict |
|---|---|---|
| `drive.file` | files this app created or the user picked | **use this** |
| `drive.readonly` | everything the user can read | far too much |
| `drive` | everything, read and write | never, for a file exchange |

`drive.file` needs no Google verification review for an internal app and cannot read a
user's unrelated documents. The trade: the app cannot see a file dropped into the folder
by hand outside the app, which is why every folder it uses is one it created.

## Folder layout

```
<GDRIVE_FOLDER_ID>/            the company folder, configured once
  60928_2343 XA/               one per task, created on demand
    brief.pdf
    result-v2.xlsx
```

Named by Task ID (`module-task-id`), so the folder is identifiable from the task row and
from Drive's own search. `folderForTask` looks it up first and creates only when missing,
so it is safe to call before every upload.

## OAuth console

| Setting | Value |
|---|---|
| Application type | Web application |
| Authorized JavaScript origins | each exact origin, including `http://localhost:5173` |
| Authorized redirect URIs | **not needed** — GIS token flow uses the origin |
| Scopes | `.../auth/drive.file` |

`GDRIVE_CLIENT_ID` is a **public** identifier, not a secret: it belongs in shared settings,
unlike an API key (`integration-gemini-ai`). That is why the source stores it beside the
folder id rather than in the secrets table.

## Quotas

| Limit | Value |
|---|---|
| Queries per user | 12,000 per minute |
| Upload size (multipart) | 5 MB of payload — above that use resumable |
| File size | 5 TB |

The 5 MB multipart ceiling is the one that matters here: for anything larger, switch to
`uploadType=resumable`, which is three requests and needs its own retry handling. Most
briefs and spreadsheets are far below it.

A `403` carrying "rate" or "quota" is classified `rateLimited`; a `403` without it means
the token lacks access to that file — usually a folder created by someone else, which
`drive.file` cannot reach.

## Counterparties

```js
drive.counterparts(task, { me: 'YS', isOps: false })  // -> ['ERIC']  (the assigner)
drive.counterparts(task, { isOps: true })             // -> ['YS', 'JH']  (the assignees)
```

An admin uploading a brief notifies the people doing the work; a staff member uploading a
result notifies whoever assigned it. The person doing the uploading is never notified of
their own upload.
