---
name: platform-dirty-guard
description: Port the "unsaved changes" guard for a screen made of many independent cards — per-card dirty state against a committed baseline, an aggregate count for the banner, Save-all that reports per-card outcomes instead of failing as a block, a navigation guard and a beforeunload binding. Use when a settings page, form page or editor needs unsaved-change tracking, a Save-all button, or a leave confirmation.
---

# Unsaved-changes guard

Source: Company Work Dashboard v3.4-22 — `const DIRTY`, the per-card `*Dirty()`
functions and the `common.unsavedChangesN` / `common.saveAll` strings.
**Status: ported, generalised** — the source hand-wrote a `brandDirty()`,
`connDirty()`, `syncDirty()`, `langDirty()`, `geminiDirty()`, `driveDirty()` and
`translateDirty()` that each re-implemented the same comparison. One registry replaces
all seven, and a new card gets the banner by registering rather than by adding a function
to a list someone has to remember.

## 1. Three questions, one registry

| Question | Answer |
|---|---|
| Is *this* card dirty? (its Save button) | `isDirty(id)` |
| How many cards are dirty? (the banner, Save-all) | `count`, `state.labels` |
| May the user leave? (navigation, reload) | `canLeave(confirm)`, `bindUnload()` |

Dirty = `read()` differs from the **committed baseline**, deep-compared. Not a flag set
by an `oninput` handler: a flag says "touched", and typing a character then deleting it
leaves a permanently dirty card that nothing can clear.

## 2. API

| Member | Notes |
|---|---|
| `register(id, {read, baseline?, save?, label?})` | Returns its unregister. Baseline defaults to `read()` now. |
| `commit(id, value?)` | After a successful save. No args = snapshot the current draft. |
| `baselineOf(id)` | For Cancel: restore the inputs from this. |
| `isDirty(id)` / `dirtyIds()` / `count` / `any` / `state` | |
| `message({one, many})` | `'3 sections have unsaved changes.'` — pass your i18n strings. |
| `saveAll()` | `[{id, status:'saved'\|'failed'\|'skipped', error?}]` |
| `canLeave(confirm)` | `await`s your dialog. Without one it returns `false`. |
| `bindUnload(target?)` | Returns its unbind. |

## 3. Wiring

```js
const dirty = createDirtyGuard({ onChange: (s) => paintBanner(s) });

// one line per settings card
const offBrand = dirty.register('brand', {
  label: t('settings.tab.brand'),
  read: () => ({ logo: $('#b_logo').value, company: $('#b_company').value }),
  baseline: { logo: CONFIG.BRAND_LOGO, company: CONFIG.BRAND_COMPANY },
  save: async () => { await saveBrand(); return readBrand(); },
});

saveAllBtn.onclick = async () => {
  const r = await dirty.saveAll();
  const bad = r.filter((x) => x.status === 'failed');
  bad.length ? toast.danger(t('toast.saveFailedN', { n: bad.length })) : toast.ok(t('toast.saved'));
};

const offUnload = dirty.bindUnload();
onNavigate(async (next) => {
  if (await dirty.canLeave(() => modals.confirm({ message: dirty.message() }))) go(next);
});
```

## 4. Pitfalls already solved

1. **A boolean "touched" flag** never clears when the user undoes their edit. Compare
   against a baseline.
2. **Save-all as one transaction**: one failing card threw away the others' successful
   saves. Each card commits independently and `saveAll()` reports per card.
3. **Committing before the write lands** — the baseline moves, the banner clears, and the
   failed card looks saved. `commit` is called *after* `save` resolves.
4. **Singular/plural**: "1 sections have unsaved changes" is the giveaway. Two strings.
5. **`beforeunload` custom text** is ignored by every current browser; what matters is
   `preventDefault()` **and** `returnValue = ''`.
6. **A guard with no dialog** either blocks navigation forever or loses work silently.
   `canLeave` without a `confirm` returns `false` — fail closed, visibly.
7. **A `read()` that throws** (its DOM node is gone) must not report dirty forever; it is
   caught and treated as clean.
8. **Leaked registrations** across re-renders: `register` returns its unregister.

## 5. Test

```bash
npm test
```
