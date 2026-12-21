---
name: setting-daily-slots
description: Port Settings › Daily report items — the boxes staff fill in each day, with a stable key and an editable label so renaming costs no migration, a due hour per slot that drives the "not reported" reminder, seed-on-first-edit, usage counts before a delete, bulk delete, reorder and restore-defaults. Use when making a fixed set of form sections (daily report slots, checklist steps, shift boxes) admin-editable without orphaning filed records.
---

# Settings › Daily report items

Source: Company Work Dashboard v3.4-22 — `SLOT_DEFAULTS`, `slotSeed()`, `slotList()`,
`slotDef()`, the `SLOTS` Proxy, `setSlots()`, `slotEdit/Del/DelSelected/DelAll/Restore`.
**Status: ported verbatim.**

## 1. Key vs label

> A slot has a **stable key** and an **editable label**.

Every filed report stores `slot: 'lunch'`. So renaming "Before lunch" to "After lunch" —
the exact request the source's comment records — costs nothing: no migration, no orphaned
reports, no rewrite of a month of history.

Contrast `setting-team-roles`, where the stored value *is* the label and a rename has to
migrate records. Choose a key whenever the list is edited more often than it is read raw.

## 2. A slot

| Field | Meaning |
|---|---|
| `key` | `^[a-z][a-z0-9_-]{0,23}$`. Immutable. What reports store. |
| `label` / `hint` | Editable text shown on the box |
| `icon` | one of `SLOT_ICONS`; defaults by position |
| `cls` | colour class; defaults by position |
| `due` | hour (0–23) by which it should be filed; explicit `null` = no reminder; absent = 18 |
| `n` | 1-based position, derived — never stored |

Shipped: `start` 🌅 due 10 · `lunch` 🍚 due 14 · `end` 🌙 due 18.

## 3. API

| Member | Notes |
|---|---|
| `list()` / `all()` / `def(key)` / `order()` | reading never writes — see §5.1 |
| `label(key)` / `labelOrKey(key)` | the second never blanks an unknown key |
| `rows()` | editor rows with `inUse` and `shipped` |
| `missing(filedKeys, hour)` | what this person still owes — drives the reminder |
| `validate(draft,{isNew})` | `required` / `format` / `duplicate` / `hour` |
| `upsert(draft)` / `remove(keys,{force})` / `move(i,±1)` | |
| `restoreDefaults()` | re-adds the shipped three, keeps custom ones |

## 4. Wiring

```js
const slots = createDailySlots({ config: () => CONFIG, t: (k) => i18next.t(k),
  reports: () => STORE.sync('daily'), save: (p) => core.saveSettings(p), canEdit: isAdmin });

// the daily grid
for (const s of slots.all()) renderBox(s);

// header-notification-center's missingDailyRule
const owed = slots.missing(filedToday.map((r) => r.slot), appNow().getHours());

// delete, with the consequence shown first
const r = await slots.remove(selectedKeys);
if (r.reason === 'inUse' && await modals.confirm({ message: t('slots.delInUse', { n: r.count }) })) {
  await slots.remove(selectedKeys, { force: true });
}
```

## 5. Pitfalls already solved

1. **Reading seeds the config.** `slotList()` in the source returns the defaults
   *read-only* when nothing is stored, so merely opening the page does not write a
   settings row — and a later release can still change the defaults.
2. **Deleting every slot** leaves a daily report with no boxes and no way to add one from
   the empty screen. Refused as `lastOne` unless forced.
3. **Deleting a slot with filed reports** silently drops them out of the grid. Refused as
   `inUse` with the count, and the reports keep their key either way.
4. **`due` of `0`** is a real hour (midnight) and must not be treated as "unset" — the
   checks are `'due' in s` and `=== null`, never falsy. A row saved before the field
   existed still defaults to 18.
5. **Seeding in the user's language** then shipping a translation fix: once seeded, labels
   are the customer's. Seed on first *edit*, like `setting-team-roles`.
6. **Position-derived `n`, `cls` and `icon`** stored on the row drift after a reorder;
   they are derived in `def()`.
7. **An unknown key** (slot deleted, report kept) rendering blank — `labelOrKey()`.

## 6. Reference

`reference/slots.md` — the shipped slots, the due-hour rule, and report shape.

## 7. Test

```bash
npm test
```
