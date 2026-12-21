---
name: export-word-doc
description: Port a downloadable Word document built from HTML — the Office namespaces and w:WordDocument block Word needs to open it as a document rather than a web page, a UTF-8 BOM so Korean and Vietnamese are not mojibake, escaped table building, a Blob download whose URL is revoked on the next tick (revoking synchronously cancels it in Firefox), and the same ops-only export gate as PDF. Use when adding a .doc export or an editable alternative to PDF.
---

# Word export

Source: Company Work Dashboard v3.4-22 — `downloadDoc()`, `exportAllowed()`.
**Status: ported verbatim**, with the Office header, the BOM and the table builder made
explicit.

## 1. HTML in a `.doc`

Word opens an HTML file with a `.doc` extension and `application/msword`, and renders it
with full styling — tables, borders, images, page setup. No `.docx` library, no font
embedding, no dependency.

Why Word at all, when `export-pdf-print` exists: the recipient can **edit** it. A monthly
report that a manager adjusts before sending is a Word file; one that is final is a PDF.

Two details make the difference between a document and a web page in Word's eyes:

* the `xmlns:o` / `xmlns:w` namespaces and the `<w:WordDocument>` block — without them
  the `@page` setup is ignored and the file opens in Web Layout;
* a **UTF-8 BOM** — Word guesses the encoding of a `.doc` and guesses wrong, so Korean
  and Vietnamese open as mojibake.

## 2. API

| Member | Notes |
|---|---|
| `allowed()` | admin or manager, same gate as PDF |
| `build(bodyHtml, options)` | `{html, bytes, mime}` — the bytes, without downloading |
| `download(bodyHtml, {fileName, ...options})` | Blob download |
| `fromPrintModel(model)` | `module-monthly-report`'s model → a body |
| `tableHtml(columns, rows)` / `buildWordHtml` / `wordHeader` | exported pure |
| `fileName(parts, ext)` | filesystem-safe |

Options: `title` · `landscape` · `marginMm` · `lang`.

## 3. Wiring

```js
const word = createWordExporter({ user: () => AUTH.current, audit: (e) => AUDIT.push(e) });

docBtn.disabled = !word.allowed();
docBtn.onclick = () => {
  const model = report.printModel(doc);
  word.download(word.fromPrintModel(model), {
    fileName: word.fileName([model.company, model.title], 'doc'),
    title: model.title, landscape: false,
  });
};
```

## 4. Pitfalls already solved

1. **Mojibake.** No BOM, and Word reads a UTF-8 file as the system code page. Every
   Korean and Vietnamese character is wrong, and it looks like a font problem.
2. **Web Layout.** Without the Office namespaces the page setup is ignored, so the margins
   and the page size do nothing.
3. **Revoking the Blob URL synchronously** cancels the download in Firefox. It is revoked
   on the next tick, after the click.
4. **The anchor left in the DOM** — removed with the URL.
5. **Unescaped content.** A task title containing `<` or `&` corrupts the document;
   everything goes through an escaper, including image `src` attributes.
6. **A missing signature image** rendering a broken-image icon in a document someone will
   print. An empty slot becomes a ruled line instead.
7. **A file name with `/` or `:`** fails to save. Sanitised.
8. **Staff exporting.** Same ops-only gate as `export-pdf-print`: an export leaves the
   system.
9. **`.docx` expectations.** This produces a `.doc` (HTML). Word, LibreOffice and Google
   Docs all open it; a strict `.docx` parser will not. Say `.doc` in the UI.

## 5. Reference

`reference/word.md` — what Word supports, images, and when to use real .docx.

## 6. Test

```bash
npm test
```
