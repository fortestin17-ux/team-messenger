---
name: platform-date-time-picker
description: Port the self-drawn deadline picker that replaces `<input type="datetime-local">` — month and weekday names in the app's chosen language (not the browser's), a fixed-height 6x7 grid, a 24-hour clock with no AM/PM, min/max bounds, and an "any time that day" mode stored as a bare YYYY-MM-DD and compared at 23:59:59. Use when building a date picker, deadline field or calendar popup that must follow an in-app language setting.
---

# Date-time picker

Source: Company Work Dashboard v3.4-22, `const DTP` (app.js L4886).
**Status: ported verbatim** — the value model, the 24-hour rule and the "any time"
option are the source's. Rendering is left to you; the model is complete.

## 1. Why not the native input

| Problem | Consequence in this product |
|---|---|
| Its calendar follows the **browser** locale | Picking English in the app still drew a Korean calendar. |
| AM/PM follows the browser too | Staff across three countries read the same deadline differently. |
| It cannot express "that day, any time" | The most common deadline shape had to be faked as 23:59. |
| Styling is barely addressable | The field could not match the rest of the shell. |

## 2. Value model

| Stored | Means | Displayed | Compared as |
|---|---|---|---|
| `2026-10-22T17:00` | 17:00 that day | `2026-10-22 17:00` | that instant |
| `2026-10-22` | any time that day | `2026-10-22 · Any time` | `2026-10-22T23:59:59` |
| `''` | not set | `-` | never due |

Use `dueInstant(value)` for **every** comparison. Treating a bare date as `00:00` marks a
task overdue the moment it is created — the single most common bug this model prevents.
Same rule, same helper name, as `header-clock`.

## 3. API

| Export | Notes |
|---|---|
| `createDateTimePicker({value, locale, weekStart, min, max, today, minuteStep, onChange})` | |
| `.openAt(v)` `.close()` `.open` | popup state |
| `.pickDate(d)` `.setTime(hh,mi)` `.setAnyTime(on)` `.setValue(v)` `.clear()` | writes; all respect `min`/`max` |
| `.shiftMonth(±n)` `.goToday()` | navigation |
| `.grid()` | 42 cells: `{date, day, weekday, outside, today, selected, disabled}` |
| `.weekdays()` `.monthLabel()` `.hours()` `.minutes()` | labels in the app language |
| `.display({anyTimeLabel})` | what the closed field shows |
| `parseValue` `formatValue` `dueInstant` `buildMonthGrid` `monthNames` `weekdayNames` | pure, exported |

## 4. Wiring

```js
const dtp = createDateTimePicker({
  value: task.due,
  locale: lang.locale(),                  // header-language-switcher
  weekStart: 1,
  today: () => ymd(appNow()),             // header-clock — "today" is app time, not UTC
  min: ymd(appNow()),
  onChange: (v) => { draft.due = v; paint(); },
});
```

Render from `dtp.grid()`, `dtp.weekdays()` and `dtp.monthLabel()`; see
`reference/markup.md` for a working reference renderer and the CSS hooks.

## 5. Pitfalls already solved

1. **A 5-row month next to a 6-row month** changes the popup's height, and the day under
   the cursor moves between mousedown and click. The grid is always 42 cells.
2. **Week start.** The dashboard's calendars start on Monday; `weekdayNames` rotates the
   labels with the grid, so they cannot drift apart.
3. **`new Date(y, m, d)` is local time** — near midnight in a positive-offset zone a cell
   renders as the previous day. Every cell is built in UTC and formatted by hand.
4. **12-hour clocks.** Always 24-hour. `17:00` is unambiguous in every language shipped.
5. **"Today" from `new Date()`** is the browser's day, not the app's — pass `today` from
   the app clock, or the highlight is wrong for anyone in another zone.
6. **A disabled day still being pickable** through the keyboard — `pickDate` re-checks
   `min`/`max`, not just the renderer.
7. **Setting a time silently cancels "any time"** — that is intended, and explicit here
   rather than implied by the stored string's shape.

## 6. Test

```bash
npm test
```
