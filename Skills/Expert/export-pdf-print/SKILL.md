---
name: export-pdf-print
description: Port print-to-PDF without a PDF library — the browser's own renderer (which gets Korean, Vietnamese and Arabic right, unlike a 300 KB client-side library), a print stylesheet that stops rows and signature blocks splitting across pages, document.title set so the suggested file name is right, afterprint-based cleanup instead of a timer, images awaited so the logo is not an empty box, and an ops-only export gate. Use when adding PDF export, printing a report, or a print stylesheet.
---

# Print to PDF

Source: Company Work Dashboard v3.4-22 — `const PDF`, `exportAllowed()`,
`attachmentsVisible()` and the `@media print` rules in `index.html`.
**Status: ported verbatim**, with the iframe path and image waiting added.

## 1. No PDF library

The browser's print-to-PDF renders the system fonts, Korean, Vietnamese and Arabic text,
images and page breaks correctly, for nothing. A client-side PDF library is a ~300 KB
download that needs an embedded CJK font to render a Korean name at all, and still gets
line breaking wrong.

So the work is in two places: the **stylesheet** and the **gate**. Both are here.

## 2. The gate

Exports leave the system, so they are an **ops** decision — admin or manager — not a
module grant. The same check hides attachments on other people's work from staff, and the
easiest place to forget that is a print: the screen hides them, the print stylesheet
reveals everything.

## 3. API

| Member | Notes |
|---|---|
| `allowed()` / `attachmentsVisible()` | the gate |
| `installCss({size, orientation, margin})` | returns a remover |
| `print({documentTitle, onBefore, onAfter})` | prints the page |
| `printHtml(html, {documentTitle, styles})` | hidden iframe; the page is untouched |
| `fileName(parts, ext)` | `Company_Person_2026-10.pdf` |
| `printCss(options)` | exported pure, if you ship it statically |

## 4. Wiring

```js
const printer = createPrinter({ user: () => AUTH.current, audit: (e) => AUDIT.push(e) });
printer.installCss({ size: 'A4', margin: '14mm' });

printBtn.disabled = !printer.allowed();
printBtn.onclick = () => printer.print({
  documentTitle: printer.fileName([brand.company(), emp.realName, month], 'pdf').replace(/\.pdf$/, ''),
  onBefore: () => body.classList.add('printing'),
  onAfter: () => body.classList.remove('printing'),
});

// a report from a modal, without disturbing the page
const r = await printer.printHtml(renderReport(model), { documentTitle: 'Company_YS_2026-10' });
```

## 5. Pitfalls already solved

1. **A row split across pages.** `page-break-inside: avoid` on `tr` and on the signature
   block — the commonest complaint about a printed report.
2. **Headers lost on page 2.** `thead { display: table-header-group }`.
3. **The suggested file name.** The browser uses `document.title`. Set it before printing
   and restore it after, or the PDF is called "Work Dashboard".
4. **Cleanup on a timer.** The print dialog blocks: a `setTimeout` either fires before the
   page is captured or leaves the document in print state when the user cancels.
   `afterprint`, once.
5. **An empty box where the logo should be.** `printHtml` awaits image decode (capped at
   3 s) — signatures and logos are data URLs that decode fast but not instantly.
6. **`a[href]::after { content: attr(href) }`**, which some resets add, prints a URL after
   every link. Explicitly cleared.
7. **Dark mode printed.** Forced to black on white; a dark report wastes a cartridge and
   is unreadable.
8. **Staff printing attachments** they cannot see on screen. Same gate, both places.
9. **A file name with `/` or `:`** fails to save on Windows and macOS. Sanitised.

## 6. Reference

`reference/print.md` — the stylesheet, page setup, and what prints badly.

## 7. Test

```bash
npm test
```
