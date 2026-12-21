---
name: setting-perf-items
description: Port Settings › Rating items — a task scoring scheme defined as configuration rather than code, where each item carries a maximum and an auto rule ('ontime' from the deadline, 'approved' from the final approval, or blank for a manual score), with clamped manual scores, a pending state that is not zero, a percentage recomputed from the live maximum, and guards before removing an item rescales every past score. Use when building configurable scoring, KPI weights, a rating rubric or a performance index.
---

# Settings › Rating items

Source: Company Work Dashboard v3.4-22 — `PERF_ITEMS`, `perfItems()`, `itemPoint()`,
`taskScoreDetail()`, `setPerfItem()`, `piEdit/Save/Toggle/Del/Reset`.
**Status: ported verbatim**, defaults translated to English.

## 1. Scoring is configuration

An item is `{ id, name, desc, max, auto, active }`. `auto` decides who awards the points:

| `auto` | Awarded by | Rule |
|---|---|---|
| `'ontime'` | the system | `submittedAt <= dueInstant(due)` → full marks, else 0 |
| `'approved'` | the system | `status === 'approved'` → full marks, else 0 |
| `''` | a person | `task.scores[id]`, clamped to `0…max` |

Shipped: On-time 30 · Quality 50 (manual) · Approved 20. Adding a criterion is a settings
edit; the engine never changes.

## 2. Pending is not zero

A manual item nobody has scored yet is **pending**, not zero. The distinction is the whole
reason the "unrated" notification can exist (`header-notification-center`), and it keeps a
just-approved task from showing a punitive 40% that is really "not yet judged".

## 3. API

| Member | Notes |
|---|---|
| `items()` / `maxTotal()` | active items only; the live denominator |
| `detail(task)` | `{rows:[{item, point, pending}], got, max, pct, pending}` |
| `score(task)` / `unrated(task)` | the percentage / what a person still owes |
| `rows()` / `autoRules()` | the editor |
| `validate(draft,{isNew})` | `required` / `format` / `duplicate` / `positive` / `integer` / `unknown` |
| `upsert` / `setActive` / `remove(id,{force})` / `move` / `reset` | |
| `warnings()` | `totalNot100`, `noManualItem`, `noActiveItem` |
| `itemPoint(task, item)` | exported pure, for your own aggregation |

## 4. Wiring

```js
const perf = createPerfItems({ config: () => CONFIG, localise: piLocal,
  save: (p) => core.saveSettings(p), canEdit: () => isAdmin() || isManager() });

const d = perf.detail(task);                  // the score panel
bar.style.width = `${d.pct}%`;
rows.innerHTML = d.rows.map((r) =>
  `<tr><td>${esc(r.item.name)}</td><td>${r.pending ? '—' : r.point} / ${r.item.max}</td></tr>`).join('');

// approval gate — module-task-stages
if (perf.unrated(task).length) return openScoreDialog(task);
```

## 5. Pitfalls already solved

1. **An unclamped manual score.** `999` out of 50 makes a 400% task and corrupts every
   monthly average. Clamped to `0…max` at read time, not only at input.
2. **Pending read as zero** — see §2.
3. **Changing a `max` rescales history.** The percentage is always `got / maxTotal()`
   computed now, so past tasks move. That is deliberate — one scheme, one scale — but the
   UI must say so before saving.
4. **Deleting an item** is refused by default (`rescoresHistory`) and must be forced;
   switching it off keeps the item and its stored scores so it can come back.
5. **A shipped item renamed by a customer** must stop being translated, or their wording
   is overwritten on every language change. `localise` only translates a name that still
   equals the shipped default — the source's `piLocal()` rule.
6. **A scheme with no manual item** makes every approved task automatically 100%;
   `warnings()` flags it.
7. **Removing the last active item** makes `maxTotal()` zero and every percentage `NaN`;
   guarded, and the division is guarded too.
8. **A clockless deadline** must compare at end of day, or every such task loses the
   on-time points. Same `dueInstant` rule as `header-clock`.

## 6. Reference

`reference/scoring.md` — the worked example, the localise rule and monthly aggregation.

## 7. Test

```bash
npm test
```
