---
name: setting-demo-mode
description: Port demo/sample-data mode — a visibility gate so demo rows reach administrators only (staff always see live data), an expiry DERIVED from stored timestamps so a closed tab cannot leave a workspace in demo, a countdown pill, server-side purge of the samples on the way out, and a write-back performed only by an admin session. Use when adding sample data, a demo/sandbox toggle, or a trial mode to a dashboard.
---

# Settings › Demo mode

Source: Company Work Dashboard v3.4-22 — `demoVisible()`, `liveFilter()`,
`demoExpiresAt()`, `expireDemoNow()`, `paintDemoExpiry()`, `toggleDemo()`.
**Status: ported verbatim**, including `DEMO_EXPIRE_CHOICES` and the audit shape.

## 1. Three rules

1. **Demo rows are visible only while demo is ON *and* the viewer is an admin.**
   Staff always see live data, whatever the workspace flag says — so a customer demo can
   never show a staff member fictional work as if it were theirs.
2. **Expiry is derived, not timed.** `DEMO_STARTED_AT + DEMO_EXPIRE_HOURS` vs now. A
   `setTimeout` dies with the tab; a stored timestamp does not. Closing the browser for a
   week and signing back in applies the expiry immediately.
3. **Only an admin session writes it back.** Other sessions stop *showing* the rows and
   nothing else — they have no permission to purge, and pretending otherwise produces a
   failed write on every staff login.

## 2. API

| Member | Notes |
|---|---|
| `on` / `visible()` | the flag / the gate |
| `filter(rows)` | drops `r.demo` rows unless visible — call before every render |
| `expiresAt()` `msLeft()` `expired()` `expireHours()` | derived from storage |
| `pill()` | `{show, text, soon}` — `soon` within five minutes |
| `choices()` | `[0,1,3,6,12,24,48,72]` hours; `0` = never |
| `enable({expireHours})` / `disable()` | admin only |
| `checkExpiry()` | call on login, on focus, from the countdown — idempotent |
| `schedule({onTick})` | second-by-second countdown, exact flip, returns its cancel |

## 3. Wiring

```js
const demo = createDemoMode({
  config: () => CONFIG, isAdmin, save: (p) => core.saveSettings(p),
  purge: () => core.records.purgeDemo(), dropLocal: () => STORE.dropDemo(),
  count: () => demoCount(), audit: (e) => AUDIT.push(e),
});

await demo.checkExpiry();                       // on sign-in, before the first render
const stopCountdown = demo.schedule({ onTick: paintPill });
addEventListener('focus', () => demo.checkExpiry());

const rows = demo.filter(STORE.sync('tasks'));  // every module, every render
```

## 4. Pitfalls already solved

1. **A `setInterval` as the source of truth** leaves a workspace in demo mode forever once
   the tab is closed. Derive from timestamps; the timer only paints.
2. **Clearing the flag without purging** leaves demo rows that reappear the next time
   anyone switches demo on — and that are silently included in exports.
3. **A staff session trying to purge** fails on RLS at every login. Local-only for them.
4. **A re-entrant expiry** firing from the countdown *and* from `focus` purges twice; a
   guard flag makes it idempotent.
5. **`demo` rows reaching an export.** `data-backup-restore` filters the same way; a
   backup containing sample rows is the one that gets restored over real data.
6. **A purge that fails** must not clear the flag — otherwise the rows are orphaned and
   invisible. The write-back happens only after the purge resolves.
7. **An unparsable `DEMO_STARTED_AT`** (hand-edited settings) would make `expiresAt()` NaN
   and the comparison always false; it returns `0`, meaning "no expiry", which the UI shows.

## 5. Reference

`reference/lifecycle.md` — the state table, the audit entries, and seeding demo rows.

## 6. Test

```bash
npm test
```
