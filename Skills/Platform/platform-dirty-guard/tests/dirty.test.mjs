import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDirtyGuard } from '../scripts/index.js';

const card = (initial) => { const box = { v: initial }; return { box, read: () => ({ ...box.v }) }; };

test('clean at registration, dirty on a real change, clean again when undone', () => {
  const c = card({ name: 'A' });
  const d = createDirtyGuard();
  d.register('brand', { read: c.read });
  assert.equal(d.isDirty('brand'), false);
  c.box.v = { name: 'B' };
  assert.equal(d.isDirty('brand'), true);
  c.box.v = { name: 'A' };
  assert.equal(d.isDirty('brand'), false);      // a flag would still say dirty here
});

test('an explicit baseline is used, and commit moves it', () => {
  const c = card({ name: 'draft' });
  const d = createDirtyGuard();
  d.register('brand', { read: c.read, baseline: { name: 'saved' } });
  assert.equal(d.isDirty('brand'), true);
  d.commit('brand');
  assert.equal(d.isDirty('brand'), false);
  assert.deepEqual(d.baselineOf('brand'), { name: 'draft' });
});

test('counts, ids and labels aggregate across cards', () => {
  const a = card({ x: 1 }); const b = card({ y: 1 });
  const d = createDirtyGuard();
  d.register('a', { read: a.read, label: 'Brand' });
  d.register('b', { read: b.read, label: 'Sync' });
  assert.equal(d.count, 0);
  a.box.v = { x: 2 }; b.box.v = { y: 2 };
  assert.deepEqual(d.state, { count: 2, ids: ['a', 'b'], labels: ['Brand', 'Sync'] });
});

test('the banner is singular for one and plural for several', () => {
  const a = card({ x: 1 }); const b = card({ y: 1 });
  const d = createDirtyGuard();
  d.register('a', { read: a.read }); d.register('b', { read: b.read });
  assert.equal(d.message(), '');
  a.box.v = { x: 2 };
  assert.equal(d.message(), 'You have unsaved changes.');
  b.box.v = { y: 2 };
  assert.equal(d.message(), '2 sections have unsaved changes.');
  assert.equal(d.message({ one: '하나', many: '{{n}}개' }), '2개');
});

test('saveAll commits each card independently and reports failures', async () => {
  const a = card({ x: 1 }); const b = card({ y: 1 }); const c = card({ z: 1 });
  const d = createDirtyGuard();
  d.register('ok', { read: a.read, save: async () => {} });
  d.register('bad', { read: b.read, save: async () => { throw new Error('network'); } });
  d.register('nosave', { read: c.read });
  a.box.v = { x: 2 }; b.box.v = { y: 2 }; c.box.v = { z: 2 };

  const r = await d.saveAll();
  assert.deepEqual(r.map((x) => [x.id, x.status]), [['ok', 'saved'], ['bad', 'failed'], ['nosave', 'skipped']]);
  assert.equal(d.isDirty('ok'), false);
  assert.equal(d.isDirty('bad'), true);        // the failure kept its draft
  assert.equal(r[1].error.message, 'network');
});

test('a save returning the saved value commits that value', async () => {
  const c = card({ n: 1 });
  const d = createDirtyGuard();
  d.register('a', { read: c.read, save: async () => ({ n: 9 }) });
  c.box.v = { n: 2 };
  await d.saveAll();
  assert.deepEqual(d.baselineOf('a'), { n: 9 });
  assert.equal(d.isDirty('a'), true);          // the server stored something else — still dirty, visibly
});

test('canLeave asks, and fails closed with no dialog', async () => {
  const c = card({ x: 1 });
  const d = createDirtyGuard();
  d.register('a', { read: c.read });
  assert.equal(await d.canLeave(), true);      // clean: no question asked
  c.box.v = { x: 2 };
  assert.equal(await d.canLeave(), false);
  assert.equal(await d.canLeave(async () => true), true);
  assert.equal(await d.canLeave(async () => false), false);
});

test('beforeunload only fires while dirty, and sets returnValue', () => {
  const c = card({ x: 1 });
  const handlers = [];
  const w = { addEventListener: (_t, f) => handlers.push(f), removeEventListener: (_t, f) => handlers.splice(handlers.indexOf(f), 1) };
  const d = createDirtyGuard();
  d.register('a', { read: c.read });
  const off = d.bindUnload(w);

  let e = { prevented: false, preventDefault() { this.prevented = true; } };
  assert.equal(handlers[0](e), undefined);
  assert.equal(e.prevented, false);

  c.box.v = { x: 2 };
  e = { prevented: false, preventDefault() { this.prevented = true; } };
  assert.equal(handlers[0](e), '');
  assert.equal(e.prevented, true);
  assert.equal(e.returnValue, '');

  off();
  assert.equal(handlers.length, 0);
});

test('a read() that throws is treated as clean, not as permanently dirty', () => {
  const d = createDirtyGuard();
  d.register('gone', { read: () => { throw new Error('detached'); } });
  assert.equal(d.isDirty('gone'), false);
  assert.equal(d.count, 0);
});

test('unregister removes the card from the aggregate', () => {
  const c = card({ x: 1 });
  const d = createDirtyGuard();
  const off = d.register('a', { read: c.read });
  c.box.v = { x: 2 };
  assert.equal(d.count, 1);
  off();
  assert.equal(d.count, 0);
  assert.equal(d.isDirty('a'), false);
});

test('a custom equals is honoured', () => {
  const box = { v: { rev: 1, body: 'a' } };
  const d = createDirtyGuard({ equals: (x, y) => x.rev === y.rev });
  d.register('a', { read: () => ({ ...box.v }) });
  box.v = { rev: 1, body: 'completely different' };
  assert.equal(d.isDirty('a'), false);
  box.v = { rev: 2, body: 'a' };
  assert.equal(d.isDirty('a'), true);
});
