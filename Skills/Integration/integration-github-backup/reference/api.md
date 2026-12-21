# GitHub Contents API

| Call | Endpoint |
|---|---|
| Repo info | `GET /repos/{owner}/{repo}` |
| Read file | `GET /repos/{owner}/{repo}/contents/{path}?ref={branch}` |
| Write file | `PUT /repos/{owner}/{repo}/contents/{path}` |

Headers on every call:

```
Accept: application/vnd.github+json
Authorization: Bearer <token>
X-GitHub-Api-Version: 2022-11-28
```

## The sha dance

```
read  -> { content: "<base64>", sha: "abc123" }
write -> { message, content: "<base64>", branch, sha: "abc123" }
```

* **Creating** a file: omit `sha`.
* **Updating**: `sha` is required, and must be the sha of the version you read.
* **Stale `sha`**: `409`/`422`. Someone else wrote in between — that is a real conflict.
  Pull, merge, push. Fetching a fresh sha and retrying is a silent overwrite.

## Size

| Threshold | Behaviour |
|---|---|
| > 1 MB | `GET contents` returns metadata with **empty** `content`. Use the Git Blobs API, or the raw URL, to read it. |
| > 40 MB | Warned here; `warning: 'large'` on a successful push. |
| > 100 MB | Rejected by the API. |

For a snapshot approaching 1 MB, the practical fix is to stop putting attachment bytes in
it (`data-backup-restore` keeps paths, not bytes) rather than to reach for the Blobs API.

## Token scopes

| Token | Needs |
|---|---|
| Fine-grained PAT | **Contents: Read and write** on that one repository |
| Classic PAT | `repo` (which is far broader — prefer fine-grained) |

Set an expiry. A token with no expiry stored in a browser settings row is the worst case
in every direction.

## Rate limits

5,000 requests/hour authenticated. A push costs two (read + write). Irrelevant for a
manual backup, worth knowing if you schedule one every minute — don't.

A `403` carrying "API rate limit exceeded" is classified as `rateLimited`; a `403` without
it means the token lacks permission on that repo.
