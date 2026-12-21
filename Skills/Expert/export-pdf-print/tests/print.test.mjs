import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPrinter, printCss, EXPORT_ROLES, PAGE_SIZES } from '../scripts/index.js';

const fakeDoc = () => {
  const head = { children: [], appendChild(n) { this.children.push(n); } };
  const body = { children: [], appendChild(n) { this.children.push(n); } };
  return { title: 'Work Dashboard', head, body, images: [],
    createElement: (tag) => ({ tag, style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; },
      remove() { this.removed = true; },
      contentDocument: tag === 'iframe' ? { written: '', images: [], open() {}, write(s) { this.written += s; }, close() {} } : null,
      contentWindow: tag === 'iframe' ? { focus() {}, print() { this.printed = true; } } : null }) };
};
const fakeWin = ({ fires = true } = {}) => {
  const listeners = {};
  return { printed: 0, listeners, onafterprintSupported: fires,
    print() { this.printed += 1; if (fires) setImmediate(() => listeners.afterprint?.()); },
    addEventListener: (t, fn) => { listeners[t] = fn; } };
};
const mk = (over = {}) => {
  const doc = over.doc || fakeDoc(); const win = over.win || fakeWin(); const audits = [];
  const api = createPrinter({ user: () => ({ role: 'manager' }), doc, win, audit: (e) => audits.push(e), ...over });
  return { api, doc, win, audits };
};

test('exporting is an ops decision, not a module grant', () => {
  assert.deepEqual(EXPORT_ROLES, ['admin', 'manager']);
  assert.equal(mk({ user: () => ({ role: 'admin' }) }).api.allowed(), true);
  assert.equal(mk({ user: () => ({ role: 'employee' }) }).api.allowed(), false);
  assert.equal(mk({ user: () => null }).api.allowed(), false);
});

test('attachments follow the same gate as the export', () => {
  assert.equal(mk({ user: () => ({ role: 'employee' }) }).api.attachmentsVisible(), false);
  assert.equal(mk().api.attachmentsVisible(), true);
});

test('the stylesheet keeps rows and signatures whole', () => {
  const css = printCss();
  assert.match(css, /@page \{ size: A4 portrait/);
  assert.match(css, /tr, \.rp-sign, \.avoid-break \{ page-break-inside: avoid/);
  assert.match(css, /thead \{ display: table-header-group/);
  assert.match(css, /a\[href\]::after \{ content: ""/);
  assert.match(css, /background: #fff !important/);
  assert.deepEqual(PAGE_SIZES, ['A4', 'Letter']);
});

test('page setup is validated, not trusted', () => {
  assert.match(printCss({ size: 'Legal', orientation: 'sideways' }), /size: A4 portrait/);
  assert.match(printCss({ size: 'Letter', orientation: 'landscape', margin: '5mm' }), /size: Letter landscape; margin: 5mm/);
});

test('installCss adds one style element and removes it again', () => {
  const h = mk();
  const off = h.api.installCss({ size: 'Letter' });
  assert.equal(h.doc.head.children.length, 1);
  assert.match(h.doc.head.children[0].textContent, /Letter/);
  off();
  assert.equal(h.doc.head.children[0].removed, true);
});

test('the document title drives the suggested file name and is restored', async () => {
  const h = mk();
  const titles = [];
  const r = await h.api.print({ documentTitle: 'Company_YS_2026-10', onBefore: () => titles.push(h.doc.title) });
  assert.equal(r.ok, true);
  assert.equal(h.win.printed, 1);
  await new Promise((res) => setImmediate(res));
  assert.equal(h.doc.title, 'Work Dashboard');
});

test('cleanup runs on afterprint, and exactly once', async () => {
  const h = mk();
  let after = 0;
  await h.api.print({ documentTitle: 'x', onAfter: () => { after += 1; } });
  await new Promise((res) => setImmediate(res));
  h.win.listeners.afterprint?.();
  assert.equal(after, 1);
});

test('a browser that never fires afterprint is still cleaned up', async () => {
  const h = mk({ win: fakeWin({ fires: false }) });
  let after = 0;
  await h.api.print({ documentTitle: 'x', onAfter: () => { after += 1; } });
  assert.equal(after, 1);
  assert.equal(h.doc.title, 'Work Dashboard');
});

test('a throwing hook does not break the print', async () => {
  const h = mk();
  const r = await h.api.print({ onBefore: () => { throw new Error('bad'); }, onAfter: () => { throw new Error('worse'); } });
  assert.equal(r.ok, true);
});

test('printing is refused for staff and when unsupported', async () => {
  assert.deepEqual(await mk({ user: () => ({ role: 'employee' }) }).api.print(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await mk({ win: {} }).api.print(), { ok: false, reason: 'unsupported' });
  const broken = mk({ win: { print() { throw new Error('no printer'); }, addEventListener() {} } });
  assert.equal((await broken.api.print()).reason, 'failed');
});

test('printHtml builds a complete document in a hidden iframe', async () => {
  const h = mk();
  const r = await h.api.printHtml('<h1>Report</h1>', { documentTitle: 'LUVIA_YS_2026-10', styles: '.x{color:red}' });
  assert.equal(r.ok, true);
  const frame = h.doc.body.children[0];
  const html = frame.contentDocument.written;
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<meta charset="utf-8">/);
  assert.match(html, /<title>LUVIA_YS_2026-10<\/title>/);
  assert.match(html, /page-break-inside: avoid/);
  assert.match(html, /\.x\{color:red\}/);
  assert.match(html, /<h1>Report<\/h1>/);
  assert.equal(frame.attrs['aria-hidden'], 'true');
  r.cleanup();
  assert.equal(frame.removed, true);
});

test('the iframe title is escaped', async () => {
  const h = mk();
  await h.api.printHtml('<p>x</p>', { documentTitle: '</title><script>bad()</script>' });
  assert.ok(!h.doc.body.children[0].contentDocument.written.includes('<script>bad()'));
});

test('printHtml is gated and audited', async () => {
  assert.deepEqual(await mk({ user: () => ({ role: 'employee' }) }).api.printHtml('<p/>'), { ok: false, reason: 'forbidden' });
  const h = mk();
  await h.api.printHtml('<p/>', { documentTitle: 'doc' });
  assert.deepEqual([h.audits[0].module, h.audits[0].after], ['export', 'doc']);
});

test('file names are safe and skip empty parts', () => {
  const { api } = mk();
  assert.equal(api.fileName(['Company', 'Yoon Seo', '2026-10']), 'Company_Yoon Seo_2026-10.pdf');
  assert.equal(api.fileName(['A/B', '', 'C:D'], 'doc'), 'A-B_C-D.doc');
  assert.equal(api.fileName([]), '.pdf');
});
