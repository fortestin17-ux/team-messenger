---
name: auth-email-login
description: Port email + password sign-in — the four-way failure classification (bad_credentials / rate_limited / network / unknown) that decides what the user is told, email normalisation so one address is one account, a local attempt throttle that only counts credential failures, deliberate non-disclosure of which emails exist, and a local-scope sign-out that does not end the session on the user's other devices. Use when building or debugging a login form, auth error messages, or sign-out behaviour.
---

# Email + password sign-in

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/auth.ts`,
`src/lib/supabase/errors.ts`, `AUTH.login` in `public/legacy/app.js`.
**Status: ported verbatim**, with the attempt throttle added.

## 1. The classification is the feature

Calling a sign-in endpoint is three lines. Deciding what happened is the work:

| Reason | Cause | What to show | Retry? |
|---|---|---|---|
| `bad_credentials` | wrong password · no such user · unconfirmed email | "Check your email and password" | yes |
| `rate_limited` | too many attempts (server or local) | "Try again in N seconds" | after a wait |
| `network` | offline, DNS, CORS, timeout | "Cannot reach the server" | immediately |
| `unknown` | anything else | "Something went wrong" + report it | maybe |

Collapsing these into one message is the difference between "check your password" and
twenty minutes of confusion while the Wi-Fi is down.

## 2. Non-disclosure is deliberate

"Wrong password", "no such user" and "email not confirmed" all map to `bad_credentials`.
Telling them apart on screen tells an attacker which addresses exist. The distinction goes
to the audit log (`action: 'denied'`, `label: <reason>`), not to the user.

## 3. API

| Member | Notes |
|---|---|
| `validate(email, password)` | `required` / `format`; never sends an invalid form |
| `signIn(email, password)` | `{ok:true, session}` or `{ok:false, reason, retryInMs}` |
| `lockoutMsLeft(email)` / `resetThrottle(email)` | |
| `messageKey(reason)` | one mapping, so screens cannot disagree |
| `signOut({scope})` | `'local'` by default; a missing session is success |
| `getSession()` / `onAuthStateChange(fn)` | pass-through |
| `isValidEmail` / `normalizeEmail` / `classifySignInError` | exported pure |

## 4. Wiring

```js
const login = createEmailLogin({ auth: supabaseAuthAdapter, audit: (e) => AUDIT.push(e) });

form.onsubmit = async (ev) => {
  ev.preventDefault();
  const r = await login.signIn(emailEl.value, pwEl.value);
  if (r.ok) return afterSignIn(r.session);              // → auth-company-routing
  toast.warn(t(login.messageKey(r.reason), { s: Math.ceil((r.retryInMs || 0) / 1000) }));
};
```

The adapter is four methods — `signInWithPassword(email, password)`, `signOut({scope})`,
`getSession()`, `onAuthStateChange(cb)` — so the same module runs on Supabase, Firebase or
your own endpoint.

## 5. Pitfalls already solved

1. **Case-sensitive emails.** `Eric@Co.com` and `eric@co.com` become two accounts, and the
   second cannot see the first's data. Normalise before anything else.
2. **Sending an invalid form** burns the account's real rate limit on a typo.
3. **Counting network failures as attempts** locks someone out of their own account on a
   flaky connection. Only `bad_credentials` counts.
4. **A client throttle presented as security.** It is a UX guard; the server must rate
   limit too. Stated in the code, so nobody removes the server side later.
5. **`signOut` throwing on an already-expired session** leaves a dead "Sign out" button.
   A missing session *is* the desired state.
6. **Global sign-out by default** ends the session on the user's phone when they leave a
   shared PC. `'local'` is the default; `'global'` is a deliberate "sign out everywhere".
7. **Each screen inventing its own error text.** One `messageKey` mapping.
8. **Logging the password or the full error object.** The audit entry carries the email
   and the reason, nothing more.

## 6. Reference

`reference/adapter.md` — the adapter contract and a Supabase implementation.

## 7. Related

`auth-google-oauth` (the other way in) · `auth-password-recovery` (the way back) ·
`auth-company-routing` (where sign-in lands) · `auth-role-guard` (what they may then do).

## 8. Test

```bash
npm test
```
