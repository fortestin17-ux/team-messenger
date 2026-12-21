import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBus, createConnectors, EVENT_TYPES, DEFAULT_CHANNEL } from '../scripts/index.js';

const fakeChannel = () => {
  const peers = [];
  const make = () => {
    const ch = { onmessage: null, postMessage: (d) => peers.forEach((p) => p !== ch && p.onmessage?.({ data: d })), close: () => {} };
    peers.push(ch); return ch;
  };
  return { make, peers };
};
const mk = ({ config: cfg, fetch: fetchFn, ...rest } = {}) => {
  const calls = []; const audits = [];
  const config = { APP_KEY: 'work', APP_ID: '', WEBHOOK_URL: '', CONNECTORS: [], ...(cfg || {}) };
  const api = createConnectors({
    config: () => config, company: () => 'Company', canEdit: () => true,
    save: async (p) => Object.assign(config, p), audit: (e) => audits.push(e),
    now: () => '2026-10-22T09:00:00Z', timeoutMs: 20,
    fetch: async (url, init) => { calls.push({ url, init }); return (fetchFn ? fetchFn(url, init) : { ok: true, status: 200 }); },
    ...rest });
  return { api, config, calls, audits };
};

test('the bus carries between apps, not within one', () => {
  const { make } = fakeChannel();
  const work = createBus({ appKey: 'work', factory: make });
  const recruit = createBus({ appKey: 'recruit', factory: make });
  const seen = [];
  const off = recruit.on('task:stage', (p) => seen.push(p));

  work.emit('task:stage', { id: 1 });
  assert.deepEqual(seen, [{ id: 1 }]);            // a sibling app hears it

  const workTab2 = createBus({ appKey: 'work', factory: make });
  const ownSeen = [];
  workTab2.on('task:stage', (p) => ownSeen.push(p));
  work.emit('task:stage', { id: 2 });
  assert.deepEqual(ownSeen, []);                  // the same app ignores its own events
  assert.equal(seen.length, 2);

  off();
  work.emit('task:stage', { id: 3 });
  assert.equal(seen.length, 2);                   // unsubscribed
});

test('a throwing handler does not stop the others', () => {
  const { make } = fakeChannel();
  const a = createBus({ appKey: 'x', factory: make });
  const b = createBus({ appKey: 'y', factory: make });
  let ok = 0;
  b.on('bus', () => { throw new Error('boom'); });
  b.on('bus', () => { ok += 1; });
  a.emit('bus', {});
  assert.equal(ok, 1);
});

test('no BroadcastChannel means a silent no-op, not a crash', () => {
  const bus = createBus({ factory: () => { throw new Error('unsupported'); } });
  assert.equal(bus.available, false);
  assert.equal(bus.emit('x', {}), false);
  assert.doesNotThrow(() => bus.close());
  assert.equal(DEFAULT_CHANNEL, 'dashboard-bus');
});

test('connector validation: required, malformed, insecure, unknown event', () => {
  const { api } = mk();
  assert.deepEqual(api.validate({ url: 'https://a.test' }).errors[0].field, 'name');
  assert.equal(api.validate({ name: 'x' }).errors[0].code, 'required');
  assert.equal(api.validate({ name: 'x', url: 'nonsense' }).errors[0].code, 'malformed');
  assert.equal(api.validate({ name: 'x', url: 'http://a.test' }).errors[0].code, 'insecure');
  assert.equal(api.validate({ name: 'x', url: 'http://localhost:3000' }).ok, true);
  assert.equal(api.validate({ name: 'x', url: 'https://a.test', events: ['nope'] }).errors[0].code, 'unknown');
  assert.equal(api.validate({ name: 'x', url: 'https://a.test', events: ['task:stage'] }).ok, true);
});

test('add, toggle, update and remove, with the key never rendered', async () => {
  const h = mk();
  const r = await h.api.add({ name: 'CRM', url: 'https://crm.test/hook', key: 'secret', events: ['task:new'] });
  assert.equal(r.ok, true);
  assert.equal(r.connector.key, '•••');
  const id = h.config.CONNECTORS[0].id;
  assert.deepEqual(h.api.rows()[0].hasKey, true);
  assert.ok(!JSON.stringify(h.api.rows()).includes('secret'));

  await h.api.toggle(id);
  assert.equal(h.api.rows()[0].on, false);
  await h.api.update(id, { name: 'CRM 2' });
  assert.equal(h.api.rows()[0].name, 'CRM 2');
  assert.equal((await h.api.update('nope', {})).reason, 'missing');
  await h.api.remove(id);
  assert.deepEqual(h.api.rows(), []);
  assert.equal((await h.api.remove(id)).reason, 'missing');
  assert.deepEqual(h.audits.map((a) => a.action), ['create', 'delete']);
});

test('an invalid update is refused and changes nothing', async () => {
  const h = mk();
  await h.api.add({ name: 'A', url: 'https://a.test' });
  const id = h.config.CONNECTORS[0].id;
  assert.equal((await h.api.update(id, { url: 'http://a.test' })).reason, 'invalid');
  assert.equal(h.api.rows()[0].url, 'https://a.test');
});

