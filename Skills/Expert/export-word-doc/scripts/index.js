/**
 * export-word-doc — a downloadable Word document, built from HTML.
 *
 * Source: Company Work Dashboard v3.4-22 — `downloadDoc()` (app.js L5109) and
 * `exportAllowed()`.
 *
 * Word opens an HTML file with a `.doc` extension and the right MIME type, and renders
 * it with full styling. That is the whole trick, and it is why the source does not pull
 * in a .docx library: no dependency, no font embedding, and the recipient can edit the
 * figures — which is the point of sending Word rather than PDF.
 */

export const MIME = 'application/msword';
export const EXPORT_ROLES = ['admin', 'manager'];

/**
 * The Office namespaces and `w:WordDocument` block. Word needs them to treat the file as
 * a document rather than as a web page: without them the page setup is ignored and it
 * opens in Web Layout.
 */
export function wordHeader({ title = 'Document', landscape = false, marginMm = 18, lang = 'en' } = {}) {
  const size = landscape ? '29.7cm 21.0cm' : '21.0cm 29.7cm';
  return `<!doctype html>
<html xmlns:o="urn:schemas-microsoft-com:office:office"
      xmlns:w="urn:schemas-microsoft-com:office:word"
      xmlns="http://www.w3.org/TR/REC-html40" lang="${escapeAttr(lang)}">
<head>
<meta charset="utf-8">
<meta name="ProgId" content="Word.Document">
<title>${escapeHtml(title)}</title>
<!--[if gte mso 9]><xml><w:WordDocument>
  <w:View>Print</w:View><w:Zoom>100</w:Zoom><w:DoNotOptimizeForBrowser/>
</w:WordDocument></xml><![endif]-->
<style>
@page { size: ${size}; margin: ${marginMm}mm; }
body { font-family: "Malgun Gothic", "Segoe UI", Arial, sans-serif; font-size: 11pt; color: #000; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #999; padding: 6px 8px; font-size: 10.5pt; vertical-align: top; }
th { background: #f0f0f0; }
h1 { font-size: 16pt; } h2 { font-size: 13pt; }
.rp-sign { page-break-inside: avoid; }
</style>
</head>
<body>`;
}

export const WORD_FOOTER = '</body></html>';

/** A full document from a body fragment. */
export function buildWordHtml(bodyHtml, options = {}) {
  return wordHeader(options) + String(bodyHtml ?? '') + WORD_FOOTER;
}

/**
 * A UTF-8 BOM, because Word guesses the encoding of a `.doc` HTML file and guesses
 * wrong: without it, Korean and Vietnamese open as mojibake.
 */
export const BOM = '﻿';

/** Table HTML from rows and columns, escaped. */
export function tableHtml(columns, rows, { caption } = {}) {
  const cols = columns || [];
  const head = `<tr>${cols.map((c) => `<th>${escapeHtml(c.label ?? c.key ?? c)}</th>`).join('')}</tr>`;
  const body = (rows || []).map((r) => `<tr>${cols.map((c) => {
    const key = c.key ?? c;
    const v = r?.[key];
    return `<td${c.align ? ` style="text-align:${escapeAttr(c.align)}"` : ''}>${escapeHtml(v ?? '')}</td>`;
  }).join('')}</tr>`).join('');
  return `<table>${caption ? `<caption>${escapeHtml(caption)}</caption>` : ''}`
    + `<thead>${head}</thead><tbody>${body}</tbody></table>`;
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.user]
 * @param {()=>boolean} [opts.canExport]
 * @param {Document} [opts.doc]
 * @param {object} [opts.urlApi]   `{ createObjectURL, revokeObjectURL }`
 * @param {(entry)=>void} [opts.audit]
 */
export function createWordExporter(opts = {}) {
  const user = opts.user || (() => null);
  const canExport = opts.canExport || (() => EXPORT_ROLES.includes(user()?.role));
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const urlApi = opts.urlApi || (typeof URL !== 'undefined' ? URL : null);
  const BlobCtor = opts.Blob || (typeof Blob !== 'undefined' ? Blob : null);
  const audit = opts.audit || (() => {});

  const api = {
    MIME, EXPORT_ROLES, buildWordHtml, tableHtml, wordHeader,
    allowed: () => !!canExport(),

    fileName(parts, ext = 'doc') {
      const safe = (s) => String(s ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
      return `${(parts || []).map(safe).filter(Boolean).join('_')}.${ext}`;
    },

    /** The bytes, without downloading them — for a test, or to send elsewhere. */
    build(bodyHtml, options = {}) {
      if (!canExport()) return { ok: false, reason: 'forbidden' };
      const html = BOM + buildWordHtml(bodyHtml, options);
      return { ok: true, html, bytes: html.length, mime: MIME };
    },

    /** Build and download. Uses a Blob URL, revoked after the click. */
    download(bodyHtml, { fileName = 'document.doc', ...options } = {}) {
      const built = api.build(bodyHtml, options);
      if (!built.ok) return built;
      if (!doc?.createElement || !urlApi?.createObjectURL || !BlobCtor) {
        return { ok: false, reason: 'unsupported', html: built.html };
      }
      const blob = new BlobCtor([built.html], { type: `${MIME};charset=utf-8` });
      const url = urlApi.createObjectURL(blob);
      const a = doc.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.display = 'none';
      doc.body?.appendChild?.(a);
      a.click();
      // Revoking synchronously cancels the download in Firefox; the next tick is safe.
      setTimeout(() => {
        try { a.remove(); } catch { /* gone */ }
        try { urlApi.revokeObjectURL(url); } catch { /* gone */ }
      }, 0);
      audit({ action: 'update', module: 'export', targetId: 'word', after: fileName });
      return { ok: true, fileName, bytes: built.bytes };
    },

    /** Turn `module-monthly-report`'s print model into a body. */
    fromPrintModel(model) {
      if (!model) return '';
      const rows = tableHtml(
        [{ key: 'date', label: 'Date' }, { key: 'taskId', label: 'Task ID' },
          { key: 'title', label: 'Title' }, { key: 'score', label: 'Score', align: 'right' }],
        model.rows || []);
      const signatures = (model.signatures || []).map((s) => `<td style="border:0;padding:18px 12px;text-align:center">`
        + `${s.sign ? `<img src="${escapeAttr(s.sign)}" style="max-height:48px"><br>` : '<br><br>'}`
        + `<span style="border-top:1px solid #000;padding-top:4px">${escapeHtml(s.name)}</span></td>`).join('');
      return `<h1>${escapeHtml(model.company || '')}</h1>`
        + `<h2>${escapeHtml(model.title || '')}</h2>`
        + `<p>${escapeHtml(model.project || '')} · ${escapeHtml(model.period || '')}</p>`
        + rows
        + `<p><b>Total:</b> ${escapeHtml(model.total ?? '-')}</p>`
        + (signatures ? `<table class="rp-sign" style="border:0;margin-top:24px"><tr>${signatures}</tr></table>` : '')
        + (model.signed ? `<p style="font-size:9pt;color:#555">Signed ${escapeHtml(model.signedAt)} · ${escapeHtml(model.signedBy)}</p>` : '');
    },
  };

  return api;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function escapeAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
