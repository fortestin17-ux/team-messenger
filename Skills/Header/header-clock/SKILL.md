---
name: header-clock
description: Port the dashboard header clock — one app-wide clock built from a configured IANA time zone plus a ±720-minute offset, boundary-aligned ticking (no drift), and the date/time formatters the whole product shares (ymd, hm, "any time" dates stored as YYYY-MM-DD and compared at 23:59:59). Use when adding a header clock, fixing timezone-wrong timestamps, or implementing deadline comparison in a dashboard.
---

# Header clock

Source: Company Work Dashboard v3.4-22 — `kstNow()`, `tzShort()`, `ymd()`, `hm()`,
`fmtDT()`, `isAnyTime()`, `dueAt()`, `tickClock()`. **Status: ported verbatim**, with the
clamp, the U+2212 minus and the end-of-day due rule kept exactly.

## 1. Why a module and not `new Date()`

Every generated time in the product is built from **one** clock: the configured zone,
shifted by a configured ± offset. The header clock, the Task ID, the report date and the
deadline comparison must agree, or a task created at 23:58 gets tomorrow's ID. The offset
exists because a customer's reference wall clock can be a few minutes off the zone.

## 2. API

| Export | Purpose |
|---|---|
| `zonedNow(tz, offsetMin, now?)` | A `Date` whose **local** getters read as that zone's wall clock. |
| `clampOffset(v)` | `-720 … +720`, whole minutes, `0` for junk. |
| `zoneLabel(tz, offsetMin)` | `ICT`, `ICT+5m`, `KST−30m`. |
| `ymd(d)` `hm(d)` `hms(d)` | `2026-10-22` · `18:39` · `18:39:07`. |
| `isAnyTime(s)` / `dueAt(s)` | `YYYY-MM-DD` = no clock chosen → compared at `23:59:59`. |
| `formatDateTime(v,{anyTimeLabel})` | `2026-10-22 18:39` or `2026-10-22 · Any time`. |
| `formatLongDate(v, months?)` | `October 22, 2026` — printed reports. Pass localised months. |
| `daysBetween(a,b)` / `addDays(s,n)` | Calendar-day arithmetic on `YYYY-MM-DD`. |
| `createClock(opts)` | `.start() .stop() .read() .running`. |
| `TZ_SHORT` | Short labels for the four offered zones. |

## 3. Wiring

```js
const clock = createClock({
  config: () => ({ timeZone: CONFIG.TZ, offsetMinutes: CONFIG.TZ_OFFSET_MIN }), // read live
  onTick: (v) => { el.textContent = `${v.date} ${v.time} ${v.zone}`; },
});
clock.start();
document.addEventListener('visibilitychange', () =>
  document.hidden ? clock.stop() : clock.start());   // see §5.3
```

Use the same module everywhere a timestamp is generated:

```js
const now = zonedNow(CONFIG.TZ, CONFIG.TZ_OFFSET_MIN);   // Task ID, report date, "today"
const overdue = new Date(dueAt(task.due)) < Date.now();  // never compare a bare date
```

## 4. Companion skills

`setting-timezone` owns the admin UI, the zone list and the persisted config that
`config()` reads here. `module-task-id` consumes `zonedNow` for its date segment.

## 5. Pitfalls already solved

1. **`setInterval(fn, 60000)`** started at `:59` shows every minute a second late and drifts
   on a throttled tab. The clock sleeps to the next **boundary** each tick.
2. **`toLocaleString` with a bad zone throws** — an unknown IANA id falls back to UTC
   instead of blanking the header.
3. **A due date with no clock** compared as `00:00` marks a task overdue from the moment it
   is created. `dueAt()` makes it `23:59:59`.
4. **`−` in the label is U+2212**, not a hyphen — copied from the source so a stored label
   compares equal across the product.
5. **Reading the config once at startup** means changing the time zone needs a reload.
   `config` is a function, read on every tick.
6. **A hidden tab** should not keep the timer alive; `stop()`/`start()` on
   `visibilitychange` is the intended pattern, and `read()` is correct immediately on resume.

## 6. Reference

`reference/time-model.md` — the full time model, the four zones, the "any time" storage
format, and the rules for anything that generates a timestamp.

## 7. Test

```bash
npm test
```

Covers: zone shift, offset clamp, label forms, boundary alignment (minute and second),
start/stop idempotence, live config re-read, the `isAnyTime`/`dueAt` pair, formatters and
day arithmetic across a month boundary.
