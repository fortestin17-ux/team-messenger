---
name: integration-gemini-ai
description: Port an admin-entered AI API key with AES-256-GCM sealing at rest (PBKDF2-derived key, plaintext values from before sealing still readable), masked display, a health check stored as {ok, ms, at}, and a call wrapper that reports truncation, safety blocks, rate limits and unparsable JSON as distinct reasons instead of swallowing them. Use when storing a third-party API key entered in a UI, or when wiring Gemini / an LLM into a dashboard.
---

# Gemini integration

Source: Company Work Dashboard v3.4-22 — `const GEMINI` (`seal`, `open`, `_kek`,
`mask`, `test`, `call`). **Status: ported verbatim**, with the failure classification made
explicit.

## 1. API

| Member | Notes |
|---|---|
| `setKey(plain)` / `key()` / `mask()` / `has()` | seals on write, opens on read |
| `setModel(m)` / `model()` / `MODELS` | unknown stored model falls back |
| `setEnabled(on)` / `enabled()` | the off switch, independent of the key |
| `test()` / `health()` | reachability; stores `{ok, ms, at, reason}` |
| `call(prompt, {json, model, maxOutputTokens, signal})` | see §3 |
| `createSealer({appKey, salt})` / `maskKey(k)` | exported separately |

## 2. What the sealing actually buys — read this

The key is sealed with AES-256-GCM under a key derived by PBKDF2 (150,000 iterations)
from values that are **in the shipped bundle**. So:

| Threat | Protected? |
|---|---|
| Key sitting in plaintext in a settings row, copied into every backup and export | **yes** |
| Someone reading the database, a dump, or a support screenshot | **yes** |
| A non-admin who can read the settings row | yes — they also lack the row (RLS) |
| Anyone who can run the app's JavaScript | **no** — they can call `open()` |
| A determined attacker with the bundle | **no** |

It is defence in depth, not a secret store. If the key must be unreachable from the
browser, it does not belong in the browser: proxy the call through a server function and
keep the key in the server's environment. The source's own layout points the same way —
secrets live in a separate `workspace_secrets` table, admin-gated, precisely because the
settings row is readable by more people.

Design details worth keeping either way:

* A value **without** the `gcm1:` prefix is returned as-is, so an upgrade does not lock a
  workspace out of a key stored before sealing existed.
* A failed decrypt returns `''`, never a partial or a throw — a key sealed under another
  workspace's salt simply reads as absent.
* The audit records `'set'` / `'cleared'`, never the value, not even masked.

## 3. Failure reasons from `call()`

| Reason | Means | Do |
|---|---|---|
| `disabled` / `noKey` | not configured | show the settings card |
| `network` | offline, CORS, DNS | retry |
| `rateLimited` (429) | quota | back off |
| `http` | anything else, with the provider's message | report |
| `truncated` | hit `maxOutputTokens` mid-answer | **raise the limit or split the request** |
| `blocked` | safety filter | rewrite the prompt |
| `badJson` | JSON mode, unparsable reply | retry once, then report |
| `empty` | no text in the response | report |

`truncated` is the one that earns its place: the source raised `maxOutputTokens` to 65,536
because a multi-assignee, multi-language reply was being cut off and surfaced as a
*JSON syntax error* at the parse site — hours of looking in the wrong place.

## 4. Wiring

```js
const gemini = createGemini({
  config: () => CONFIG,
  sealer: createSealer({ appKey: CONFIG.APP_KEY, salt: CONFIG.SALT }),
  save: (p) => core.saveSecrets(p),            // the SECRETS table, not settings
  canEdit: isAdmin, audit: (e) => AUDIT.push(e),
});

keyInput.placeholder = await gemini.mask();     // never the full key
const r = await gemini.call(prompt, { json: true });
if (!r.ok) return toast.danger(t('gem.err.' + r.reason, { msg: r.message }));
```

## 5. Pitfalls already solved

1. **A truncated reply reported as bad JSON.** §3.
2. **Swallowing a failure into a plausible answer.** Every failure is a reason; nothing
   fabricates a result.
3. **Rendering the stored key.** `mask()` only — and the audit never carries it.
4. **A stored model that was retired** 404s every call; unknown falls back to the default.
5. **Fenced JSON.** Models wrap JSON in ``` despite `responseMimeType`; stripped.
6. **An upgrade locking out an existing key** — unprefixed values are read as plaintext.
7. **A failed decrypt throwing** during boot; it returns `''`.
8. **Health stored only in memory** — it is written as `{ok, ms, at}` so the card still
   says "last checked" after a reload.
9. **No abort.** Long generations need `signal`; it is passed through.

## 6. Reference

`reference/crypto.md` — the sealing format, the derivation, and the proxy alternative.

## 7. Test

```bash
npm test
```
