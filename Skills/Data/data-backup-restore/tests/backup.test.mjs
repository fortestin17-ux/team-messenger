import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBackup, sanitiseConfig, FORMAT, VERSION, SECRET_KEYS, NOT_INCLUDED } from '../scripts/index.js';

const DATA = {
  tasks: [{ id: 't1', title: 'A' }, { id: 't2', title: 'Sample', demo: true }],
  daily: [{ id: 'd1', content: 'x' }],
};
const CONFIG = { BRAND_COMPANY: 'Company', GH_TOKEN: 'ghp_secret', CF_API_TOKEN: 'cf_secret',
  GEMINI_API_KEY: 'gcm1:abc', CONNECTORS: [{ id: 'c1', name: 'CRM', url: 'https://a.test', key: 'conn_secret' }] };
const mk = (over = {}) => {
  const imported = []; const saved = []; const audits = []; let reset = 0;
  const config = { ...CONFIG, ...(over.configValue || {}) };
  const api = createBackup({
    modules: ['tasks', 'daily'], read: (m) => DATA[m] || [], config: () => config,
    members: () => [{ id: 'eric@co', name: 'Eric', empCode: 'ERIC', role: 'admin', active: true, grants: '*', secretField: 'x' }],
    meta: () => ({ company: 'Company', app: 'work' }),
    importRows: async (m, rows) => { imported.push([m, rows.length]); return { ok: true, imported: rows.length }; },
    saveConfig: async (p) => saved.push(p), resetRecords: async () => { reset += 1; return 3; },
    canExport: () => true, canImport: () => true, audit: (e) => audits.push(e),
    now: () => '2026-10-22T09:00:00Z', ...over });
  return { api, imported, saved, audits, config, get reset() { return reset; } };
};

test('secrets are blanked, including connector keys', () => {
  const c = sanitiseConfig(CONFIG);
  for (const k of SECRET_KEYS) if (k in c) assert.equal(c[k], '', k);
  assert.equal(c.CONNECTORS[0].key, '');
  assert.equal(c.CONNECTORS[0].name, 'CRM');
  assert.equal(CONFIG.GH_TOKEN, 'ghp_secret');          // the input is untouched
});

test('a snapshot carries the format, the data and what it does NOT contain', () => {
  const doc = mk().api.snapshot();
  assert.deepEqual([doc._meta.format, doc._meta.version, doc._meta.company], [FORMAT, VERSION, 'Company']);
  assert.deepEqual(doc._meta.notIncluded, NOT_INCLUDED);
  assert.deepEqual(doc.tasks.map((t) => t.id), ['t1']);  // demo excluded
  assert.equal(doc.daily.length, 1);
  assert.equal(doc.members[0].empCode, 'ERIC');
  assert.equal('secretField' in doc.members[0], false);  // only the listed fields
});

test('no secret survives into the exported text', () => {
  const r = mk().api.export();
  assert.equal(r.ok, true);
  for (const s of ['ghp_secret', 'cf_secret', 'gcm1:abc', 'conn_secret']) {
    assert.ok(!r.text.includes(s), s);
  }
  assert.equal(r.fileName, 'Company_2026-10-22.json');
  assert.match(r.doc._meta.at, /^2026-10-22/);
});

test('demo rows can be included deliberately', () => {
  assert.equal(mk().api.snapshot({ includeDemo: true }).tasks.length, 2);
});

test('export is admin-only', () => {
  assert.deepEqual(mk({ canExport: () => false }).api.export(), { ok: false, reason: 'forbidden' });
});

test('inspect refuses malformed, foreign and newer documents', () => {
  const { api } = mk();
  assert.equal(api.inspect('{not json').reason, 'malformed');
  assert.equal(api.inspect('[1,2]').reason, 'shape');
  assert.equal(api.inspect(JSON.stringify({ _meta: { format: 'other-app' } })).reason, 'foreign');
  assert.equal(api.inspect(JSON.stringify({ _meta: { format: FORMAT, version: 99 }, tasks: [] })).reason, 'newerVersion');
  assert.equal(api.inspect(JSON.stringify({ _meta: { format: FORMAT } })).reason, 'empty');
});

test('inspect counts and warns', () => {
  const { api } = mk();
  const doc = api.snapshot();
  const seen = api.inspect(JSON.stringify(doc));
  assert.deepEqual([seen.counts, seen.members, seen.hasConfig], [{ tasks: 1, daily: 1 }, 1, true]);
  assert.deepEqual(seen.warnings, []);

  const legacy = api.inspect(JSON.stringify({ tasks: [{ id: 'a' }] }));
  assert.deepEqual(legacy.warnings, ['noFormatMarker']);
  const foreignCo = api.inspect(JSON.stringify({ _meta: { format: FORMAT, company: 'Messenger' }, tasks: [] , config: {} }));
  assert.ok(foreignCo.warnings.includes('differentCompany'));
  const withDemo = api.inspect(JSON.stringify({ _meta: { format: FORMAT }, tasks: [{ id: 'a', demo: true }] }));
  assert.ok(withDemo.warnings.includes('containsDemoRows'));
});

