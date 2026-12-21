---
name: integration-github-backup
description: Port snapshot backup to a file in a GitHub repository — UTF-8 safe base64, the sha fetch that makes an update possible and a stale sha a real conflict rather than a silent overwrite, a public-repo warning, size limits (the Contents API stops returning content above ~1 MB), and failure reasons split into badToken / rateLimited / notFound / conflict. Use when backing up application state to a git repo, or wiring a settings-driven GitHub integration.
---

# GitHub backup

Source: Company Work Dashboard v3.4-22 — `const GITHUB` (`ok`, `api`, `test`, `pull`,
`push`) and `snapshot()`. **Status: ported verbatim**, with the error classification and
the size guards added.

## 1. Why a repo

One `PUT` buys version history, a diff per sync, and restore from any point — with no
infrastructure to run and nothing to pay for. For a workspace snapshot of a few megabytes
that is a very good trade.

## 2. What it is not

| | |
|---|---|
| **Not** a complete backup | A snapshot carries records, settings and members — **not** auth users, not storage objects, not the audit trail. See `data-backup-restore`. |
| **Not** encrypted | Anyone with repo access reads everything in it. Use a **private** repo; `test()` warns when it is public. |
| **Not** a secret store | The snapshot must strip tokens before it is written. The source blanks `GH_TOKEN`, `CF_API_TOKEN`, `SECRET_TOKEN`, `API_KEY` and connector keys. |
| **Not** unlimited | The Contents API stops returning `content` above ~1 MB and refuses files above 100 MB. |

A personal access token in browser settings is itself a risk: anyone who can run the app's
JavaScript can read it. For anything beyond a convenience backup, push from a server.

## 3. API

| Member | Notes |
|---|---|
| `configured()` | `{ok, missing:[...]}` |
| `test()` | repo name, default branch, `private`, `warning: 'publicRepo'` |
| `pull()` | `{data, sha, size}`; `notFound` · `tooLargeToRead` · `badJson` |
| `push({message, sha})` | fetches the sha first unless given one |
| `historyUrl()` | link to the file's commit history |
| `toBase64` / `fromBase64` | UTF-8 safe, exported |

Reasons: `forbidden` · `incomplete` · `network` · `badToken` · `rateLimited` ·
`forbiddenByGithub` · `notFound` · `conflict` · `tooLarge` · `tooLargeToRead` · `badJson`.

## 4. Wiring

```js
const gh = createGithubBackup({
  config: () => CONFIG, snapshot: () => backup.snapshot(),   // data-backup-restore
  canUse: isAdmin, audit: (e) => AUDIT.push(e),
});

const t = await gh.test();
if (t.warning === 'publicRepo') toast.danger(t('gh.publicRepo'));

const r = await gh.push();
if (r.reason === 'conflict') toast.warn(t('gh.conflict'));    // someone else pushed
```

## 5. Pitfalls already solved

1. **`btoa` on non-ASCII throws.** A Korean or Vietnamese task title breaks the naive
   encoder; `toBase64` round-trips UTF-8 through `encodeURIComponent`.
2. **Pushing without the sha** is rejected by GitHub for an existing file. It is fetched
   first.
3. **Retrying a conflict blindly** overwrites whatever the other writer stored. `409`/`422`
   is surfaced as `conflict` for the caller to resolve.
4. **A snapshot over ~1 MB** comes back with empty `content` — not an error, just no data.
   Reported as `tooLargeToRead`, and the `sha` is kept so a push still works.
5. **A corrupt file blocking every future push.** `badJson` still yields the sha, so the
   file can be overwritten.
6. **A public repo** turns a backup into a data leak. `test()` says so.
7. **Tokens inside the snapshot.** The snapshot builder must blank them — this module
   writes whatever it is handed, so the stripping belongs upstream and is tested there.
8. **`403` meaning two things** — rate limit, or no permission. Split by the message.
9. **A path with slashes** must keep them while escaping everything else.

## 6. Reference

`reference/api.md` — the endpoints, the sha dance, and token scopes.

## 7. Test

```bash
npm test
```
