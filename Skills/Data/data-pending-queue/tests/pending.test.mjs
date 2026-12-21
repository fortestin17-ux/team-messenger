import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPendingQueue, classify, RETRYABLE, MAX_TRIES, ACTIONS } from '../scripts/index.js';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};
const err = (code) => Object.assign(new Error(code), { code });
const mk = (over = {}) => {
  const s = over.storage || store();
  const sent = []; const states = [];
  const api = createPendingQueue({
    storage: s, upsert: async (m, r) => { sent.push(['upsert', m, r.id]); },
    remove: async (m, id) => { sent.push(['delete', m, id]); },
    onChange: (st) => states.push(st), now: () => '2026-10-22T09:00:00Z', ...over });
  return { api, s, sent, states };
};

test('only network-shaped failures are retried', () => {
  assert.equal(classify(err('network')), 'retry');
  assert.equal(classify(err('unknown')), 'retry');
  assert.equal(classify(err('conflict')), 'drop');
  assert.equal(classify(err('forbidden')), 'drop');
  assert.equal(classify(err('invalid')), 'drop');
  assert.equal(classify(new TypeError('Failed to fetch')), 'retry');
  assert.equal(classify(new Error('something odd')), 'drop');      // fail closed
  assert.ok(RETRYABLE.has('timeout'));
  assert.deepEqual(ACTIONS, ['upsert', 'delete']);
});

test('a job needs a known action and an id', () => {
  const { api } = mk();
  assert.deepEqual(api.add('tasks', 'patch', { id: 'a' }), { ok: false, reason: 'unknownAction' });
  assert.deepEqual(api.add('tasks', 'upsert', { title: 'no id' }), { ok: false, reason: 'noId' });
  assert.equal(api.add('tasks', 'delete', 'a').ok, true);          // delete may take a bare id
});

test('a later write to the same record replaces the earlier one, keeping its position and time', () => {
  const { api } = mk({ now: (() => { let n = 0; return () => `t${n++}`; })() });
  api.add('tasks', 'upsert', { id: 'a', title: 'first' });
  api.add('tasks', 'upsert', { id: 'b', title: 'other' });
  const r = api.add('tasks', 'upsert', { id: 'a', title: 'second' });
  assert.deepEqual([r.replaced, api.length], [true, 2]);
  assert.deepEqual(api.rows.map((x) => x.payload.id), ['a', 'b']);
  assert.equal(api.rows[0].payload.title, 'second');
  assert.equal(api.rows[0].at, 't0');                              // the original queue time
});

test('a delete replaces a queued edit of the same record', () => {
  const { api } = mk();
  api.add('tasks', 'upsert', { id: 'a' });
  api.add('tasks', 'delete', { id: 'a' });
  assert.equal(api.length, 1);
  assert.equal(api.rows[0].action, 'delete');
});

test('the same id in different modules is two jobs', () => {
  const { api } = mk();
  api.add('tasks', 'upsert', { id: 'a' });
  api.add('daily', 'upsert', { id: 'a' });
  assert.equal(api.length, 2);
});

test('flush sends in order and empties the queue', async () => {
  const h = mk();
  h.api.add('tasks', 'upsert', { id: 'a' });
  h.api.add('tasks', 'delete', { id: 'b' });
  const r = await h.api.flush();
  assert.deepEqual([r.ok, r.sent, r.kept], [true, 2, 0]);
  assert.deepEqual(h.sent, [['upsert', 'tasks', 'a'], ['delete', 'tasks', 'b']]);
  assert.equal(h.api.length, 0);
});

test('a network failure is kept and counted; a conflict is dropped', async () => {
  const h = mk({ upsert: async (m, r) => { throw err(r.id === 'net' ? 'network' : 'conflict'); } });
  h.api.add('tasks', 'upsert', { id: 'net' });
  h.api.add('tasks', 'upsert', { id: 'clash' });
  const r = await h.api.flush();
  assert.deepEqual([r.sent, r.kept, r.dropped], [0, 1, 1]);
  assert.deepEqual(h.api.rows.map((x) => x.payload.id), ['net']);
  assert.deepEqual([h.api.rows[0].tries, h.api.rows[0].lastError], [1, 'network']);
  assert.equal(r.droppedJobs[0].reason, 'permanent');
});

