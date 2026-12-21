---
name: shell-toast-modal
description: Port the dashboard's toast, modal and confirm primitives — toasts that dedupe a repeated message into a counter instead of stacking, severity-based durations, a modal stack with focus restore and an Escape binding, a promise-based confirm that always settles (including on scrim and Escape), and a Tab focus trap. Use when adding or fixing toasts, snackbars, dialogs, confirm prompts or modal focus handling in a dashboard.
---

# Toast, modal, confirm

Source: Company Work Dashboard v3.4-22 — `toast()`, `UI.modal`/`UI.close`,
`confirmBox()` and the global Escape handler. **Status: ported, hardened** — the dedupe
counter, the focus restore and the always-settling confirm are additions; everything else,
including the severity durations, matches the source's behaviour.

## 1. Why this is its own skill

Every other skill in this library calls it: `toast.ok(t('toast.saved'))` after a write,
`await modals.confirm(...)` before anything destructive. Porting a feature without these
leaves it either silent or blocking on a `window.confirm` that cannot be styled or
translated.

## 2. Toaster

| Member | Notes |
|---|---|
| `show(msg, kind, {duration, key})` | `info \| ok \| warn \| danger`. Returns an id, or `null` for empty text. |
| `info/ok/warn/danger(msg, o)` | Shorthands. |
| `dismiss(id)` / `clear()` / `list()` | |

* **Durations by severity:** info/ok 2.6 s, warn 4 s, danger 5.2 s. An error you cannot
  finish reading is an error you did not report.
* **Dedupe:** the same text+kind within its lifetime bumps a `count` and restarts the
  timer. A sync failing in a loop produces `Sync failed ×7`, not seven rows.
* **Cap:** `max` (default 4); the oldest is dropped.

```js
const toast = createToaster({ render: (list) => { el.innerHTML = list.map(row).join(''); } });
toast.ok(t('toast.saved'));
toast.danger(t('toast.syncFailed'), { key: 'sync' });   // one row however often it fires
```

## 3. Modals

| Member | Notes |
|---|---|
| `open(content, {wide, title, onClose, dismissible})` | Returns an id. Stacks. |
| `close(id?, result?)` | Top by default. Always calls `onClose(result)`. |
| `closeAll()` / `depth` / `isOpen` / `top()` | |
| `bindEscape()` | Returns its own unbind. Respects `dismissible: false`. |
| `trapFocus(container, doc?)` | Keeps Tab inside the dialog; returns its unbind. |

Focus returns to whatever was focused before the **first** modal opened — not before each
one, so closing a stack of three does not bounce focus through two dead buttons.

## 4. Confirm

```js
const ok = await modals.confirm({
  title: t('tasks.deleteTitle'), message: t('tasks.deleteBody', { id: task.taskId }),
  confirmLabel: t('common.delete'), cancelLabel: t('common.cancel'), danger: true,
});
if (!ok) return;
```

It resolves `false` on Escape, on the scrim and on `close()` — never left pending. With
`requireNote: true` it resolves `{ ok: true, note }`, which is what the stage transitions
in `module-task-stages` need (a revision request must carry a reason).

## 5. Pitfalls already solved

1. **Stacked identical toasts.** Deduped into a counter.
2. **A danger toast with an info duration** disappears before it is read.
3. **A confirm that never settles.** Dismissing by Escape or scrim must resolve, or every
   caller's `await` leaks — including ones holding a record lock.
4. **Focus lost to `<body>`** after a modal closes: keyboard users land at the top of the
   page. Focus is captured once and restored once.
5. **Escape closing a modal that must not be dismissed** (an in-flight upload) —
   `dismissible: false`.
6. **Tab escaping the dialog** into the page behind it — `trapFocus`.
7. **Empty toasts.** `toast('')` from a failed lookup renders an empty box; it returns
   `null` instead.
8. **Unbinding.** Both bindings hand back their own unsubscribe, so re-mounting a shell
   does not stack handlers.

## 6. Reference

`reference/ui-contract.md` — markup contract, severity table, and the rule for which
actions require a confirm.

## 7. Test

```bash
npm test
```
