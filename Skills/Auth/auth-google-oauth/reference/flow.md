# Flow

```
 click → start()                     browser leaves the page
       → Google consent
       → provider → redirectTo#access_token=… | #error=…
 boot  → handleRedirect(location.hash)        BEFORE the auth client initialises
       → outcome 'session'
       → auth client picks the session out of the URL
       → afterSession(session, decide)        membership — auth-company-routing
       → 'ready' | 'redirect' | 'choose' | refused
```

## Redirect URL allow-list

Every URL must be registered **exactly**, in two places: the Google Cloud console
(Authorized redirect URIs) and the auth provider's own redirect allow-list.

| Environment | Register |
|---|---|
| Production | `https://app.example.com/`, and each `/c/<slug>` you return to |
| Preview | the preview origin, which changes per deployment — usually not worth it |
| Local | `http://localhost:5173/` |

Trailing slashes matter. Query strings do not need registering; fragments never reach the
server.

## Outcomes

| `handleRedirect` | Means | Do |
|---|---|---|
| `session` | tokens in the fragment | let the auth client consume them, then check membership |
| `recovery` | a password-reset link | mount the recovery form — **not** the dashboard |
| `cancelled` | user closed the window | return to the login screen silently |
| `error` | provider error | show `errorDescription`, audit it |
| `none` | ordinary page load | carry on |

## Identity linking

One person signing in with both email+password and Google is **one** auth user with two
identities, matched on the verified email. The source's project carries 9 users and 17
identities for exactly this reason.

Two practical consequences:

* Deleting "the Google login" deletes the user, not one identity.
* A Google sign-in that happens *before* a planned import of that same email creates a
  user with a different UUID, and the import then conflicts. Clean up test logins before
  migrating real accounts — this is a recorded incident in the source project, not a
  hypothetical.