test('an empty event filter means everything; a filter narrows', async () => {
  const h = mk({ config: { CONNECTORS: [
    { id: 'a', name: 'All', url: 'https://a.test', on: true, events: [] },
    { id: 'b', name: 'Tasks', url: 'https://b.test', on: true, events: ['task:stage'] },
    { id: 'c', name: 'Off', url: 'https://c.test', on: false, events: [] },
  ] } });
  assert.deepEqual(h.api.targetsFor('task:stage').map((c) => c.id), ['a', 'b']);
  assert.deepEqual(h.api.targetsFor('daily:save').map((c) => c.id), ['a']);
  assert.ok(EVENT_TYPES.includes('config:updated'));
});

test('dispatch fans out with the key and a stable envelope', async () => {
  const h = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', key: 'k1', on: true, events: [] }] } });
  const r = await h.api.dispatch('task:stage', 'tasks', 'stage', { taskId: 'T-1' });
  assert.deepEqual([r.ok, r.sent], [true, 1]);
  const body = JSON.parse(h.calls[0].init.body);
  assert.deepEqual([body.company, body.app, body.module, body.action, body.event], ['Company', 'work', 'tasks', 'stage', 'task:stage']);
  assert.equal(h.calls[0].init.headers.Authorization, 'Bearer k1');
  // a connector with a filter that excludes the event gets nothing
  const filtered = mk({ config: { CONNECTORS: [{ id: 'b', name: 'B', url: 'https://b.test', on: true, events: ['daily:save'] }] } });
  assert.deepEqual(await filtered.api.dispatch('task:new', 'tasks', 'create', {}), { ok: true, sent: 0, results: [] });
});

test('a 4xx is never retried; a 5xx is', async () => {
  const rejected = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', on: true, events: [] }] },
    fetch: async () => ({ ok: false, status: 400 }) });
  const r1 = await rejected.api.dispatch('bus', 'm', 'a', {});
  assert.deepEqual([r1.results[0].reason, r1.results[0].attempts], ['rejected', 1]);

  const flaky = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', on: true, events: [] }] },
    fetch: async () => ({ ok: false, status: 503 }) });
  const r2 = await flaky.api.dispatch('bus', 'm', 'a', {});
  assert.deepEqual([r2.results[0].reason, r2.results[0].attempts], ['http', 3]);
});

test('429 is retried and reported as a rate limit', async () => {
  const h = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', on: true, events: [] }] },
    fetch: async () => ({ ok: false, status: 429 }) });
  const r = await h.api.dispatch('bus', 'm', 'a', {});
  assert.equal(r.results[0].reason, 'rateLimited');
  assert.equal(r.results[0].attempts, 3);
});

test('a hanging target is aborted, not left to hang the tab', async () => {
  const h = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', on: true, events: [] }] },
    fetch: (url, init) => new Promise((resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }) });
  const r = await h.api.dispatch('bus', 'm', 'a', {});
  assert.equal(r.results[0].reason, 'timeout');
});

test('partial failure is reported, not thrown', async () => {
  const h = mk({ config: { CONNECTORS: [
    { id: 'a', name: 'A', url: 'https://a.test', on: true, events: [] },
    { id: 'b', name: 'B', url: 'https://b.test', on: true, events: [] },
  ] }, fetch: async (url) => ({ ok: url.includes('a.test'), status: url.includes('a.test') ? 200 : 400 }) });
  const r = await h.api.dispatch('bus', 'm', 'a', {});
  assert.deepEqual([r.ok, r.sent, r.failed.map((f) => f.name)], [false, 1, ['B']]);
});

test('the webhook is fire-and-forget with no retries', async () => {
  const h = mk({ config: { WEBHOOK_URL: 'https://hook.test/x' }, fetch: async () => ({ ok: false, status: 500 }) });
  const r = await h.api.fireWebhook('tasks', 'create', { id: 1 });
  assert.equal(r.attempts, 1);
  assert.equal((await mk().api.fireWebhook('m', 'a', {})).reason, 'notConfigured');
});

test('test() pings one connector once', async () => {
  const h = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', key: 'k', on: true, events: [] }] } });
  const r = await h.api.test('a');
  assert.equal(r.ok, true);
  assert.equal(JSON.parse(h.calls[0].init.body).action, 'ping');
  assert.equal((await h.api.test('nope')).reason, 'missing');
});

test('sanitised blanks every key for a snapshot', async () => {
  const h = mk({ config: { CONNECTORS: [{ id: 'a', name: 'A', url: 'https://a.test', key: 'secret', on: true }] } });
  const s = h.api.sanitised();
  assert.equal(s[0].key, '');
  assert.equal(h.config.CONNECTORS[0].key, 'secret');     // the live list is untouched
  assert.ok(!JSON.stringify(s).includes('secret'));
});

test('a non-admin cannot change the list', async () => {
  const h = mk({ canEdit: () => false });
  assert.deepEqual(await h.api.add({ name: 'x', url: 'https://a.test' }), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.remove('a'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.test('a'), { ok: false, reason: 'forbidden' });
});
