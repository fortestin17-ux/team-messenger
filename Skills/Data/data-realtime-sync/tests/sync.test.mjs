import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSync, MODES, DEFAULT_POLL_MS, DEBOUNCE_MS } from '../scripts/index.js';

const timers = () => {
  const q = []; let id = 0;
  return {
    setTimer: (fn, ms) => { q.push({ id: ++id, fn, ms }); return id; },
    clearTimer: (h) => { const i = q.findIndex((x) => x.id === h); if (i >= 0) q.splice(i, 1); },
    async run() { const next = q.shift(); if (next) { await next.fn(); } return !!next; },
    async runAll(max = 20) { let n = 0; while (q.length && n < max) { await this.run(); n += 1; } },
    get pending() { return q.map((x) => x.ms); },
    get size() { return q.length; },
  };
};
/** Let pending promise chains settle. */
const tick = () => new Promise((r) => setImmediate(r));

const mk = ({ config: cfg, pull, subscribe, ...rest } = {}) => {
  const T = timers(); const pulls = []; const applied = [];
  const store = new Map();
  const api = createSync({
    modules: ['tasks', 'daily'],
    pull: pull || (async (m, c) => { pulls.push([m, c]); return { created: [{ id: 'x' }], updated: [], deleted: [], cursor: `C-${m}` }; }),
    apply: (d, m) => applied.push([m, d.cursor]),
    subscribe, config: () => ({ SYNC_MODE: 'manual', ...(cfg || {}) }),
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    setTimer: T.setTimer, clearTimer: T.clearTimer, now: () => 1000, ...rest });
  return { api, T, pulls, applied, store };
};

test('an event only marks a module dirty', () => {
  const h = mk();
  assert.equal(h.api.markDirty('tasks'), 1);
  assert.equal(h.api.state.pending, 1);
  assert.equal(h.pulls.length, 0);
  assert.equal(h.api.markDirty(), 2);
  assert.deepEqual(MODES, ['realtime', 'manual']);
});

test('the cursor moves only after the delta is applied', async () => {
  const h = mk();
  await h.api.syncAll();
  assert.deepEqual(h.applied, [['tasks', 'C-tasks'], ['daily', 'C-daily']]);
  assert.equal(h.api.cursorOf('tasks'), 'C-tasks');
  assert.equal(JSON.parse(h.store.get('app:cursors')).daily, 'C-daily');
});

test('a failed pull keeps the old cursor and retries the module', async () => {
  let fail = true;
  const h = mk({ pull: async (m) => {
    if (m === 'tasks' && fail) throw new Error('offline');
    return { created: [], updated: [], deleted: [], cursor: `C-${m}` };
  } });
  const r = await h.api.syncAll();
  assert.equal(r.ok, false);
  assert.equal(h.api.cursorOf('tasks'), '');
  assert.equal(h.api.cursorOf('daily'), 'C-daily');
  assert.equal(h.api.state.pending, 1);                 // tasks put back
  assert.equal(h.api.state.status, 'reconnecting');
  fail = false;
  assert.equal((await h.api.flush()).ok, true);
  assert.equal(h.api.cursorOf('tasks'), 'C-tasks');
  assert.equal(h.api.state.failures, 0);
});

test('a burst of events becomes one pull', async () => {
  let onChange;
  const h = mk({ config: { SYNC_MODE: 'realtime' },
    subscribe: (handlers) => { onChange = handlers.onChange; return () => {}; } });
  h.api.start();
  h.T.pending.length = 0;
  for (let i = 0; i < 10; i += 1) onChange('tasks');
  assert.equal(h.T.size, 1);                            // one debounce timer, not ten
  await h.T.runAll();
  assert.equal(h.pulls.filter(([m]) => m === 'tasks').length >= 1, true);
});

test('a reconnect re-reads everything, because missed events are invisible', async () => {
  let handlers;
  const h = mk({ config: { SYNC_MODE: 'realtime' }, subscribe: (x) => { handlers = x; return () => {}; } });
  h.api.start();
  await h.T.runAll();
  h.pulls.length = 0;
  handlers.onReconnect();
  await h.T.runAll();
  assert.deepEqual([...new Set(h.pulls.map(([m]) => m))].sort(), ['daily', 'tasks']);
});

