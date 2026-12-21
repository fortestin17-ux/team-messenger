import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPerfItems, itemPoint, PERF_ITEMS_DEFAULT, AUTO_RULES } from '../scripts/index.js';

const mk = (cfg = {}, over = {}) => {
  const config = { PERF_ITEMS: undefined, ...cfg }; const saved = [];
  const api = createPerfItems({ config: () => config, save: async (p) => saved.push(p), ...over });
  return { api, config, saved };
};
const task = (o = {}) => ({ id: 't', status: 'open', scores: {}, ...o });

test('auto rules award all or nothing', () => {
  const ontime = { id: 'a', max: 30, auto: 'ontime' };
  assert.equal(itemPoint(task({ submittedAt: '2026-10-22T09:00', due: '2026-10-22T17:00' }), ontime), 30);
  assert.equal(itemPoint(task({ submittedAt: '2026-10-22T18:00', due: '2026-10-22T17:00' }), ontime), 0);
  assert.equal(itemPoint(task({ due: '2026-10-22T17:00' }), ontime), 0);
  const approved = { id: 'b', max: 20, auto: 'approved' };
  assert.equal(itemPoint(task({ status: 'approved' }), approved), 20);
  assert.equal(itemPoint(task({ status: 'submitted' }), approved), 0);
});

test('a clockless deadline is on time until the day ends', () => {
  const ontime = { id: 'a', max: 30, auto: 'ontime' };
  assert.equal(itemPoint(task({ submittedAt: '2026-10-22T23:00', due: '2026-10-22' }), ontime), 30);
  assert.equal(itemPoint(task({ submittedAt: '2026-10-23T00:30', due: '2026-10-22' }), ontime), 0);
});

test('a manual score is clamped both ways', () => {
  const q = { id: 'PI-quality', max: 50, auto: '' };
  assert.equal(itemPoint(task({ scores: { 'PI-quality': 40 } }), q), 40);
  assert.equal(itemPoint(task({ scores: { 'PI-quality': 999 } }), q), 50);
  assert.equal(itemPoint(task({ scores: { 'PI-quality': -5 } }), q), 0);
  assert.equal(itemPoint(task({ scores: { 'PI-quality': 'x' } }), q), 0);
  assert.equal(itemPoint(task(), q), 0);
});

test('pending is distinct from zero', () => {
  const { api } = mk();
  const d = api.detail(task({ submittedAt: '2026-10-22T09:00', due: '2026-10-22T17:00' }));
  const quality = d.rows.find((r) => r.item.id === 'PI-quality');
  assert.deepEqual([quality.point, quality.pending], [0, true]);
  assert.equal(d.pending, true);
  assert.deepEqual([d.got, d.max, d.pct], [30, 100, 30]);
  assert.deepEqual(api.unrated(task()).map((i) => i.id), ['PI-quality']);
});

test('a fully scored, approved, on-time task reaches 100', () => {
  const { api } = mk();
  const d = api.detail(task({ status: 'approved', submittedAt: '2026-10-22T09:00',
    due: '2026-10-22T17:00', scores: { 'PI-quality': 50 } }));
  assert.deepEqual([d.got, d.pct, d.pending], [100, 100, false]);
});

test('only active items score, and the maximum follows', async () => {
  const { api } = mk();
  assert.equal(api.maxTotal(), 100);
  await api.setActive('PI-approve', false);
  assert.equal(api.maxTotal(), 80);
  const d = api.detail(task({ status: 'approved', scores: { 'PI-quality': 40 } }));
  assert.equal(d.max, 80);
  assert.equal(d.rows.length, 2);
  assert.equal((await api.setActive('nope', false)).reason, 'missing');
});

test('switching off keeps the item and its stored scores', async () => {
  const { api, config } = mk();
  await api.setActive('PI-quality', false);
  assert.equal(config.PERF_ITEMS.find((i) => i.id === 'PI-quality').active, false);
  await api.setActive('PI-quality', true);
  assert.equal(api.items().length, 3);
});

