---
name: header-notification-center
description: Port the header bell — notifications that are DERIVED from live data instead of stored in a table, with stable per-item keys, per-viewer read marks, admin-only "hide for good" with JSON export first, role-split rules (overdue, due within 36h, pending approval, unrated, new assignment, unread comments, missing daily report, draft approvals, today's agenda) and danger/warn/brand ranking. Use when building or debugging a notification centre, alert badge, or "unread" counter in a dashboard.
---

# Notification centre

Source: Company Work Dashboard v3.4-22, `const NOTIFY` (`app.js` L5564).
**Status: ported verbatim** — every rule, threshold, key shape and sort order is the
source's. Only the DOM and the direct `CONFIG`/`STORE` reads were lifted into `context()`.

## 1. The one design decision

**Notifications are derived, not stored.** `build()` recomputes the whole list from data
already in memory, every time. There is no notifications table, no fan-out job, no
write-on-event, and nothing can go stale: a task stops being overdue the instant it is
approved, by itself.

Everything else follows from that:

| Because the list is derived… | …the design must be |
|---|---|
| there is no row to flag as read | "read" is a per-viewer mark on a **key** |
| deleting cannot remove a row | "delete" = hide that key for good → **admin-only**, exportable first |
| the same task notifies twice | the key encodes the **state**: `cm:<id>:<last comment time>` |
| a daily thing must return tomorrow | the key encodes the **day**: `od:<id>:2026-10-22` |

Get the key shape wrong and you get the two classic bugs: a notification that can never be
dismissed, or one that is dismissed forever on its first appearance.

## 2. API

| Member | Notes |
|---|---|
| `build()` | Sorted, drop-filtered list. A throwing rule is skipped, never fatal. |
| `list()` | `build()` plus `seen` per item. |
| `unseen()` / `badge(n?)` | Count, and the `99+` display cap. |
| `markAllSeen()` / `markSeen(key)` / `isSeen(key)` | Read marks. |
| `drop(key, {allowed})` | Hide for good. **No-op unless `allowed` is true.** |
| `restore(key)` / `droppedKeys()` | Undo, and the audit list. |
| `exportJson()` | Snapshot the list before dropping any of it. |
| `prune()` | Forget read marks for keys no rule produces any more. |

Rules are exported individually (`dueRule`, `unreadCommentRule`, …) and as `DEFAULT_RULES`.
Compose: `rules: [...DEFAULT_RULES, myRule]`, or drop one you do not want.

## 3. Wiring

```js
const notify = createNotificationCenter({
  storage: localStorage,
  seenKey: LSC('ntSeen'), droppedKey: LSC('ntDropped'),   // per-company — see §6.5
  t: (k, v) => i18next.t(k, v),
  context: () => ({
    now: Date.now(), today: ymd(appNow()), hour: appNow().getHours(),
    me: AUTH.current, isAdmin: isAdmin() || isManager(),
    tasks: STORE.sync('tasks'), planner: STORE.sync('planner'),
    timetable: STORE.sync('timetable'), daily: STORE.sync('daily'), assigns: STORE.sync('assigns'),
    config: CONFIG, perfItems: perfItems(), slots: slotList(),
    isMine: (t) => (t.assignees || []).includes(myEmp()?.code) || t.assignerCode === myEmp()?.code,
    unreadVisible, unreadCount, empName, slotLabel, taskTitle,
    dueAt, t: (k, v) => i18next.t(k, v),
  }),
});

bell.onclick = () => { renderPanel(notify.list()); notify.markAllSeen(); paintBadge(); };
setInterval(() => paintBadge(notify.badge()), 60000);
```

`go` is data (`'settings'`, `{ task: id }`, `{ daily: [code, slot] }`), not a code string —
route it yourself. The source stored a JS snippet there; keeping that in a portable kit
would be an injection hole the moment a task title reached it.

## 4. Why "delete" is admin-only

A derived notification cannot be deleted, only suppressed. Suppression is permanent and
invisible to everyone else, so a staff member hiding "report not filed" would silently
switch off their own supervision. In the source only admins and managers may drop, and the
UI offers a JSON export first. `drop()` therefore refuses unless the caller passes
`{ allowed: true }` — pass your own role check, never a literal `true`.

## 5. Rules shipped

| Rule | Level | Who | Key |
|---|---|---|---|
| `adminNoticeRule` | danger | everyone | `an:<setAt>` |
| `pendingApprovalRule` | brand | admin | `ap:<id>:<submittedAt>` |
| `unratedRule` | warn | admin | `ev:<id>` |
| `dueRule` (overdue / ≤36 h) | danger / warn | admin + assignee | `od:` / `dl:<id>:<today>` |
| `newAssignmentRule` (<3 days) | brand | assignee | `nw:<id>` |
| `reportPendingRule` | brand | admin | `dr:<id>:<at>` |
| `draftPendingRule` | warn | admin | `as:<id>` |
| `missingDailyRule` | danger | self | `dm:<code>:<today>:<slot>` |
| `upcomingTodayRule` (4 + 4 cap) | plain | admin + owner | `tt:` / `pl:<id>:<today>` |
| `unreadCommentRule` | brand | party to the task | `cm:<id>:<last at>` |

Sort: `danger → warn → brand → plain`, then newest `at` first.

## 6. Pitfalls already solved

1. **Managers got no operational notifications** because the gate was `isAdmin()` alone.
   `ctx.isAdmin` must be "admin **or** manager".
2. **One broken rule emptied the whole bell.** Each rule runs in its own `try`.
3. **Uncapped agenda rules.** A busy day pushed every real alert off the panel; timetable
   and planner are capped at 4 each.
4. **`JSON.parse(localStorage…)` throws** on corrupted state and took the header with it.
5. **Read marks are per company.** Use a company-scoped key (`LSC`), or company A's marks
   silence company B's alerts. See `auth-company-routing`.
6. **Unbounded `seen` growth** — a year of per-day keys. Call `prune()` on login.
7. **A clockless due date** must come through `dueAt()`, or every such task is overdue the
   moment it is created. See `header-clock`.

## 7. Reference

`reference/context.md` — the full `context()` contract, key grammar, and how to add a rule.

## 8. Test

```bash
npm test
```

Covers: ranking and tie-break, role split, the 36-hour and 3-day windows, per-day key
rotation, comment keys changing on a new comment, caps, drop/restore gating, read marks,
prune, export, and a throwing rule not emptying the list.