test('two drains never overlap', async () => {
  let release; const gate = new Promise((r) => { release = r; });
  let active = 0; let peak = 0;
  const h = mk({ pull: async (m) => { active += 1; peak = Math.max(peak, active); await gate; active -= 1;
    return { created: [], updated: [], deleted: [], cursor: `C-${m}` }; } });
  const first = h.api.syncAll();
  const second = await h.api.flush();                   // while the first is in flight
  assert.equal(second.skipped, true);
  release();
  await first;
  assert.equal(peak, 1);
});

test('polling backs off while failing and recovers', async () => {
  const h = mk({ pull: async () => { throw new Error('down'); } });
  h.api.start();
  await tick();                                       // let the first drain settle
  const waits = [];
  for (let i = 0; i < 4; i += 1) { waits.push(h.T.pending.at(-1)); await h.T.runAll(1); await tick(); }
  assert.ok(waits[0] < waits[1] && waits[1] < waits[2], `expected growing backoff, got ${waits}`);
  assert.ok(h.api.state.failures >= 3);
});

test('polling runs even in realtime mode, as a safety net', async () => {
  const h = mk({ config: { SYNC_MODE: 'realtime', POLL_INTERVAL_MS: 7000 },
    subscribe: () => () => {} });
  h.api.start();
  assert.equal(h.api.state.status, 'live');
  await tick();
  assert.ok(h.T.pending.includes(7000), `pending: ${h.T.pending}`);
});

test('the poll interval is clamped and defaults', async () => {
  const slow = mk({ config: { POLL_INTERVAL_MS: 10 } });
  slow.api.start(); await tick();
  assert.ok(slow.T.pending.includes(1000));
  const def = mk({ config: { POLL_INTERVAL_MS: 'nonsense' } });
  def.api.start(); await tick();
  assert.ok(def.T.pending.includes(DEFAULT_POLL_MS));
  assert.equal(DEBOUNCE_MS, 250);
});

test('stop unsubscribes and clears every timer', async () => {
  let unsubscribed = 0;
  const h = mk({ config: { SYNC_MODE: 'realtime' }, subscribe: () => () => { unsubscribed += 1; } });
  h.api.start();
  h.api.stop();
  assert.equal(unsubscribed, 1);
  assert.equal(h.T.size, 0);
  assert.equal(h.api.state.status, 'idle');
});

test('start is idempotent', () => {
  let subs = 0;
  const h = mk({ config: { SYNC_MODE: 'realtime' }, subscribe: () => { subs += 1; return () => {}; } });
  h.api.start(); h.api.start();
  assert.equal(subs, 1);
});

test('a subscribe that throws degrades to polling rather than dying', async () => {
  const h = mk({ config: { SYNC_MODE: 'realtime' }, subscribe: () => { throw new Error('no websocket'); } });
  h.api.start();
  assert.equal(h.api.state.status !== 'live', true);
  await h.T.runAll(1);
  assert.ok(h.pulls.length > 0);
});

test('a hidden tab stops polling and catches up on return', async () => {
  const h = mk();
  h.api.start();
  await tick();
  assert.ok(h.T.size > 0);
  h.api.onVisibility(true);
  assert.equal(h.T.size, 0);
  h.pulls.length = 0;
  h.api.onVisibility(false);
  await tick();
  await h.T.runAll(3);
  assert.ok(h.pulls.length > 0);
});

test('resetting a cursor makes the next pull read from the beginning', async () => {
  const h = mk();
  await h.api.syncAll();
  assert.equal(h.api.cursorOf('tasks'), 'C-tasks');
  h.api.resetCursors('tasks');
  assert.equal(h.api.cursorOf('tasks'), '');
  assert.equal(h.api.cursorOf('daily'), 'C-daily');
  h.pulls.length = 0;
  await h.api.flush();
  assert.deepEqual(h.pulls, [['tasks', '']]);
  h.api.resetCursors();
  assert.deepEqual(h.api.state.cursors, {});
});

test('corrupt stored cursors are ignored rather than fatal', async () => {
  const store = new Map([['app:cursors', '{broken']]);
  const api = createSync({ modules: ['tasks'], pull: async (m) => ({ cursor: 'C', created: [], updated: [], deleted: [] }),
    storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) } });
  assert.deepEqual(api.state.cursors, {});
  assert.equal((await api.syncAll()).ok, true);
});

test('state reports what the UI pill needs', async () => {
  const h = mk();
  await h.api.syncAll();
  const s = h.api.state;
  assert.deepEqual([s.mode, s.status, s.failures, s.pending, s.inFlight], ['manual', 'polling', 0, 0, false]);
  assert.ok(s.lastAt);
  assert.equal(s.error, null);
});
