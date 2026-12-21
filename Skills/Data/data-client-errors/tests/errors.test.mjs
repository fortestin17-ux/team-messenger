import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createErrorReporter, scrub, fingerprint, normalise, MAX_PER_LOAD, IGNORED } from '../scripts/index.js';

const mk = (over = {}) => {
  const written = []; let t = 1000;
  const api = createErrorReporter({
    write: over.write || (async (rows) => { written.push(...rows); }),
    scope: over.scope || (() => ({ workspaceId: 'w1', appKey: 'work' })),
    user: () => ({ uid: 'u1' }),
    context: () => ({ route: 'tasks', version: '3.4-22', language: 'ko', url: 'https://app/x', userAgent: 'UA' }),
    now: () => (t += 1000), ...over });
  return { api, written, jump: (ms) => { t += ms; } };
};

test('credentials and emails are scrubbed before anything leaves', () => {
  assert.equal(scrub('GET /api?token=abc123def failed'), 'GET /api?token=«redacted» failed');
  assert.equal(scrub('Authorization: Bearer zzzzzzzz'), 'Authorization=«redacted»');
  assert.equal(scrub('mail eric@co.com failed'), 'mail «email» failed');
  assert.equal(scrub('mail eric@co.com', { keepEmails: true }), 'mail eric@co.com');
  assert.equal(scrub(null), '');
});

test('the fingerprint folds numbers and keeps the first frame', () => {
  const a = fingerprint('Row 42 missing', 'Error\n  at f (app.js:7003:18)\n  at g');
  const b = fingerprint('Row 99 missing', 'Error\n  at f (app.js:7003:9)\n  at g');
  assert.equal(a, b);
  assert.notEqual(a, fingerprint('Row 42 missing', 'Error\n  at f (other.js:12:1)'));
  assert.equal(fingerprint('x', ''), 'x|');
});

test('any thrown shape is normalised', () => {
  assert.equal(normalise(new TypeError('boom')).name, 'TypeError');
  assert.equal(normalise('a string').message, 'a string');
  assert.equal(normalise({ reason: 'rejected' }).message, 'rejected');
  assert.equal(normalise(undefined).message, 'undefined');
});

test('noise is filtered rather than stored', async () => {
  const h = mk();
  for (const m of ['ResizeObserver loop completed', 'Script error.', 'AbortError: aborted',
    'Extension context invalidated', 'Load failed']) {
    assert.equal((await h.api.report(m)).reason, 'ignored', m);
  }
  assert.equal(h.written.length, 0);
  assert.ok(IGNORED.length >= 5);
});

test('nothing is reported before the workspace is known', async () => {
  const h = mk({ scope: () => null });
  assert.deepEqual(await h.api.report(new Error('early')), { ok: false, reason: 'noScope' });
  assert.equal(h.written.length, 0);
});

test('a report carries scope, actor and the context that makes it actionable', async () => {
  const h = mk();
  const r = await h.api.report(new TypeError("Cannot read properties of undefined (reading 'code')"));
  assert.equal(r.ok, true);
  const row = h.written[0];
  assert.deepEqual([row.workspaceId, row.appKey, row.actor, row.name], ['w1', 'work', 'u1', 'TypeError']);
  assert.deepEqual([row.route, row.version, row.language], ['tasks', '3.4-22', 'ko']);
  assert.ok(row.fingerprint && row.at);
});

test('the same fault inside the window is one row with a count', async () => {
  const h = mk();
  const err = () => Object.assign(new Error('Row 1 missing'), { stack: 'Error\n  at f (app.js:10:1)' });
  assert.equal((await h.api.report(err())).ok, true);
  const dup = await h.api.report(err());
  assert.deepEqual([dup.reason, dup.count], ['duplicate', 2]);
  assert.equal(h.written.length, 1);
  h.jump(120000);
  assert.equal((await h.api.report(err())).ok, true);     // the window has passed
  assert.equal(h.written.length, 2);
});

test('different faults are not deduplicated together', async () => {
  const h = mk();
  await h.api.report(Object.assign(new Error('A'), { stack: 'Error\n  at f (a.js:1:1)' }));
  await h.api.report(Object.assign(new Error('B'), { stack: 'Error\n  at g (b.js:1:1)' }));
  assert.equal(h.written.length, 2);
  assert.equal(h.api.stats.distinct, 2);
});

test('a render loop cannot flood the table', async () => {
  const h = mk({ max: 3, dedupeMs: 0 });
  for (let i = 0; i < 10; i += 1) await h.api.report(new Error(`fault ${i}`));
  assert.equal(h.written.length, 3);
  assert.deepEqual([h.api.stats.sent, h.api.stats.capped], [3, true]);
  assert.equal((await h.api.report(new Error('another'))).reason, 'capped');
  assert.equal(MAX_PER_LOAD, 20);
});

test('a failed write is swallowed, never re-reported', async () => {
  let attempts = 0;
  const h = mk({ write: async () => { attempts += 1; throw new Error('insert failed'); } });
  const r = await h.api.report(new Error('original'));
  assert.deepEqual([r.ok, r.reason], [false, 'writeFailed']);
  assert.equal(attempts, 1);
  assert.equal(h.api.stats.sent, 0);
});

test('a report raised while reporting is refused, breaking the loop', async () => {
  let inner = null;
  const h = mk({ write: async () => { inner = await h.api.report(new Error('from inside')); } });
  await h.api.report(new Error('outer'));
  assert.deepEqual(inner, { ok: false, reason: 'reentrant' });
});

test('global handlers cover both errors and rejections, and uninstall', async () => {
  const handlers = {};
  const target = {
    addEventListener: (t, fn) => { handlers[t] = fn; },
    removeEventListener: (t) => { delete handlers[t]; },
  };
  const h = mk();
  const off = h.api.install(target);
  await handlers.error({ error: new Error('window error'), lineno: 10, colno: 2 });
  await handlers.unhandledrejection({ reason: 'rejected thing' });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(h.written.map((x) => x.source), ['window.onerror', 'unhandledrejection']);
  assert.equal(h.written[0].line, 10);
  off();
  assert.deepEqual(Object.keys(handlers), []);
  assert.deepEqual(h.api.install(null)(), undefined);
});

test('stacks and messages are bounded', async () => {
  const h = mk();
  await h.api.report(Object.assign(new Error('m'.repeat(2000)), { stack: 's'.repeat(20000) }));
  assert.ok(h.written[0].message.length <= 500);
  assert.ok(h.written[0].stack.length <= 4000);
});

test('a secret in a stack never reaches the row', async () => {
  const h = mk();
  await h.api.report(Object.assign(new Error('fail'), { stack: 'at fetch https://api?api_key=SECRET123456' }));
  assert.ok(!JSON.stringify(h.written).includes('SECRET123456'));
});

test('reset restores the budget', async () => {
  const h = mk({ max: 1, dedupeMs: 0 });
  await h.api.report(new Error('a'));
  assert.equal((await h.api.report(new Error('b'))).reason, 'capped');
  h.api.reset();
  assert.equal((await h.api.report(new Error('c'))).ok, true);
  assert.equal(h.api.stats.sent, 1);
});
