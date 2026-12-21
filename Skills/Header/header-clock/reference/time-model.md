# Time model

## One clock

```
app time = wall clock in CONFIG.TZ  +  CONFIG.TZ_OFFSET_MIN minutes
```

Everything generated reads from it:

| Consumer | Uses |
|---|---|
| Header clock | `date`, `time`, `zone` |
| Task ID | `YMMDD_HHMM` from `zonedNow()` — see `module-task-id` |
| Daily report "today" | `ymd(zonedNow())` |
| Report month / signature date | `ymd()` and `formatLongDate()` |
| Daily slot reminders | `zonedNow().getHours()` vs the slot's `due` hour |
| Deadline comparison | `new Date(dueAt(task.due))` vs `Date.now()` |

`createdAt` / `updatedAt` stay **UTC ISO** — they are server-owned record metadata and must
not move when the display zone changes. Only *generated, displayed* times use the app clock.

## Zones offered

| IANA | Label | Why |
|---|---|---|
| `Asia/Ho_Chi_Minh` | ICT | Operating base |
| `Asia/Seoul` | KST | Head office |
| `Australia/Sydney` | AEST | Original default, kept for existing installs |
| `UTC` | UTC | Escape hatch when a customer's zone is not in the list |

The offset (`-720 … +720`) nudges the base zone by whole minutes for a customer whose
reference clock differs. `0` means exactly the base zone.

## "Any time" dates

| Stored | Means | Displayed | Compared as |
|---|---|---|---|
| `2026-10-22T17:00` | 17:00 that day | `2026-10-22 17:00` | that instant |
| `2026-10-22` | any time that day | `2026-10-22 · Any time` | `2026-10-22T23:59:59` |

Two consequences worth keeping: a clockless due is **not** overdue until the day ends, and
the on-time rating item (`setting-perf-items`) awards full marks for any submission that
day. Both fall out of `dueAt()`; do not special-case them at the call site.

## Rules

1. Never call `new Date()` for a *generated* time. Call `zonedNow(tz, off)`.
2. Never compare `task.due` directly. Wrap it in `dueAt()`.
3. Never format a date with `toLocaleDateString()` in the UI — that follows the browser,
   not the language the user picked. Use `formatDateTime` / `formatLongDate`, or
   `platform-date-time-picker`, which follows the app's language.
4. Store dates as `YYYY-MM-DD` or `YYYY-MM-DDTHH:MM`. No other shape is parsed.

## DST

`zonedNow()` resolves the zone per call, so a DST change is picked up on the next tick with
no restart. Sydney is the only offered zone that observes DST; the hour it skips or repeats
is handled by the browser, not by arithmetic here.
