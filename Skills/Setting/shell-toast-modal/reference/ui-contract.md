# UI contract

## Toast severities

| Kind | Duration | Use for |
|---|---|---|
| `info` | 2600 ms | Neutral progress — "Uploading…", "Translating…" |
| `ok` | 2600 ms | A write that succeeded — "Saved" |
| `warn` | 4000 ms | Refused, but nothing was lost — "You do not have permission." |
| `danger` | 5200 ms | Something failed and may need action — "Upload failed: no bucket" |

Never use `ok` for "request sent". It is for state that is now durable; see
`data-pending-queue` for the queued case, which is `info`.

## Markup the renderer is expected to produce

```html
<div class="toast-stack" role="status" aria-live="polite">
  <div class="toast toast-ok">Saved<span class="toast-x">×2</span></div>
</div>

<div class="modal on" role="dialog" aria-modal="true" aria-labelledby="modalTitle">
  <div class="modal-scrim" onclick="modals.close()"></div>
  <div class="modal-box wide">
    <button class="modal-x" aria-label="Close" onclick="modals.close()">✕</button>
    <h3 id="modalTitle">…</h3>
    …
  </div>
</div>
```

`aria-live="polite"` on the stack, not on each toast — announcing each new node
individually interrupts a screen reader mid-sentence. A `danger` toast may use
`role="alert"` in its own region if it must interrupt.

## When an action requires a confirm

| Action | Confirm | Note required |
|---|---|---|
| Delete a record | ✓ `danger` | — |
| Delete a backup set, drop a notification | ✓ `danger` | — |
| Restore a backup over live data | ✓ `danger` | — |
| Send a task back for revision (stage → 1) | ✓ | **✓** |
| Report a task complete (stage → done) | ✓ | **✓** |
| Approve a task | ✓ | score required instead |
| Reset all data | ✓ `danger`, typed confirmation | — |
| Save a setting | ✗ | — |

The note-required rows are not a style choice: `module-task-stages` refuses the
transition without one, so the dialog must collect it or the call fails at the edge.

## Focus

1. Capture `document.activeElement` when the **first** modal opens.
2. Move focus to the dialog's first focusable element (the source does this after 40 ms, so
   the element exists and the browser does not scroll the page).
3. Trap Tab inside the dialog.
4. Restore the captured element when the **last** modal closes.

Skipping step 4 is the most common accessibility bug in dashboards: every dialog dumps the
keyboard user back at the top of the document.