test('plan writes nothing and states the consequence', () => {
  const h = mk();
  const text = JSON.stringify(h.api.snapshot());
  const merge = h.api.plan(text, { mode: 'merge' });
  assert.deepEqual([merge.rows, merge.willDelete, merge.existing.tasks], [2, 0, 2]);
  const replace = h.api.plan(text, { mode: 'replace' });
  assert.equal(replace.willDelete, 3);                  // 2 tasks + 1 daily currently live
  assert.deepEqual(replace.notIncluded, NOT_INCLUDED);
  assert.equal(h.imported.length, 0);
  assert.equal(h.api.plan(text, { mode: 'teleport' }).reason, 'unknownMode');
});

test('restore refuses without confirmation and hands back the plan', async () => {
  const h = mk();
  const r = await h.api.restore(JSON.stringify(h.api.snapshot()));
  assert.equal(r.reason, 'needConfirm');
  assert.equal(r.plan.rows, 2);
  assert.equal(h.imported.length, 0);
});

test('restore writes records first, then settings', async () => {
  const h = mk();
  const r = await h.api.restore(JSON.stringify(h.api.snapshot()), { confirmed: true });
  assert.equal(r.ok, true);
  assert.deepEqual(h.imported, [['tasks', 1], ['daily', 1]]);
  assert.equal(h.saved.length, 1);
  assert.equal(r.configRestored, true);
  assert.equal(r.resetCursors, true);
  assert.match(h.audits.at(-1).after, /merge · 2 row\(s\), 0 failure\(s\)/);
});

test('replace clears first; merge does not', async () => {
  const h1 = mk();
  await h1.api.restore(JSON.stringify(h1.api.snapshot()), { mode: 'replace', confirmed: true });
  assert.equal(h1.reset, 1);
  const h2 = mk();
  await h2.api.restore(JSON.stringify(h2.api.snapshot()), { mode: 'merge', confirmed: true });
  assert.equal(h2.reset, 0);
});

test('a failed reset stops the restore before anything is written', async () => {
  const h = mk({ resetRecords: async () => { throw new Error('rls'); } });
  const r = await h.api.restore(JSON.stringify(h.api.snapshot()), { mode: 'replace', confirmed: true });
  assert.equal(r.reason, 'resetFailed');
  assert.equal(h.imported.length, 0);
});

test('blanked secrets are never written back over live ones', async () => {
  const h = mk();
  await h.api.restore(JSON.stringify(h.api.snapshot()), { confirmed: true });
  const patch = h.saved[0];
  for (const k of SECRET_KEYS) assert.equal(k in patch, false, k);
  assert.equal(patch.CONNECTORS[0].key, 'conn_secret');   // taken from the live list
  assert.equal(patch.BRAND_COMPANY, 'Company');
});

test('a connector that is new in the file gets no key rather than a wrong one', async () => {
  const h = mk();
  const doc = h.api.snapshot();
  doc.config.CONNECTORS.push({ id: 'c2', name: 'New', url: 'https://b.test', key: '' });
  await h.api.restore(JSON.stringify(doc), { confirmed: true });
  assert.equal(h.saved[0].CONNECTORS.find((c) => c.id === 'c2').key, '');
});

test('settings can be skipped entirely', async () => {
  const h = mk();
  const r = await h.api.restore(JSON.stringify(h.api.snapshot()), { confirmed: true, restoreConfig: false });
  assert.equal(r.configRestored, false);
  assert.equal(h.saved.length, 0);
});

test('one module failing does not abort the rest', async () => {
  const h = mk({ importRows: async (m, rows) => { if (m === 'tasks') throw new Error('too big'); return { ok: true, imported: rows.length }; } });
  const r = await h.api.restore(JSON.stringify(h.api.snapshot()), { confirmed: true });
  assert.equal(r.ok, false);
  assert.deepEqual(r.results.map((x) => [x.module, x.ok]), [['tasks', false], ['daily', true]]);
  assert.equal(r.failed.length, 1);
});

test('restore is admin-only', async () => {
  const h = mk({ canImport: () => false });
  assert.deepEqual(await h.api.restore('{}', { confirmed: true }), { ok: false, reason: 'forbidden' });
});
