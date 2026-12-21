---
name: header-global-search
description: Port the header search box — one scorer shared by every module (exact > prefix > contains, weighted by field), AND semantics across words, per-module result grouping with caps, safe <mark> highlighting, and the `/` hotkey that does not steal focus while the user is typing. Use when adding or fixing global search, a command palette, quick-find or a filter box in a dashboard.
---

# Global search

Source: Company Work Dashboard v3.4-22 — `searchInput()`, the `/` keydown handler, and
the `q` filter repeated inside each module's render function.
**Status: generalised.** The hotkey and the filter behaviour are the source's; the single
shared scorer replaces seven hand-written `.includes()` filters that had drifted apart.

## 1. What it does

| Piece | Behaviour |
|---|---|
| Matching | Per token: exact field ×3, prefix ×2, contains ×1, weighted by field. |
| Multi-word | **AND** — `eric thumbnail` must match both, in any field, in any order. |
| Ids | `60928_2343 XA` is found by `609282343xa` or `60928 xa`: punctuation is stripped, for id fields only. |
| Grouping | Results grouped by module, capped per module so one busy module cannot fill the list. |
| Highlight | Escapes first, then `<mark>`s — a task title is user input. |
| Hotkey | `/` focuses and selects, **unless** focus is in an input, textarea, select or contenteditable. |

## 2. API

| Export | Notes |
|---|---|
| `createGlobalSearch({sources, weights, limit, perModule, minLength})` | |
| `.search(q)` | `[{module, total, items:[{id,title,go,score}]}]`, empty groups removed. |
| `.flat(q)` | One best-first list, for a dropdown. |
| `.filter(rows, q, map?)` | Filter one module in place — the source's behaviour. |
| `.highlight(text, q)` | Escaped HTML with `<mark>`. |
| `bindSearchHotkey({input, isSignedIn, onEscape})` | Returns its own unbind. |
| `scoreRecord(fields, tokens, weights)` | Pure; test your weights against it. |
| `DEFAULT_WEIGHTS` | `id 100 · title/name 40 · code 30 · category 12 · who 8 · body 6`. |

## 3. Wiring

```js
const search = createGlobalSearch({
  sources: () => [
    { module: 'tasks', rows: STORE.sync('tasks'), map: (t) => ({
        id: t.id, title: `${t.taskId} · ${taskTitle(t)}`, go: { task: t.id },
        fields: { id: t.taskId, title: taskTitle(t), body: taskContent(t),
                  code: (t.assignees || []).join(' '), category: t.category } }) },
    { module: 'daily', rows: STORE.sync('daily'), map: (r) => ({
        id: r.id, title: `${empName(r.empCode)} · ${r.date}`, go: { daily: [r.empCode, r.slot] },
        fields: { code: r.empCode, body: r.content, title: r.date } }) },
  ],
});

const unbind = bindSearchHotkey({ input: () => document.querySelector('#q'),
                                  isSignedIn: () => !!AUTH.current });
box.oninput = () => renderResults(search.search(box.value));
```

`go` is data, routed by you — never a code string. Same rule as
`header-notification-center`.

## 4. Why one scorer

With a per-module filter, `tasks` matched the title only, `daily` matched the body only, and
nobody could say why a search found a report but not its task. One scorer and one weight
table makes the behaviour explainable and testable, and a new module gets search by
declaring its fields rather than by writing a filter.

## 5. Pitfalls already solved

1. **`/` steals focus while typing.** The guard for `INPUT`/`TEXTAREA`/`SELECT`/
   `contentEditable` is the whole reason the hotkey is usable; without it a staff member
   cannot type a date into a task body.
2. **Modifier combos.** `Ctrl+/` and `⌘/` are left to the browser and to your own shortcuts.
3. **OR semantics** make a two-word query return *more* than one word. AND is what people
   mean by adding a word.
4. **Highlighting before escaping** is an XSS hole — a task title containing `<img onerror>`
   reaches the dropdown. `highlight()` escapes first, then marks.
5. **One busy module fills the list** — `perModule` caps it and `total` still reports the
   true count ("8 of 214").
6. **Unicode input.** Everything is `NFC`-normalised and lowercased, so Vietnamese and
   Korean typed with different IMEs still match.
7. **Unbinding.** The hotkey returns its unbind; re-mounting a header otherwise stacks
   listeners and `/` fires several times.

## 6. Reference

`reference/scoring.md` — the weight table, worked scoring examples, and how to add a module.

## 7. Test

```bash
npm test
```

Covers: ranking order, AND semantics, id punctuation, per-module caps, escaping before
highlight, hotkey guards and unbind.