test('validation of a new item', () => {
  const { api } = mk();
  assert.equal(api.validate({ name: 'x', max: 10 }).errors[0].code, 'required');
  assert.equal(api.validate({ id: '1bad', name: 'x', max: 10 }).errors[0].code, 'format');
  assert.equal(api.validate({ id: 'PI-ontime', name: 'x', max: 10 }, { isNew: true }).errors[0].code, 'duplicate');
  assert.equal(api.validate({ id: 'ok', name: '', max: 10 }).errors[0].code, 'required');
  assert.equal(api.validate({ id: 'ok', name: 'x', max: 0 }).errors[0].code, 'positive');
  assert.equal(api.validate({ id: 'ok', name: 'x', max: 1.5 }).errors[0].code, 'integer');
  assert.equal(api.validate({ id: 'ok', name: 'x', max: 10, auto: 'magic' }).errors[0].code, 'unknown');
  assert.deepEqual(AUTO_RULES, ['', 'ontime', 'approved']);
});

test('adding an item changes the denominator immediately', async () => {
  const { api } = mk();
  const r = await api.upsert({ id: 'PI-comm', name: 'Communication', max: 20, auto: '' });
  assert.deepEqual([r.created, r.maxTotal], [true, 120]);
  assert.equal(api.detail(task()).max, 120);
  assert.deepEqual(api.unrated(task()).map((i) => i.id), ['PI-quality', 'PI-comm']);
});

test('removing an item is refused unless forced, and never leaves zero active', async () => {
  const { api, config } = mk();
  assert.deepEqual(await api.remove('PI-quality'), { ok: false, reason: 'rescoresHistory', id: 'PI-quality' });
  assert.equal(config.PERF_ITEMS, undefined);
  assert.equal((await api.remove('nope')).reason, 'missing');
  const r = await api.remove('PI-quality', { force: true });
  assert.deepEqual([r.ok, r.maxTotal], [true, 50]);

  const solo = mk({ PERF_ITEMS: [{ id: 'only', name: 'Only', max: 100, auto: '', active: true }] });
  assert.equal((await solo.api.remove('only')).reason, 'lastActive');
});

test('a zero maximum cannot produce NaN', () => {
  const { api } = mk({ PERF_ITEMS: [{ id: 'x', name: 'X', max: 10, auto: '', active: false }] });
  assert.equal(api.maxTotal(), 0);
  assert.deepEqual(api.detail(task()).pct, 0);
});

test('localise only translates text that is still the shipped text', () => {
  const shipped = PERF_ITEMS_DEFAULT[0];
  const localise = (i) => (i.name === shipped.name ? { ...i, name: '기한 내 완료' } : i);
  const { api } = mk({}, { localise });
  assert.equal(api.items()[0].name, '기한 내 완료');
  const edited = mk({ PERF_ITEMS: [{ ...shipped, name: 'Punctuality' }] }, { localise });
  assert.equal(edited.api.items()[0].name, 'Punctuality');
});

test('reorder, reset and warnings', async () => {
  const { api } = mk();
  assert.deepEqual((await api.move(0, 1)).order, ['PI-quality', 'PI-ontime', 'PI-approve']);
  assert.equal((await api.move(0, -1)).reason, 'range');
  assert.deepEqual(api.warnings(), []);
  await api.upsert({ id: 'PI-extra', name: 'Extra', max: 10, auto: 'approved' });
  assert.equal(api.warnings()[0].code, 'totalNot100');
  await api.reset();
  assert.deepEqual(api.all().map((i) => i.id), PERF_ITEMS_DEFAULT.map((i) => i.id));

  const noManual = mk({ PERF_ITEMS: [{ id: 'a', name: 'A', max: 100, auto: 'approved', active: true }] });
  assert.deepEqual(noManual.api.warnings().map((w) => w.code), ['noManualItem']);
});

test('a viewer without permission cannot write', async () => {
  const { api, saved } = mk({}, { canEdit: () => false });
  await assert.rejects(() => api.upsert({ id: 'x', name: 'X', max: 5 }), /forbidden/);
  assert.equal(saved.length, 0);
});
