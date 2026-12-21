# Sealing

## Format

```
gcm1:<base64 iv>:<base64 ciphertext>
```

* `gcm1` — version tag. A new scheme gets `gcm2` and both can be read during a migration.
* IV — 12 random bytes per seal, as AES-GCM requires. **Never reuse an IV with the same
  key**; `getRandomValues` per call is what guarantees that here.
* Ciphertext — AES-256-GCM, which authenticates as well as encrypts, so a tampered value
  fails to decrypt rather than returning rubbish.

## Derivation

```
material = PBKDF2-import("KEK/<salt>")
key      = PBKDF2(material, salt = "<appKey>/<salt>", 150000 iterations, SHA-256) -> AES-256
```

The `appKey` in the salt separates two apps on one deployment; the workspace's `salt`
separates two workspaces. Neither is secret — see SKILL.md §2 for what that means.

150,000 iterations costs roughly 50–150 ms in a browser. That is fine for a settings save
and a session-cached open; it is not fine to call per keystroke.

## Migrating to a real secret store

The honest upgrade path, in order:

1. **Proxy the call.** A server function holds the key in its environment and exposes
   `POST /ai/generate`. The browser never sees the key. This also fixes the quota problem:
   per-user rate limiting becomes possible.
2. **Keep the client card** for enabling, model choice and health — those are not secret.
3. **Rotate** the key that was in the browser. Anything a browser has held should be
   assumed known.

Until then, keep the key in the admin-gated secrets table (`workspace_secrets`), not in
the shared settings row: RLS is the protection that actually holds.

## Testing crypto

`createSealer({ crypto })` takes an injected `crypto`, so tests run under Node's WebCrypto
without touching globals. Round-trip, tamper, wrong-salt and unprefixed-plaintext cases
are all in `tests/`.

A deliberately **non**-deterministic property: sealing the same value twice produces
different ciphertext, because the IV is random. Any test that asserts equality of two
seals is testing the wrong thing.
