# Zones

| IANA | Short | Why it is offered |
|---|---|---|
| `Asia/Ho_Chi_Minh` | ICT | Operating base |
| `Asia/Seoul` | KST | Head office |
| `Australia/Sydney` | AEST | Original default; kept so existing installs do not move |
| `UTC` | UTC | Escape hatch, and the only DST-free choice |

`Australia/Sydney` remains the default because changing a default silently re-dates every
Task ID generated afterwards in every workspace that never touched the setting.

## Adding a zone

```js
createTimeZoneSetting({ choices: [...TZ_CHOICES, 'Europe/Rome'] });
```

The constructor filters through `isSupportedZone()`, so an unsupported or misspelt id is
dropped rather than shipped. Add a `TZ_SHORT` entry too, or the label falls back to the
full IANA id, which is long in a header.

## The UTC offset hint

`utcOffsetMinutes()` formats the same instant in the target zone with
`Intl.DateTimeFormat`, reads it back as if it were UTC, and subtracts. That is the only
dependency-free way to get a zone's *current* offset, and being current is the point: a
cached table says Sydney is +10:00 in January, when it is +11:00.

Seconds are floored out of the comparison because `formatToParts` has no milliseconds; the
result is exact to the minute, which is all an offset ever is.

## What is NOT in this setting

* **Per-user zones.** Everyone in a workspace shares one clock, deliberately: a daily
  report "filed late" must mean the same thing to the staff member and the manager.
* **Display locale.** Date *formatting* follows the chosen language
  (`platform-date-time-picker`), not the zone.
* **Storage.** `created_at` / `updated_at` stay UTC in the database. Only generated,
  displayed times use the app clock.
