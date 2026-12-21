import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createChangeLog, diffFields, summarise, NOTABLE } from '../scripts/index.js';

const ENTRIES = [
  { id: 3, at: '2026-10-22T09:00:00Z', actor: 'u1', actorName: 'Eric', action: 'update', module: 'settings', targetId: 'brand', before: { BRAND_COMPANY: 'Old' }, after: { BRAND_COMPANY: 'Messenger' } },
  { id: 2, at: '2026-10-21T09:00:00Z', actor: 'u2', actorName: 'YS', action: 'stage', module: 'tasks', targetId: 't-26', label: '60928 XA → Approved', before: 'review', after: 'approved' },
  { id: 1, at: '2026-10-20T09:00:00Z', actor: 'u1', actorName: 'Eric', action: 'delete', module: 'tasks', targetId: 't-11' },
];
const mk = (entries = ENTRIES, over = {}) => {
  const removed = []; let list = entries.slice();
  const api = createChangeLog({ entries: () => list, canDelete: () => true,
    remove: async (ids) => { removed.push(ids); list = list.filter((e) => !ids.includes(e.id)); },
    clear: async () => { list = []; }, ...over });
  return { api, removed, get list() { return list; } };
};

test('diffFields reports only what moved', () => {
  assert.deepEqual(diffFields({ a: 1, b: 2 }, { a: 1, b: 3 }), [{ field: 'b', before: 2, after: 3 }]);
  assert.deepEqual(diffFields({ a: 1 }, { a: 1 }), []);
  assert.deepEqual(diffFields(null, { a: 1 }), [{ field: 'a', before: undefined, after: 1 }]);
  assert.deepEqual(diffFields({ a: undefined }, {}), []);
});

test('summarise prefers a label, falls back to a diff, truncates', () => {
  assert.equal(summarise({ label: 'x → y' }), 'x → y');
  assert.equal(summarise({ before: { n: 1 }, after: { n: 2 } }), 'n: 1 → 2');
  assert.equal(summarise({ after: 'cleared' }), 'cleared');
  assert.equal(summarise({}), '');
  const big = summarise({ before: { logo: 'd'.repeat(500) }, after: { logo: 'e'.repeat(500) } });
  assert.ok(big.length <= 70 && big.includes('…'));
});

test('rows come newest first with a stable tiebreak', () => {
  const same = [{ id: 1, at: 'T', action: 'a' }, { id: 2, at: 'T', action: 'b' }];
  assert.deepEqual(mk(same).api.page().rows.map((r) => r.id), [2, 1]);
  assert.deepEqual(mk().api.page().rows.map((r) => r.id), [3, 2, 1]);
});

test('paging reports totals and pages', () => {
  const p = mk().api.page({}, { page: 0, size: 2 });
  assert.deepEqual([p.total, p.pages, p.rows.length], [3, 2, 2]);
  assert.deepEqual(mk().api.page({}, { page: 1, size: 2 }).rows.map((r) => r.id), [1]);
});

test('filters by action, module and actor', () => {
  const { api } = mk();
  assert.deepEqual(api.filter({ action: 'delete' }).map((e) => e.id), [1]);
  assert.deepEqual(api.filter({ module: 'tasks' }).map((e) => e.id), [2, 1]);
  assert.deepEqual(api.filter({ actor: 'eric' }).map((e) => e.id), [3, 1]);
});

test('a `to` date includes its own day', () => {
  const { api } = mk();
  assert.deepEqual(api.filter({ to: '2026-10-21' }).map((e) => e.id), [2, 1]);
  assert.deepEqual(api.filter({ from: '2026-10-21' }).map((e) => e.id), [3, 2]);
  assert.deepEqual(api.filter({ from: '2026-10-21', to: '2026-10-21' }).map((e) => e.id), [2]);
});

test('search matches raw fields and the rendered summary', () => {
  const { api } = mk();
  assert.deepEqual(api.filter({ query: 'brand' }).map((e) => e.id), [3]);
  assert.deepEqual(api.filter({ query: 'messenger' }).map((e) => e.id), [3]);   // only in the summary
  assert.deepEqual(api.filter({ query: 'approved' }).map((e) => e.id), [2]);
  assert.deepEqual(api.filter({ query: 'zzz' }), []);
});

test('views carry the diff, the actor and the notable flag', () => {
  const v = mk().api.page().rows;
  assert.deepEqual(v[0].changes, [{ field: 'BRAND_COMPANY', before: 'Old', after: 'Messenger' }]);
  assert.equal(v[0].actor, 'Eric');
  assert.equal(v[0].notable, false);
  assert.equal(v[2].notable, true);
  assert.ok(NOTABLE.has('denied'));
});

test('facets are built from the data', () => {
  assert.deepEqual(mk().api.facets(), {
    action: ['delete', 'stage', 'update'], module: ['settings', 'tasks'], actor: ['Eric', 'YS'] });
});

test('selection: individual, whole page, clear', () => {
  const { api } = mk();
  api.toggle(3);
  assert.equal(api.selectedCount, 1);
  api.toggle(3);
  assert.equal(api.selectedCount, 0);
  api.selectPage({ module: 'tasks' }, { page: 0, size: 50 });
  assert.deepEqual(api.selected.sort(), [1, 2]);
  assert.equal(api.page().rows.find((r) => r.id === 1).selected, true);
  api.clearSelection();
  assert.equal(api.selectedCount, 0);
});

test('export covers only the current filter, in both formats', () => {
  const { api } = mk();
  const json = JSON.parse(api.exportJson({ module: 'tasks' }));
  assert.equal(json.entries.length, 2);
  assert.ok(json.at);
  const csv = api.exportCsv({ action: 'update' });
  const lines = csv.split('\n');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].startsWith('at,actor,action'));
  assert.ok(lines[1].includes('"Eric"'));
});

test('CSV escapes embedded quotes', () => {
  const { api } = mk([{ id: 1, at: 'T', action: 'update', module: 'm', label: 'say "hi"' }]);
  assert.ok(api.exportCsv().includes('"say ""hi"""'));
});

test('bulk delete removes the selection and clears it', async () => {
  const h = mk();
  h.api.toggle(1); h.api.toggle(2);
  const r = await h.api.removeSelected();
  assert.deepEqual([r.ok, r.removed], [true, 2]);
  assert.deepEqual(h.removed[0].sort(), [1, 2]);
  assert.equal(h.api.selectedCount, 0);
  assert.deepEqual((await h.api.removeSelected()), { ok: false, reason: 'empty' });
});

test('clear-all reports the count first and needs confirmation', async () => {
  const h = mk();
  assert.deepEqual(await h.api.clearAll(), { ok: false, reason: 'needConfirm', total: 3 });
  assert.equal(h.list.length, 3);
  assert.deepEqual(await h.api.clearAll({ confirmed: true }), { ok: true, removed: 3 });
  assert.equal(h.list.length, 0);
});

test('a non-admin cannot delete anything', async () => {
  const h = mk(ENTRIES, { canDelete: () => false });
  h.api.toggle(1);
  assert.deepEqual(await h.api.removeSelected(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.clearAll({ confirmed: true }), { ok: false, reason: 'forbidden' });
  assert.equal(h.list.length, 3);
});
