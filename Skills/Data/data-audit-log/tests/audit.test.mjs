import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuditLog, sanitiseValue, diffOnly, ACTIONS, REDACTED, MAX_VALUE_CHARS } from '../scripts/index.js';

const timers = () => {
  const q = []; let id = 0;
  return { setTimer: (fn, ms) => { q.push({ id: ++id, fn, ms }); return id; },
    clearTimer: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); },
    async run() { const n = q.shift(); if (n) await n.fn(); return !!n; },
    get size() { return q.length; } };
};
const mk = (over = {}) => {
  const T = timers(); const written = []; const drops = [];
  const api = createAuditLog({
    write: over.write || (async (rows) => { written.push(rows); }),
    scope: () => ({ workspaceId: 'w1', appKey: 'work' }),
    user: () => ({ uid: 'u1', name: 'Eric' }), now: () => '2026-10-22T09:00:00Z',
    setTimer: T.setTimer, clearTimer: T.clearTimer, onDrop: (e, n) => drops.push(n), ...over });
  return { api, T, written, drops };
};

test('secrets are redacted by key name', () => {
  const v = sanitiseValue({ GH_TOKEN: 'ghp_x', api_key: 'k', Password: 'p', Authorization: 'Bearer z', name: 'Eric' });
  assert.deepEqual(v, { GH_TOKEN: REDACTED, api_key: REDACTED, Password: REDACTED, Authorization: REDACTED, name: 'Eric' });
  assert.equal(sanitiseValue({ token: '' }).token, '');
});

test('a data URL becomes a summary, not megabytes', () => {
  const v = sanitiseValue(`data:image/png;base64,${'A'.repeat(5000)}`);
  assert.match(v, /^«image\/png \d+B»$/);
  assert.ok(v.length < 40);
});

test('long strings are truncated with their length; big arrays are summarised', () => {
  const v = sanitiseValue('x'.repeat(500));
  assert.ok(v.startsWith('x'.repeat(MAX_VALUE_CHARS)) && v.endsWith('(500)'));
  assert.equal(sanitiseValue(Array.from({ length: 50 }, (_, i) => i)), '«50 items»');
  assert.deepEqual(sanitiseValue([1, 2, 3]), [1, 2, 3]);
});

test('deep structures are bounded', () => {
  const deep = { a: { b: { c: { d: { e: 1 } } } } };
  assert.equal(JSON.stringify(sanitiseValue(deep)).includes('«…»'), true);
});

test('only the fields that moved are kept', () => {
  const d = diffOnly({ a: 1, b: 2, token: 'x' }, { a: 1, b: 3, token: 'y' });
  assert.deepEqual(d, { before: { b: 2, token: REDACTED }, after: { b: 3, token: REDACTED } });
  assert.deepEqual(diffOnly({ a: 1 }, { a: 1 }), { before: {}, after: {} });
  assert.deepEqual(diffOnly('review', 'approved'), { before: 'review', after: 'approved' });
});

test('an entry carries scope, actor id AND name, and a capped label', () => {
  const { api } = mk();
  const e = api.entry({ action: 'stage', module: 'tasks', targetId: 't1', label: 'x'.repeat(300) });
  assert.deepEqual([e.workspaceId, e.appKey, e.actor, e.actorName], ['w1', 'work', 'u1', 'Eric']);
  assert.equal(e.at, '2026-10-22T09:00:00Z');
  assert.equal(e.label.length, 120);
  assert.equal('before' in e, false);
});

test('an unknown action is stored as update rather than refused', () => {
  assert.equal(mk().api.entry({ action: 'teleport' }).action, 'update');
  assert.deepEqual(ACTIONS[0], 'create');
});

test('push never throws, even on a broken entry', () => {
  const api = createAuditLog({ scope: () => { throw new Error('no scope'); } });
  assert.doesNotThrow(() => api.push({ action: 'create' }));
  assert.equal(api.pending, 0);
});

test('entries batch by size', async () => {
  const h = mk({ batchSize: 3 });
  h.api.push({ action: 'create' }); h.api.push({ action: 'create' });
  assert.equal(h.written.length, 0);
  h.api.push({ action: 'create' });
  await new Promise((r) => setImmediate(r));
  assert.equal(h.written[0].length, 3);
  assert.equal(h.api.pending, 0);
});

test('entries batch by time when the size is not reached', async () => {
  const h = mk({ batchSize: 50, flushMs: 2000 });
  h.api.push({ action: 'create' });
  assert.equal(h.T.size, 1);
  await h.T.run();
  assert.equal(h.written[0].length, 1);
});

test('a failed flush keeps the rows, in order, and retries later', async () => {
  let fail = true;
  const h = mk({ batchSize: 50, write: async (rows) => { if (fail) throw new Error('offline'); h.written.push(rows); } });
  h.api.push({ action: 'create', targetId: 'a' });
  h.api.push({ action: 'create', targetId: 'b' });
  const r = await h.api.flush();
  assert.deepEqual([r.ok, r.kept], [false, 2]);
  assert.equal(h.api.pending, 2);
  fail = false;
  const ok = await h.api.flush();
  assert.equal(ok.sent, 2);
  assert.deepEqual(h.written[0].map((x) => x.targetId), ['a', 'b']);
});

test('the buffer is bounded and the loss is visible', () => {
  const h = mk({ batchSize: 1e9, flushMs: 1e9, maxBuffer: 5 });
  for (let i = 0; i < 9; i += 1) h.api.push({ action: 'create', targetId: `t${i}` });
  assert.equal(h.api.pending, 5);
  assert.equal(h.api.droppedCount, 4);
  assert.ok(h.drops.length > 0);
});

test('two flushes never overlap', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  const h = mk({ batchSize: 1e9, write: async () => { await gate; } });
  h.api.push({ action: 'create' });
  const first = h.api.flush();
  assert.deepEqual(await h.api.flush(), { ok: true, sent: 0 });
  release();
  await first;
});

test('an empty flush is trivially fine', async () => {
  assert.deepEqual(await mk().api.flush(), { ok: true, sent: 0 });
});

test('denied and login shorthands', async () => {
  const h = mk({ batchSize: 2 });
  h.api.denied('tasks', 't1', 'delete');
  h.api.login('eric@co');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.written[0].map((x) => [x.action, x.module, x.targetId]),
    [['denied', 'tasks', 't1'], ['login', 'auth', 'eric@co']]);
});

test('close flushes and empties, so a closing tab still ships its trail', async () => {
  const h = mk({ batchSize: 1e9 });
  h.api.push({ action: 'create' });
  const r = await h.api.close();
  assert.equal(r.sent, 1);
  assert.equal(h.api.pending, 0);
});

test('a secret never reaches the written row', async () => {
  const h = mk({ batchSize: 1 });
  h.api.push({ action: 'update', module: 'settings', targetId: 'gh',
    before: { GH_TOKEN: 'ghp_old' }, after: { GH_TOKEN: 'ghp_new' } });
  await new Promise((r) => setImmediate(r));
  assert.ok(!JSON.stringify(h.written).includes('ghp_'));
});
