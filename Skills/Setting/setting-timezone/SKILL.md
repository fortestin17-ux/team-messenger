---
name: setting-timezone
description: Port Settings › Time zone — a short allow-list of IANA zones plus a ±720-minute nudge, validated rather than silently clamped, with the short label (ICT, ICT+5m, KST−30m) and the list of everything a change moves (Task IDs, the header clock, report dates, daily-slot reminders, deadline comparison). Use when adding a time-zone setting, debugging timestamps generated in the wrong zone, or offering a clock offset.
---

# Settings › Time zone

Source: Company Work Dashboard v3.4-22 — `TZ_CHOICES`, `appTz()`, `tzOffsetMin()`,
`tzShort()` and the `DEFAULT_CONFIG` comment naming what the setting drives.
**Status: ported verbatim.** This is the *setting*; `header-clock` is the consumer.

## 1. What it controls

```
app time = wall clock in TZ + TZ_OFFSET_MIN minutes
```

`impact()` names the five consumers, and the UI should say so before saving:

| Consumer | Effect of a change |
|---|---|
| Task ID | future IDs carry the new date/time segment — existing ones are not rewritten |
| Header clock | immediate |
| Report dates, signature dates | the month a task falls into can shift at a boundary |
| Daily-slot reminders | the "report not filed" hour moves |
| Deadline comparison | a due at 23:00 can flip across midnight |

That is why the source restricts it to admins: it is not a display preference.

## 2. Why an allow-list, not every IANA zone

Four zones, one per place the business operates, plus UTC. A 400-entry picker is harder to
use and makes support impossible — "which of the three Sydney entries did you pick?". The
± offset exists for the real remaining case: a customer whose reference wall clock runs a
few minutes off.

`isSupportedZone()` vets anything you add, so a typo cannot ship a zone the runtime will
throw on.

## 3. API

| Member | Notes |
|---|---|
| `timeZone()` `offsetMinutes()` `label()` `resolved()` | current; unknown zone → `Australia/Sydney` |
| `options()` | `{id, short, utc, label, current}` — `utc` is `UTC+07:00` for the picker |
| `validate({timeZone, offsetMinutes})` | `{ok, errors[{field, code}]}` — `unknown`, `nan`, `range`, `fraction` |
| `apply({…})` | validates, persists, audits |
| `impact()` | the five consumer keys, for the confirm dialog |
| `clampOffset` `zoneLabel` `resolveTimeZone` `formatUtcOffset` `utcOffsetMinutes` | pure, exported |

## 4. Wiring

```js
const tz = createTimeZoneSetting({ config: () => CONFIG, save: (p) => core.saveSettings(p),
  audit: (e) => AUDIT.push(e), canEdit: () => isAdmin() });

const clock = createClock({ config: () => tz.resolved(), onTick: paintClock });  // header-clock

saveBtn.onclick = async () => {
  const draft = { timeZone: sel.value, offsetMinutes: +offsetInput.value };
  const v = tz.validate(draft);
  if (!v.ok) return toast.warn(t('settings.tz.err.' + v.errors[0].code));
  if (!await modals.confirm({ message: t('settings.tz.impact') })) return;
  await tz.apply(draft);
  toast.ok(t('toast.saved'));
};
```

## 5. Pitfalls already solved

1. **Silently clamping an out-of-range offset** tells the user `9999` was accepted.
   `validate()` reports; only `apply()` clamps what it already accepted.
2. **A fractional offset** (`4.5`) rounds, so the saved value differs from the typed one —
   rejected as `fraction` instead.
3. **An unknown stored zone** must render *something*; `resolveTimeZone` falls back rather
   than throwing inside `toLocaleString`.
4. **`−` is U+2212**, not a hyphen — copied from the source so labels compare equal.
5. **Changing the zone does not rewrite history.** Stored `createdAt` stays UTC; only
   generated, displayed times move. Say so in the dialog.
6. **DST**: `utcOffsetMinutes()` is computed now, not cached, so Sydney shows `UTC+11:00`
   in summer.

## 6. Reference

`reference/zones.md` — the zone table, adding one, and the UTC-offset computation.

## 7. Test

```bash
npm test
```
