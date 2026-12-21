# `context()` contract

`build()` calls `context()` once per build and hands the result to every rule. Returning
an object without `me` yields an empty list — nobody is signed in.

| Field | Type | Used by |
|---|---|---|
| `now` | `number` (ms) | `dueRule`, `newAssignmentRule`, `adminNoticeRule` |
| `today` | `'YYYY-MM-DD'` in **app time** | day-scoped keys, daily, agenda |
| `hour` | `0–23` in app time | `missingDailyRule`, `upcomingTodayRule` |
| `me` | `{ id, code, … }` | everything; falsy ⇒ empty list |
| `isAdmin` | `boolean` | **admin OR manager** — see SKILL.md §6.1 |
| `tasks` `planner` `timetable` `daily` `assigns` | arrays | the rules named after them |
| `config` | object with `ADMIN_NOTICE` | `adminNoticeRule` |
| `perfItems` | `[{id, auto}]` | `unratedRule` (manual items only) |
| `slots` | `[{key,n,label,due}]` | `missingDailyRule` |
| `isMine(row)` | `boolean` | `dueRule`, `newAssignmentRule`, `upcomingTodayRule` |
| `unreadVisible(t)` / `unreadCount(t)` | | `unreadCommentRule` — see `module-task-comments` |
| `empName(code)` / `slotLabel(key)` / `taskTitle(t)` | `string` | descriptions |
| `dueAt(s)` | `string` | `dueRule` — see `header-clock` |
| `t(key, vars)` | `string` | all titles |

Everything is read, never written. A rule that mutates `ctx` will corrupt the next build.

## Key grammar

```
<prefix>:<identity>[:<state>]
```

| Prefix | Identity | State | Re-notifies when |
|---|---|---|---|
| `an` | — | `setAt` | the admin posts a new notice |
| `ap` | task id | `submittedAt` | the task is re-submitted after a revision |
| `ev` | task id | — | never (one unrated reminder per task) |
| `od` / `dl` | task id | `today` | each new day it is still late / due |
| `nw` | task id | — | never |
| `dr` | report id | `at` | the report is edited |
| `as` | draft id | — | never |
| `dm` | emp code | `today` + slot | each day the slot is missed |
| `tt` / `pl` | row id | `today` | each day it is scheduled |
| `cm` | task id | last comment `at` | every new comment from someone else |

Choosing the state segment is the whole design. Too coarse and the notification can never
come back; too fine and "mark read" never sticks.

## Adding a rule

```js
const staleDraftRule = (ctx, add) => {
  if (!ctx.isAdmin) return;
  for (const d of ctx.assigns || []) {
    if (d.status !== 'draft') continue;
    const days = Math.floor((ctx.now - Date.parse(d.createdAt || 0)) / 86400000);
    if (days < 7) continue;
    add({ lv: 'warn', icon: '🕸', title: ctx.t('nt.staleDraft'), desc: `${days}d`,
          at: d.createdAt, go: 'assign', key: `sd:${d.id}:${ctx.today}` });
  }
};
const notify = createNotificationCenter({ rules: [...DEFAULT_RULES, staleDraftRule], context });
```

Checklist for a new rule: role gate first and cheapest; a `key` that encodes state; a
`lv` from `LEVELS`; a cap if the source collection is unbounded; `at` as an ISO string or
`''` so the sort is stable; `go` as data, never a code string.

## Sound

Firing a chime on a *new* notification is `notify-sound-alerts`, not this skill. The usual
wiring is: compare `unseen()` before and after a sync; if it rose, play the trigger whose
key matches the most severe new item.
