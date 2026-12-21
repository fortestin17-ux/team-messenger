---
name: integration-cloudflare-kv
description: Port snapshot storage in Cloudflare KV — token verification that catches an expired-but-valid token, put/get/delete on one key with the 25 MiB limit checked before the request, the envelope quirk where Cloudflare answers HTTP 200 with success:false, a Worker health ping authorised with the app's own token rather than the account API token, and eventual-consistency caveats. Use when storing application state in Cloudflare KV or wiring a settings-driven Cloudflare integration.
---

# Cloudflare KV

Source: Company Work Dashboard v3.4-22 — `const CLOUDFLARE` (`ok`, `verify`,
`workerPing`, `kvPut`). **Status: ported verbatim**, with get/delete, TTL and the
classification added.

## 1. KV vs a git repo

| | Cloudflare KV | GitHub repo |
|---|---|---|
| History | **none** — one value per key | every version, with diffs |
| Read latency | milliseconds, from anywhere | an API call |
| Consistency | **eventual** — up to ~60 s globally | immediate |
| Size | 25 MiB | 100 MB (1 MB to read back simply) |
| Good for | "the current state", read by a Worker | "every state", read by a human |

Use KV when something else needs to *read* the snapshot fast. Use a repo when a person
needs to *restore* from it. They are not alternatives; the source offers both.

## 2. Two quirks that cause real bugs

1. **Cloudflare answers `200` with `success: false`.** Checking `res.ok` alone treats a
   failure as a success. Every call here checks the envelope too.
2. **Eventual consistency.** A `get` immediately after a `put` can return the previous
   value, for up to about a minute. Never read back to confirm a write — the write's own
   result is the confirmation.

## 3. API

| Member | Notes |
|---|---|
| `configured()` | `{ok, missing}` |
| `verify()` | `status`; an expired token verifies as **inactive**, not as an error |
| `put({key, ttlSeconds})` | size checked before the request |
| `get({key})` | raw value, not the envelope; `notFound` · `badJson` |
| `remove({key})` | |
| `pingWorker()` | `{ms}`; `workerAuth` reason for 401/403 |
| `pagesUrl()` | the Pages project URL |

Reasons: `forbidden` · `incomplete` · `network` · `badToken` · `tokenInactive` ·
`forbiddenByCloudflare` · `notFound` · `rateLimited` · `tooLarge` · `badJson` ·
`workerAuth` · `http`.

## 4. Wiring

```js
const kv = createCloudflareKv({
  config: () => CONFIG, snapshot: () => backup.snapshot(),
  workerAuth: () => CONFIG.SECRET_TOKEN,          // the APP's token, never CF_API_TOKEN
  canUse: isAdmin, audit: (e) => AUDIT.push(e),
});

const v = await kv.verify();
if (!v.ok) return toast.danger(t('cf.err.' + (v.reason || 'tokenInactive')));
await kv.put({ key: `snapshot-${workspaceSlug}` });
```

## 5. Pitfalls already solved

1. **`success: false` on a `200`.** §2.1 — the single most common Cloudflare integration
   bug.
2. **An expired token** verifies fine at the HTTP level; `status` is checked, and the
   expiry date is returned so the card can say when.
3. **Sending `CF_API_TOKEN` to the Worker.** That token can reach the whole account; the
   Worker gets the app's own token instead. Worth stating in code, which it is.
4. **Reading back to confirm a write.** Eventual consistency makes that a coin flip.
5. **The values endpoint has no envelope** — it returns the raw body. Parsing it as the
   usual `{result, success}` yields `undefined` with no error.
6. **A 25 MiB value** rejected after uploading it. Checked first.
7. **One key for several workspaces** overwrites one company's snapshot with another's.
   Make the key carry the workspace (`auth-company-routing`).
8. **A TTL below 60 s** is refused by the API; clamped.

## 6. Reference

`reference/kv.md` — endpoints, limits, key naming and the Worker contract.

## 7. Test

```bash
npm test
```