test('a job is given up after the try limit', async () => {
  const h = mk({ upsert: async () => { throw err('network'); } });
  h.api.add('tasks', 'upsert', { id: 'a' });
  for (let i = 1; i < MAX_TRIES; i += 1) {
    await h.api.flush();
    assert.equal(h.api.length, 1, `try ${i}`);
    assert.equal(h.api.rows[0].tries, i);
  }
  const last = await h.api.flush();
  assert.deepEqual([h.api.length, last.dropped, last.droppedJobs[0].reason], [0, 1, 'tooManyTries']);
});

test('flushing while signed out or offline sends nothing', async () => {
  const out = mk({ signedIn: () => false });
  out.api.add('tasks', 'upsert', { id: 'a' });
  assert.deepEqual(await out.api.flush(), { ok: false, reason: 'signedOut', kept: 1 });
  assert.equal(out.sent.length, 0);

  const off = mk({ online: () => false });
  off.api.add('tasks', 'upsert', { id: 'a' });
  assert.equal((await off.api.flush()).reason, 'offline');
  assert.equal(off.sent.length, 0);
});

test('two flushes never overlap', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  let active = 0; let peak = 0;
  const h = mk({ upsert: async () => { active += 1; peak = Math.max(peak, active); await gate; active -= 1; } });
  h.api.add('tasks', 'upsert', { id: 'a' });
  const first = h.api.flush();
  assert.deepEqual(await h.api.flush(), { ok: true, skipped: true });
  release();
  await first;
  assert.equal(peak, 1);
});

test('an empty queue flushes trivially', async () => {
  assert.deepEqual(await mk().api.flush(), { ok: true, sent: 0, kept: 0, dropped: 0 });
});

test('a quota failure rolls the add back instead of half-writing', () => {
  const { api } = mk({ maxBytes: 120 });
  assert.equal(api.add('tasks', 'upsert', { id: 'a' }).ok, true);
  const big = api.add('tasks', 'upsert', { id: 'b', blob: 'x'.repeat(500) });
  assert.equal(big.reason, 'quota');
  assert.deepEqual(api.rows.map((r) => r.payload.id), ['a']);
});

test('a storage that throws is reported', () => {
  const bad = { getItem: () => '[]', setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.equal(mk({ storage: bad }).api.add('tasks', 'upsert', { id: 'a' }).reason, 'quota');
});

test('corrupt stored state reads as empty', () => {
  const s = store(); s.setItem('app:pending', '{not an array}');
  assert.equal(mk({ storage: s }).api.length, 0);
});

test('drop and clear are the escape hatches', () => {
  const { api } = mk();
  api.add('tasks', 'upsert', { id: 'a' });
  api.add('tasks', 'upsert', { id: 'b' });
  assert.equal(api.drop('tasks', 'a'), 1);
  assert.equal(api.drop('tasks', 'nope'), 0);
  assert.equal(api.clear(), 1);
  assert.equal(api.length, 0);
});

test('state and the header label', () => {
  const { api, states } = mk();
  assert.deepEqual(api.state, { pending: 0, oldest: null, flushing: false });
  api.add('tasks', 'upsert', { id: 'a' });
  assert.deepEqual(api.state, { pending: 1, oldest: '2026-10-22T09:00:00Z', flushing: false });
  assert.ok(states.length > 0);
  const t = (k, v) => `${k}=${v.n ?? v.t}`;
  assert.equal(api.label(t, '09:00'), 'topbar.lastSync=09:00 · topbar.pending=1');
  api.clear();
  assert.equal(api.label(t, '09:00'), 'topbar.lastSync=09:00');
});

test('reload picks up what another tab wrote', () => {
  const s = store();
  const { api } = mk({ storage: s });
  s.setItem('app:pending', JSON.stringify([{ module: 'tasks', action: 'upsert', payload: { id: 'z' }, at: 't', tries: 0 }]));
  assert.equal(api.length, 0);
  api.reload();
  assert.equal(api.length, 1);
});
