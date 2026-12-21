/**
 * export-pdf-print — printing to PDF through the browser, with the role gate.
 *
 * Source: Company Work Dashboard v3.4-22 — `const PDF` (app.js L5117),
 * `exportAllowed()`, `attachmentsVisible()` and the `@media print` rules in `index.html`.
 *
 * No PDF library. The browser's own print-to-PDF renders fonts, Korean and Vietnamese
 * text, images and page breaks correctly for free; a client-side PDF library is a 300 KB
 * download that gets CJK wrong. The work is in the **stylesheet** and in the gate.
 */

/** Exports leave the system, so they are an ops decision, not a module grant. */
export const EXPORT_ROLES = ['admin', 'manager'];
export const PAGE_SIZES = ['A4', 'Letter'];
export const ORIENTATIONS = ['portrait', 'landscape'];

/** `@page` plus the rules that stop a row or a signature splitting across pages. */
export function printCss({ size = 'A4', orientation = 'portrait', margin = '14mm' } = {}) {
  const page = `${PAGE_SIZES.includes(size) ? size : 'A4'} ${ORIENTATIONS.includes(orientation) ? orientation : 'portrait'}`;
  return `@page { size: ${page}; margin: ${margin}; }
@media print {
  html, body { background: #fff !important; color: #000 !important; }
  .no-print, nav, .toolbar, .modal, .toast-stack { display: none !important; }
  .print-only { display: block !important; }
  /* A table may break; a row and a signature block may not. */
  table { page-break-inside: auto; width: 100%; border-collapse: collapse; }
  tr, .rp-sign, .avoid-break { page-break-inside: avoid; }
  thead { display: table-header-group; }
  tfoot { display: table-footer-group; }
  h1, h2, h3 { page-break-after: avoid; }
  a[href]::after { content: ""; }        /* no URL spam after every link */
  img { max-width: 100% !important; }
}`;
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.user]
 * @param {()=>boolean} [opts.canExport]  Defaults to the role check.
 * @param {object} [opts.win]             `{ print, matchMedia, addEventListener, … }`
 * @param {Document} [opts.doc]
 * @param {(entry)=>void} [opts.audit]
 */
export function createPrinter(opts = {}) {
  const user = opts.user || (() => null);
  const canExport = opts.canExport || (() => EXPORT_ROLES.includes(user()?.role));
  const win = opts.win || (typeof window !== 'undefined' ? window : null);
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const audit = opts.audit || (() => {});
  const nowIso = opts.now || (() => new Date().toISOString());

  const api = {
    EXPORT_ROLES, printCss,
    allowed: () => !!canExport(),

    /**
     * Attachments on other people's work stay hidden from staff — including in a print,
     * which is the easiest place to forget.
     */
    attachmentsVisible: () => !!canExport(),

    /** Inject the print stylesheet once. Returns a remover. */
    installCss(options) {
      if (!doc?.createElement) return () => {};
      const style = doc.createElement('style');
      style.setAttribute('data-print-css', '1');
      style.textContent = printCss(options);
      doc.head?.appendChild?.(style);
      return () => { try { style.remove(); } catch { /* already gone */ } };
    },

    /**
     * Print the current page.
     *
     * `beforeprint`/`afterprint` are deliberately used rather than a timer: the print
     * dialog blocks, and a `setTimeout` cleanup either runs too early (the page is
     * already captured) or leaves the document in print state if the user cancels.
     */
    async print({ title, documentTitle, onBefore, onAfter } = {}) {
      if (!canExport()) return { ok: false, reason: 'forbidden' };
      if (!win?.print) return { ok: false, reason: 'unsupported' };
      const previousTitle = doc?.title;
      // The browser uses document.title as the suggested PDF file name.
      if (documentTitle && doc) doc.title = documentTitle;
      let restored = false;
      const restore = () => {
        if (restored) return;
        restored = true;
        if (doc && previousTitle !== undefined) doc.title = previousTitle;
        try { onAfter?.(); } catch { /* caller's problem, not ours */ }
      };
      try { onBefore?.(); } catch { /* same */ }
      win.addEventListener?.('afterprint', restore, { once: true });
      try { win.print(); } catch (error) { restore(); return { ok: false, reason: 'failed', error }; }
      // Browsers that never fire `afterprint` (older Safari) still get cleaned up.
      if (!win.onafterprintSupported) restore();
      audit({ action: 'update', module: 'export', targetId: 'print',
        after: `${title || documentTitle || 'page'} · ${nowIso()}` });
      return { ok: true, title: documentTitle || previousTitle };
    },

    /**
     * Render a document into a hidden iframe and print only that. Use when the page
     * around it must not be touched — a report opened from a modal, for instance.
     */
    async printHtml(html, { documentTitle = 'document', styles = '', options } = {}) {
      if (!canExport()) return { ok: false, reason: 'forbidden' };
      if (!doc?.createElement) return { ok: false, reason: 'unsupported' };
      const frame = doc.createElement('iframe');
      frame.setAttribute('aria-hidden', 'true');
      frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
      doc.body?.appendChild?.(frame);
      const inner = frame.contentDocument || frame.contentWindow?.document;
      if (!inner) { frame.remove?.(); return { ok: false, reason: 'unsupported' }; }
      inner.open();
      inner.write(`<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(documentTitle)}</title>`
        + `<style>${printCss(options)}${styles}</style></head><body>${html}</body></html>`);
      inner.close();
      try {
        // Images must be decoded before printing, or the PDF has empty boxes where the
        // logo and the signatures should be.
        await waitForImages(inner);
        frame.contentWindow?.focus?.();
        frame.contentWindow?.print?.();
      } catch (error) { frame.remove?.(); return { ok: false, reason: 'failed', error }; }
      audit({ action: 'update', module: 'export', targetId: 'print', after: documentTitle });
      return { ok: true, cleanup: () => { try { frame.remove(); } catch { /* gone */ } } };
    },

    /** `Company_Person_2026-10.pdf` — safe on every filesystem. */
    fileName(parts, ext = 'pdf') {
      const safe = (s) => String(s ?? '').replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();
      return `${(parts || []).map(safe).filter(Boolean).join('_')}.${ext}`;
    },
  };

  return api;
}

function waitForImages(d, timeoutMs = 3000) {
  const imgs = [...(d.images || [])].filter((i) => !i.complete);
  if (!imgs.length) return Promise.resolve();
  return Promise.race([
    Promise.all(imgs.map((i) => new Promise((res) => {
      i.addEventListener('load', res, { once: true });
      i.addEventListener('error', res, { once: true });
    }))),
    new Promise((res) => setTimeout(res, timeoutMs)),
  ]);
}

function escapeHtml(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
