---
name: auth-password-recovery
description: Port the forgot-password flow — a request step whose answer is identical whether or not the account exists, reading the recovery fragment before the auth client consumes it so a reset link cannot drop the user into the dashboard, an expired-link outcome told apart from a real error, a password report that shows every unmet rule at once, and a global sign-out after the change. Use when adding or debugging password reset, recovery links, or set-new-password screens.
---

# Password recovery

Source: Company Work Dashboard v3.4-22 — `sendPasswordResetEmail()`,
`updateOwnPassword()`, `readAuthRedirect()`, `src/features/auth/PasswordRecovery.tsx`,
and the fragment check at the top of `src/main.ts`. **Status: ported verbatim.**

## 1. The ordering problem

A recovery link carries a **real session**. If the app boots normally, the user lands in
the dashboard with a session that expires shortly and a password they still do not know —
and the link is now spent.

```js
// src/main.ts — the first thing that runs, before the auth client initialises
const r = recovery.inspect(location.hash);
if (r.outcome === 'recovery') return mountRecoveryForm();
if (r.outcome === 'expired') return showExpired();
```

The auth client consumes and clears `#…` on initialisation. Read it first, or there is
nothing left to read.

## 2. The request step reveals nothing

`request()` returns the same `{ok:true, sent:true}` whether or not the address has an
account, and swallows provider errors — except a rate limit, which the user needs. A
different message for a known address is an account-existence oracle.

## 3. API

| Member | Notes |
|---|---|
| `request(email, {path})` | always `ok` except `invalid` / `rate_limited` |
| `inspect(hash)` | `normal` · `recovery` · `expired` · `error` |
| `complete(password, {confirm, email})` | `mismatch` · `weak` · `expired` · `reused` |
| `checkPassword(pw, {minLength, email})` | `{ok, strong, rules, failed}` |
| `clearHash(location, history)` | drop the token from the URL |
| `messageKey(reason)` | one mapping |

## 4. Wiring

```js
const recovery = createPasswordRecovery({ auth: supabaseAuth, audit: (e) => AUDIT.push(e) });

// 1. request
await recovery.request(email.value);
toast.ok(t('recover.sentIfExists'));          // same message, always

// 2. boot — before anything else
const r = recovery.inspect(location.hash);
if (r.outcome === 'recovery') { recovery.clearHash(location, history); mountForm(); }

// 3. set
const res = await recovery.complete(pw.value, { confirm: pw2.value, email });
if (!res.ok) return toast.warn(t(recovery.messageKey(res.reason)));
go('/');                                       // now signed out everywhere else
```

## 5. Pitfalls already solved

1. **Booting the app on a recovery link.** §1 — the single most common bug in this flow.
2. **"No account with that email."** An oracle. One message for every outcome.
3. **An expired link reported as a crash.** A link used twice, or opened days later, has a
   specific outcome and a specific message.
4. **The token left in the URL** survives a reload, a screenshot and the browser history.
   `clearHash()` right after mounting the form.
5. **Validating the password one rule at a time** makes the user guess. `checkPassword`
   reports every unmet rule at once, and only `length` blocks — a long passphrase should
   not fail a symbol regex.
6. **No confirm field.** A typed-once new password that was mistyped locks the account out
   for real; `confirm` is checked before anything is sent.
7. **Staying signed in elsewhere.** A reset usually means the old password leaked;
   `complete()` signs out globally, best effort.
8. **A redirect URL built from configuration** rather than the live origin fails on
   preview deployments — same rule as `auth-google-oauth`.

## 6. Reference

`reference/flow.md` — the sequence, the provider settings, and the password rules.

## 7. Test

```bash
npm test
```
