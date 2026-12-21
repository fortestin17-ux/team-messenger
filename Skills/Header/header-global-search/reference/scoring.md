# Scoring

## Formula

```
score(record) = Σ over tokens ( best field hit )       // 0 if any token has no hit
best field hit = weight(field) × { exact: 3, prefix: 2, contains: 1 }
```

| Field | Weight | Why |
|---|---|---|
| `id` | 100 | A Task ID is typed when you already know what you want. It must win. |
| `title` / `name` | 40 | What people remember. |
| `code` | 30 | Staff code — `ERIC`, `YS`. Short, so an exact hit is meaningful. |
| `category` | 12 | Useful as a secondary filter, never as the top hit. |
| `who` | 8 | Comment author. |
| `body` | 6 | Long text: a match here is weak evidence, and every unknown field falls back to it. |

## Worked examples

Query `t-26 thumb` against a task `T-26 · Thumbnail redesign`, category `Task`:

| Token | Best hit | Points |
|---|---|---|
| `t-26` | `id` prefix (`t-26…`) | 100 × 2 = 200 |
| `thumb` | `title` contains | 40 × 1 = 40 |
| | | **240** |

The same query against a daily report whose body mentions "thumbnails" scores 0: `t-26`
matches nothing there, and AND drops the record. That is the intended behaviour — the
report shows up for `thumb` alone, ranked below the task.

## Adding a module

```js
{ module: 'perf', rows: reports, map: (r) => ({
    id: r.id,
    title: `${empName(r.empCode)} · ${r.month}`,
    go: { report: r.id },
    fields: { code: r.empCode, title: r.month, body: r.project },
}) }
```

An `id` field is also matched with all punctuation removed on both sides, so a Task ID
typed without its underscore or space still resolves. Tokens shorter than 3 characters
skip that path — `xa` would otherwise match almost every id.

Rules: put the shortest, most identifying value in `id`; never put a whole JSON blob in
`body` (it scores noise); omit a field rather than passing `''`; keep `map` cheap, it runs
per row per keystroke.

## Tuning

`scoreRecord` is exported and pure:

```js
scoreRecord({ id: 'T-26', title: 'Thumbnail redesign' }, ['t-26', 'thumb']);  // 240
```

Write the ranking you want as a test before changing a weight. The common mistake is
raising `body` to "find more" — that mostly reorders the results you already had.

## Performance

Linear over every row on every keystroke; at the dashboard's scale (hundreds to a few
thousand rows) that is well under a frame. Past ~20k rows, debounce the input by ~120 ms
and memoise `sources()` rather than reaching for an index library.
