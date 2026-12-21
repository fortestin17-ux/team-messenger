# Flow

```
 request(email)  → provider sends a link to  <origin><path>#access_token=…&type=recovery
 user clicks     → browser opens the app
 boot            → inspect(location.hash)      ← FIRST, before the auth client
                 → 'recovery' → clearHash() → mount the form
                 → the auth client has the recovery session
 complete(pw)    → updateUser({ password })
                 → signOut({ scope: 'global' })
                 → sign in normally
```

## Provider settings

| Setting | Value | Why |
|---|---|---|
| Redirect allow-list | the exact origin(s) the link returns to | otherwise the link dead-ends |
| Link expiry | ~1 hour | long enough for an inbox, short enough to matter |
| Single use | on | a link in an inbox is a password |
| Rate limit | per address and per IP | `request()` surfaces the 429 |

## Password rules

| Rule | Blocks? | Note |
|---|---|---|
| `length` ≥ 8 | **yes** | the only server-enforced rule |
| `hasLetter` | no | guidance |
| `hasNumberOrSymbol` | no | guidance |
| `notEmail` | no | the local part of the address in the password |
| `notCommon` | no | a short deny-list of the obvious ones |

Only length blocks, on purpose. A four-word passphrase fails `hasNumberOrSymbol` and is
far stronger than `P@ssw0rd`, which passes everything. Show the unmet rules; do not refuse
on them.

## Accounts with no mailbox

Test and service accounts created with a fake address cannot use this flow at all — the
link goes nowhere. The source records exactly this for its two test accounts. For those,
an admin sets the password directly through the admin API (`setting-staff-master` →
account handling), which is a different path with a different audit entry.

## What is audited

| Step | Entry |
|---|---|
| Link requested | `update · auth · <email> · reset-requested` |
| Password changed | `update · auth · <email> · password-changed` |

Never the password, never the token, and never "this address does not exist" — the audit
log is readable by admins and would reinstate the oracle.
