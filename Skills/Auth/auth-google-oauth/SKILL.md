---
name: auth-google-oauth
description: Port "Sign in with Google" — building an exact redirect URL from the live origin (the usual cure for redirect_uri_mismatch), reading the returned fragment before the auth client consumes it, telling a cancelled sign-in from a real error, keeping a recovery link from being mistaken for a sign-in, and refusing a valid Google account that has no membership. Use when adding, debugging or hardening OAuth / social sign-in in a dashboard.
---

# Google OAuth sign-in

Source: Company Work Dashboard v3.4-22 — `signInWithGoogle()`, the redirect handling in
`src/main.ts`, and the project record of a Google account that authenticated with zero
memberships and was correctly refused. **Status: ported verbatim**, with the fragment
classification made explicit.

## 1. OAuth is identity, not access

A successful redirect proves *who* someone is. It says nothing about whether they may use
this workspace. In this product that is the common case, not an edge one: anyone with a
Google account can complete the flow, and only an active membership lets them in.

```js
const s = await google.afterSession(session, (uid) => router.decide(uid, location.pathname));
if (!s.ok) return showNoAccess();     // audited as oauth:no_workspace
```

So the flow has **three** outcomes, not two: signed in with access, signed in without
access, not signed in.

## 2. API

| Member | Notes |
|---|---|
| `start({path, keepQuery})` | begins the redirect; the browser leaves the page |
| `handleRedirect(hash)` | `session` · `recovery` · `cancelled` · `error` · `none` |
| `afterSession(session, decide)` | membership check; audits either way |
| `buildRedirectTo(origin, {path})` | exact URL from the **live** origin |
| `readOAuthRedirect(hash)` | raw fragment read, exported pure |
| `messageKey(reason)` | one mapping |

## 3. Wiring

```js
const google = createGoogleLogin({ auth: supabaseAuth, audit: (e) => AUDIT.push(e) });

googleBtn.onclick = () => google.start({ path: location.pathname });   // come back where we were

// on boot, BEFORE the auth client runs:
const r = google.handleRedirect(location.hash);
if (r.outcome === 'recovery') return mountPasswordRecovery();
if (r.outcome === 'error') toast.danger(t('login.err.oauth', { msg: r.errorDescription }));
```

Register **every** exact redirect URL in the Google console and in the auth provider:
`https://app.example.com/`, plus `http://localhost:5173/` for development, plus each
`/c/<slug>` path you return to. A path that is not listed produces
`redirect_uri_mismatch` and nothing else.

## 4. Pitfalls already solved

1. **A stored origin.** Building the redirect from configuration instead of
   `location.origin` breaks on preview deployments and on localhost. `buildRedirectTo`
   validates the live origin and refuses anything that is not `https:` (or localhost).
2. **Reading the fragment too late.** The auth client consumes and clears `#…` on
   initialisation, so the error and the `type=recovery` marker are gone by the time your
   code looks. Read it first.
3. **A recovery link treated as a sign-in** drops the user into the dashboard without
   setting a password — and the recovery session then expires mid-session.
4. **`access_denied` reported as a failure.** The user closed the Google window; that is
   not an error to show in red.
5. **Treating a session as access** lets any Google account in. §1.
6. **State in a variable across the redirect.** The page is destroyed; anything that must
   survive goes in the URL (`path`, `keepQuery`).
7. **Open redirect.** `path` must start with a single `/` — `//evil.test` is refused.
8. **A "stray" Google account** created by a test login blocks a later import of the real
   account with the same email (a UUID conflict). Audit and clean those up before any
   user migration; the source hit exactly this.

## 5. Test

```bash
npm test
```
