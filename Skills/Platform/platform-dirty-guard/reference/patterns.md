# Patterns

## What `read()` should return

A plain, serialisable snapshot of the **draft** — what the inputs hold right now:

```js
read: () => ({
  company: $('#b_company').value.trim(),
  system:  $('#b_system').value.trim(),
  logo:    BRAND_DRAFT_LOGO ?? CONFIG.BRAND_LOGO,
})
```

* Trim here, not in the comparison, or trailing whitespace reads as a change.
* Include every field the Save writes, and nothing else. A field in `read()` but not in
  `save()` makes a card that can never be made clean.
* No DOM nodes, no functions, no `File` objects — the default comparison is JSON, and a
  `File` serialises to `{}` so two different uploads compare equal. Put a hash or the file
  name and size in the snapshot instead (`data-file-storage`).

## Baseline sources

| Case | `baseline` |
|---|---|
| Card bound to saved settings | the saved values (`CONFIG.*`) |
| New-record form | the empty draft, so an untouched form is clean |
| Card populated asynchronously | register **after** it loads, or `commit(id)` once it does |

Registering before an async load makes the arriving data look like a user edit, and the
banner appears on a screen nobody has touched.

## Cancel

```js
cancelBtn.onclick = () => { applyToInputs(dirty.baselineOf('brand')); paint(); };
```

`baselineOf` returns a clone, so writing into it cannot corrupt the baseline.

## Custom comparison

```js
createDirtyGuard({
  equals: (a, b) => a.rev === b.rev,          // compare a revision instead of the body
});
```

Useful where the draft holds something large (a base64 logo) and the deep compare costs
more than the saving. Keep it total — an `equals` that throws is treated as "clean", which
hides changes.

## Interaction with realtime

Settings sync in the background (`data-realtime-sync`). The rule the source follows: a
card with a dirty draft is **not** repainted from an incoming sync — the user's typing
wins until they save or cancel. Check `dirty.isDirty(id)` in the sync handler before
re-rendering that card, and show "this card changed elsewhere" rather than overwriting.
