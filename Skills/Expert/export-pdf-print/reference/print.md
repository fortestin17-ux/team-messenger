# Print

## The stylesheet

```css
@page { size: A4 portrait; margin: 14mm; }
@media print {
  html, body { background: #fff !important; color: #000 !important; }
  .no-print, nav, .toolbar, .modal, .toast-stack { display: none !important; }
  .print-only { display: block !important; }
  table { page-break-inside: auto; width: 100%; border-collapse: collapse; }
  tr, .rp-sign, .avoid-break { page-break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  h1, h2, h3 { page-break-after: avoid; }
  a[href]::after { content: ""; }
  img { max-width: 100% !important; }
}
```

| Rule | Without it |
|---|---|
| `tr { page-break-inside: avoid }` | a task's row is cut in half across pages |
| `thead { table-header-group }` | page 2 onward has no column headings |
| `h1..h3 { page-break-after: avoid }` | a heading alone at the foot of a page |
| `.rp-sign { page-break-inside: avoid }` | a signature separated from its name |
| `a[href]::after { content: "" }` | every link followed by its URL in brackets |
| forced black on white | a dark-mode report, unreadable and expensive |

## Page setup

| Option | Values | Note |
|---|---|---|
| `size` | `A4` · `Letter` | A4 outside North America |
| `orientation` | `portrait` · `landscape` | landscape for a wide table |
| `margin` | any CSS length | 14 mm clears most printers' unprintable edge |

Headers and footers (page numbers, the date) are added by the **browser**, not by CSS, and
the user can switch them off in the print dialog. Do not try to reproduce them in the
document: they will print twice for everyone who leaves them on.

## What prints badly

| | Fix |
|---|---|
| `position: fixed` elements | repeat on every page; hide them with `.no-print` |
| CSS grid with `fr` units | collapses unpredictably; use a table for tabular data |
| Web fonts | may not load before capture; system stacks (`setting-font`) are safer |
| `overflow: hidden` containers | clip content at the page boundary |
| Very long single rows | nothing can break them; truncate in the model |

## Two paths

| | `print()` | `printHtml()` |
|---|---|---|
| What is printed | the current page, minus `.no-print` | only the HTML you pass |
| The page | must be in a printable state | untouched |
| Use for | a full-screen report view | a report opened from a modal |

`printHtml` builds a complete document in a hidden iframe — doctype, charset, the print
CSS and your styles — so nothing from the host page leaks in and nothing of yours leaks
out. Remember to call its returned `cleanup()` once the dialog has closed.

## Related

`module-monthly-report` produces the model; `export-word-doc` is the editable
alternative for recipients who need to change the figures.
