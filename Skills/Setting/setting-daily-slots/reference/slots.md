# Slots

## Shipped

| Key | Icon | Due | Meaning |
|---|---|---|---|
| `start` | 🌅 | 10 | Work start — today's plan |
| `lunch` | 🍚 | 14 | Midday — progress plus the rest of the plan, merged into one box in v3.4 |
| `end` | 🌙 | 18 | Work end — what was done, plus **next day's plan** |

The `lunch` box was two textareas ("Remaining plan" and "Morning progress") until a spec
change merged them into one. That is the kind of edit this feature exists to make cheap:
the key did not move, so no filed report was touched.

## The due hour

`due` is an hour in **app time** (`setting-timezone`), not the browser's. At or after that
hour, a staff member who has not filed that box gets a `danger` notification —
`missingDailyRule` in `header-notification-center`, keyed `dm:<code>:<date>:<slot>` so it
returns the next day and not the next minute.

`due: null` means "no reminder": useful for an optional box. A slot row saved before the
field existed has no `due` key at all and defaults to 18 — the three cases (`0`, `null`,
absent) are genuinely different and are kept apart.

## Report shape

```json
{ "id": "DR-ERIC-2026-10-22-lunch", "empCode": "ERIC", "date": "2026-10-22",
  "slot": "lunch", "content": "…", "nextPlan": "…", "at": "2026-10-22T05:01:00Z",
  "status": "submitted", "files": [] }
```

The id embeds the key, which is the second reason keys are immutable: changing one would
orphan the ids as well as the `slot` field. See `module-daily-report`.

## Adding a slot

```js
await slots.upsert({ key: 'handover', label: 'Shift handover', hint: 'Anything the next shift must know', due: 22, icon: '🕘' });
```

Pick a key that describes the moment, not the current wording — `handover`, not
`shift_handover_notes_v2`. The label is what changes later.

## Colours

`SLOT_CLASSES` cycles `sl-start sl-lunch sl-end sl-4 sl-5 sl-6`. Define those classes in
your stylesheet with the tokens from `header-theme-mode` so a palette change carries them,
rather than fixed hex values.
