# Endpoints

| Call | Endpoint |
|---|---|
| Verify token | `GET /user/tokens/verify` |
| Put | `PUT /accounts/{account}/storage/kv/namespaces/{ns}/values/{key}` |
| Get | `GET …/values/{key}` — **raw body, no envelope** |
| Delete | `DELETE …/values/{key}` |

All authorised with `Authorization: Bearer <CF_API_TOKEN>`.

Every endpoint except `GET values` wraps its answer:

```json
{ "success": true, "errors": [], "messages": [], "result": { … } }
```

`success: false` can arrive with HTTP 200. Check both.

## Limits

| Limit | Value |
|---|---|
| Value size | 25 MiB |
| Key length | 512 bytes |
| Minimum TTL | 60 s |
| Writes per key | ~1/second sustained |
| Consistency | eventual, up to ~60 s globally |

The write-rate limit is worth noting: a snapshot pushed on every save will be throttled.
Debounce to at most once a minute, or push on an explicit action.

## Key naming

```
snapshot-<workspace-slug>          e.g. snapshot-acme
```

One deployment serves several companies (`auth-company-routing`), so a fixed key means
company B's snapshot overwrites company A's. Put the workspace in the key, and never read
a key you did not build from the current workspace.

## Token scope

A **custom token**, not a global API key:

* Account → *Workers KV Storage* → **Edit**, scoped to the one account.
* An expiry date.

`verify()` returns `expires_on`, so the settings card can warn before it lapses rather
than after.

## Worker contract

```
GET <CF_WORKER_URL>/health
Authorization: Bearer <the APP's token>
→ 200 { ok: true }
```

The Worker's token is the app's shared secret (`SECRET_TOKEN` / `API_KEY`), **not** the
Cloudflare API token — a Worker that receives an account-scoped token can do anything the
account can.

A `401`/`403` from the Worker is reported as `workerAuth`, which is a configuration
mismatch between the app and the Worker, not a Cloudflare problem.
