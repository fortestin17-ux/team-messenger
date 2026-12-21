---
name: auth-company-routing
description: Port multi-company (multi-tenant) routing on one deployment and one domain — the company chosen by the URL path /c/{slug}, with the slug treated as a request that the server answers only for an active member, the 0/1/many decision after sign-in (sign out / redirect / chooser screen), a canonical path, company-scoped browser storage keys, and a full page load on company switch. Use when serving several companies or tenants from one frontend, or debugging data or cache leaking between tenants.
---

# Multi-company routing

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/env.ts`, `LegacyCore.init`
and `signIn` in `src/legacy/core.ts`, the `/select-company` screen in `src/main.ts`.
**Status: ported verbatim.**

## 1. The rule

> **The slug is a request, never an authorisation.**

`/c/messenger` says which company the browser would like. `resolveWorkspace()` answers only
with a workspace this user is an **active member** of, and RLS re-checks every row
afterwards. Typing someone else's slug produces a redirect, not their data.

This is why the source removed `?company=`, `localStorage` and a build-time
`VITE_WORKSPACE_SLUG` from the choice: three ways to name a company is three places to get
the check wrong. One path, one resolver.

## 2. The 0 / 1 / many decision

`decide(userId, pathname)` — identical on boot and after sign-in, so the two can never
disagree:

| Membership | Outcome | What the app does |
|---|---|---|
| slug valid **and** a member | `ready` | render; canonicalise the path |
| 0 companies | `none` (`no_workspace`) | sign out, explain |
| 1 company, elsewhere | `redirect` | `location.assign('/c/<slug>')` |
| 1 company, already there but refused | `none` | membership is inactive, not a wrong path |
| several | `choose` | render `/select-company` |

## 3. API

| Member | Notes |
|---|---|
| `decide(userId, pathname)` | the table above |
| `slugOf` `pathOf` `urlOf` | `companySlugFromPath` / `companyPath` / `companyUrl` |
| `chooserLinks(companies, origin)` | `/select-company` rows — plain links, not buttons |
| `canonicalise(location, history)` | `/c/Messengertour` → `/c/acme`, no reload |
| `switchTo(slug, location)` | **full page load** — see §5.2 |
| `scopedKey(key, workspaceId)` / `COMPANY_SCOPED_KEYS` / `SHARED_KEYS` | storage scoping |

## 4. Browser storage must be scoped

```js
const LSC = (k) => scopedKey(`${APP}:${k}`, core.info().workspace?.id);
```

| Scoped per company | Shared across companies |
|---|---|
| `pending` (unsent writes), `cmtSeen`, `ntSeen`, `ntDropped`, `noticeSoundAt`, `lastSyncAt`, `taskBackups` | `theme`, `palette`, `lang`, `layoutMode`, `sidebarCollapsed` |

Unscoped company state is the leak that is hardest to see: company A's unsent writes
flushing into company B, or B's notifications silenced by A's read marks. UI preferences
are deliberately shared — nobody wants a different theme per company.

## 5. Pitfalls already solved

1. **Trusting the slug.** Covered in §1. The resolver, not the router, decides.
2. **Switching company client-side.** `switchTo()` is a real navigation: cache, Realtime
   subscriptions, pending queue and settings all restart. A soft switch leaves
   subscriptions open on the old workspace and a cache that looks right until it does not.
3. **A chooser made of buttons.** `/select-company` uses plain `<a href="/c/slug">` links,
   so middle-click and bookmarking work — and so the landing is a real page load.
4. **Case in the path.** `/c/Messengertour` is valid and canonicalised to lower case, because
   the database CHECK stores lower-case slugs.
5. **`decodeURIComponent` throwing** on a malformed `%` sequence takes the boot path with
   it; it is caught and treated as "no slug".
6. **Path traversal.** `..` and `/c/x/../y` fail `SLUG_RE`; only the first segment is read.
7. **Two decision paths** (boot and sign-in) drifting. One `decide()`.
8. **"One company, already there, still refused"** reported as a redirect loops the
   browser. It is `no_workspace` — the membership is inactive.

## 6. Reference

`reference/tenancy.md` — the resolver contract, the SQL shape, and the switch checklist.

## 7. Test

```bash
npm test
```
