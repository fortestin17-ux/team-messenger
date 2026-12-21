import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createWordExporter, buildWordHtml, wordHeader, tableHtml, MIME, BOM, EXPORT_ROLES,
} from '../scripts/index.js';

const fakeDoc = () => {
  const body = { children: [], appendChild(n) { this.children.push(n); } };
  return { body, createElement: () => ({ style: {}, click() { this.clicked = true; }, remove() { this.removed = true; } }) };
};
const fakeUrl = () => {
  const made = []; const revoked = [];
  return { made, revoked, createObjectURL: (b) => { made.push(b); return `blob:${made.length}`; },
    revokeObjectURL: (u) => revoked.push(u) };
};
class FakeBlob { constructor(parts, o) { this.parts = parts; this.type = o?.type; } }
const mk = (over = {}) => {
  const doc = fakeDoc(); const urlApi = fakeUrl(); const audits = [];
  const api = createWordExporter({ user: () => ({ role: 'manager' }), doc, urlApi, Blob: FakeBlob,
    audit: (e) => audits.push(e), ...over });
  return { api, doc, urlApi, audits };
};

test('the header carries the Office namespaces Word needs', () => {
  const h = wordHeader({ title: 'Report' });
  assert.match(h, /xmlns:o="urn:schemas-microsoft-com:office:office"/);
  assert.match(h, /xmlns:w="urn:schemas-microsoft-com:office:word"/);
  assert.match(h, /<w:WordDocument>/);
  assert.match(h, /<w:View>Print<\/w:View>/);
  assert.match(h, /<meta name="ProgId" content="Word\.Document">/);
  assert.match(h, /<title>Report<\/title>/);
});

test('page setup follows the orientation and margin', () => {
  assert.match(wordHeader({}), /size: 21\.0cm 29\.7cm; margin: 18mm/);
  assert.match(wordHeader({ landscape: true, marginMm: 10 }), /size: 29\.7cm 21\.0cm; margin: 10mm/);
});

test('the title is escaped', () => {
  const h = wordHeader({ title: '</title><script>bad()</script>' });
  assert.ok(!h.includes('<script>bad()'));
  assert.match(h, /&lt;script&gt;/);
});

test('a built document is a complete HTML file', () => {
  const html = buildWordHtml('<p>Body</p>', { title: 'X' });
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /<p>Body<\/p>/);
  assert.match(html, /<\/body><\/html>$/);
});

test('the BOM is present, so Korean does not open as mojibake', () => {
  const r = mk().api.build('<p>썸네일</p>');
  assert.equal(r.html[0], BOM);
  assert.ok(r.html.includes('썸네일'));
  assert.equal(r.mime, MIME);
});

test('tables are built and escaped', () => {
  const html = tableHtml(
    [{ key: 'a', label: 'A & B' }, { key: 'b', label: 'B', align: 'right' }],
    [{ a: '<script>', b: 1 }, { a: 'ok' }]);
  assert.match(html, /<th>A &amp; B<\/th>/);
  assert.match(html, /<td>&lt;script&gt;<\/td>/);
  assert.match(html, /style="text-align:right"/);
  // a missing value renders an empty cell, never the string "undefined"
  assert.match(html, /<td style="text-align:right"><\/td>/);
  assert.ok(!html.includes('undefined'));
  assert.match(html, /<thead>.*<\/thead><tbody>/s);
});

test('a bare string column works too', () => {
  assert.match(tableHtml(['name'], [{ name: 'Eric' }]), /<th>name<\/th>.*<td>Eric<\/td>/s);
});

test('download creates a blob, clicks, then revokes on the NEXT tick', async () => {
  const h = mk();
  const r = h.api.download('<p>x</p>', { fileName: 'report.doc' });
  assert.deepEqual([r.ok, r.fileName], [true, 'report.doc']);
  const a = h.doc.body.children[0];
  assert.equal(a.clicked, true);
  assert.equal(a.download, 'report.doc');
  assert.match(h.urlApi.made[0].type, /^application\/msword;charset=utf-8$/);
  assert.equal(h.urlApi.revoked.length, 0);         // not yet — Firefox would cancel it
  await new Promise((res) => setTimeout(res, 1));
  assert.deepEqual(h.urlApi.revoked, ['blob:1']);
  assert.equal(a.removed, true);
});

test('the export is audited by file name only', () => {
  const h = mk();
  h.api.download('<p>x</p>', { fileName: 'LUVIA_YS_2026-10.doc' });
  assert.deepEqual([h.audits[0].module, h.audits[0].after], ['export', 'LUVIA_YS_2026-10.doc']);
});

test('exporting is ops-only and matches the PDF gate', () => {
  assert.deepEqual(EXPORT_ROLES, ['admin', 'manager']);
  const staff = mk({ user: () => ({ role: 'employee' }) });
  assert.equal(staff.api.allowed(), false);
  assert.deepEqual(staff.api.build('<p/>'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(staff.api.download('<p/>'), { ok: false, reason: 'forbidden' });
  assert.equal(staff.doc.body.children.length, 0);
});

test('without a DOM the HTML is still returned', () => {
  const api = createWordExporter({ user: () => ({ role: 'admin' }), doc: null, urlApi: null, Blob: null });
  const r = api.download('<p>x</p>');
  assert.deepEqual([r.ok, r.reason], [false, 'unsupported']);
  assert.ok(r.html.includes('<p>x</p>'));
});

test('a print model becomes a document body', () => {
  const model = {
    company: 'Company', title: '2026-10 · Yoon Seo', project: 'Ad Project',
    period: '2026-10-01 ~ 2026-10-31',
    rows: [{ date: '2026-10-12', taskId: 'T-1', title: 'Thumbnails & more', score: '90 / 100' }],
    total: '90 / 100 (90%)',
    signatures: [{ name: 'Yoon Seo', sign: 'data:image/png;base64,AAA' }, { name: 'Eric', sign: '' }],
    signed: true, signedAt: '2026-11-01T00:00:00Z', signedBy: 'Eric',
  };
  const body = mk().api.fromPrintModel(model);
  assert.match(body, /<h1>Company<\/h1>/);
  assert.match(body, /Thumbnails &amp; more/);
  assert.match(body, /<img src="data:image\/png;base64,AAA"/);
  assert.match(body, /border-top:1px solid #000[^<]*">Eric</);   // ruled line, no broken image
  assert.match(body, /Signed 2026-11-01/);
  assert.match(body, /class="rp-sign"/);
  assert.equal(mk().api.fromPrintModel(null), '');
});

test('file names are safe', () => {
  const { api } = mk();
  assert.equal(api.fileName(['Company', 'Yoon Seo', '2026-10']), 'Company_Yoon Seo_2026-10.doc');
  assert.equal(api.fileName(['A/B', '', 'C:D'], 'docx'), 'A-B_C-D.docx');
});
