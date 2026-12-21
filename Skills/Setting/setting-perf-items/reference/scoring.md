# Scoring

## Worked example

Scheme: On-time 30 (auto) · Quality 50 (manual) · Approved 20 (auto). Max 100.

| Task state | On-time | Quality | Approved | Got | Shown |
|---|---|---|---|---|---|
| Submitted late, unscored, not approved | 0 | *pending* | 0 | 0 | 0 %, pending |
| Submitted on time, unscored, not approved | 30 | *pending* | 0 | 30 | 30 %, pending |
| On time, scored 40, approved | 30 | 40 | 20 | 90 | 90 % |
| On time, scored 999, approved | 30 | **50** | 20 | 100 | 100 % |

The last row is the clamp: a typo cannot create a task worth more than the scheme allows.

## The localise rule

```js
const piLocal = (item) => {
  const shipped = SHIPPED_DEFAULTS[item.id];
  if (!shipped) return item;                                  // custom item: never touched
  return { ...item,
    name: item.name === shipped.name ? t(`pi.def.${item.id}.name`) : item.name,
    desc: item.desc === shipped.desc ? t(`pi.def.${item.id}.desc`) : item.desc };
};
```

Translate a shipped item **only while its text is still the shipped text**. The moment a
customer edits it, their wording wins in every language — the same principle as
`setting-language-overrides` and `setting-team-roles`.

## Monthly aggregation

The Performance Index (`module-performance-index`) averages `detail(task).pct` across a
member's tasks in a month. Two consequences of items being configuration:

* Changing a `max` or switching an item off **re-scores history**, because the percentage
  is recomputed from the current scheme on every read. One scheme, one scale — but say so
  before saving.
* If you need a frozen scale per period, snapshot `{items, maxTotal}` into the monthly
  report when it is signed (`module-monthly-report`), and read the snapshot thereafter.

## Where the scores live

Manual scores are **not** in the task JSON in this product. They live in a separate
`task_scores` table so that RLS can keep them visible to admins and managers only — see
`module-performance-index`. `task.scores` in this module is the shape after that table has
been merged in for a reader who may see it; for a staff member it is simply absent, and
every manual item reads as pending.
