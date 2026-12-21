# Word

## What renders

| Works | Does not |
|---|---|
| Tables, borders, cell background | CSS grid, flexbox |
| Inline styles, a `<style>` block | external stylesheets |
| `@page` size and margins (with the namespaces) | `position: fixed`, `position: sticky` |
| `<img>` with a data URL or an absolute URL | CSS `background-image` |
| `page-break-inside: avoid`, `page-break-before` | modern layout features generally |
| Basic lists, headings, bold/italic | web fonts |

Treat it as HTML from about 2003. Tables for layout are the correct answer here, which is
the one context where that is still true.

## Images

A **data URL** is the only reliable option: an external URL may not load when the file is
opened offline, or behind a corporate proxy, and a signed URL (`data-file-storage`) will
have expired by then.

That is why signatures stay inline base64 (`setting-staff-master`): they must still render
in a document opened six months later.

## Fonts

Specify a stack the recipient is likely to have — `Malgun Gothic` on Windows for Korean,
`Segoe UI`/`Arial` for Latin. A web font will not load. If the exact typeface matters more
than editability, send a PDF (`export-pdf-print`).

## Encoding

```js
const html = '﻿' + buildWordHtml(body);
new Blob([html], { type: 'application/msword;charset=utf-8' });
```

Both halves are needed. The BOM is what Word actually reads; the `charset` in the MIME
type is what the browser uses when the file is opened from a server rather than from
disk.

## When to use real .docx

| Need | Use |
|---|---|
| Editable, simple layout | this skill |
| Fixed layout, exact fonts | `export-pdf-print` |
| Tracked changes, comments, content controls, strict .docx | a real .docx library |
| Headers/footers with page numbers | a real .docx library |

A `.doc` HTML file cannot express page numbers or document-level headers; Word's own
print dialog can add them, but they are not in the file.
