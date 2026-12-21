import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCloudflareKv, MAX_VALUE_BYTES, DEFAULT_KEY } from '../scripts/index.js';

const CFG = { CF_ACCOUNT_ID: 'acc1', CF_API_TOKEN: 'tok', CF_KV_NAMESPACE: 'ns1',
  CF_WORKER_URL: 'https://w.example.workers.dev/', CF_PAGES_PROJECT: 'dash' };
const mk = ({ config: cfg, fetch: fetchFn, ...rest } = {}) => {
  const calls = []; const audits = []; let t = 0;
  const api = createCloudflareKv({
    config: () => ({ ...CFG, ...(cfg || {}) }), canUse: () => true,
    snapshot: () => ({ records: [{ id: 1 }] }), workerAuth: () => 'app-secret',
    audit: (e) => audits.push(e), timeMs: () => (t += 20),
    fetch: async (url, init) => { calls.push({ url, init }); return (fetchFn ? fetchFn(url, init) : env(200, {})); },
    ...rest });
  return { api, calls, audits };
};
const env = (status, result, success = true) => ({ ok: status < 400, status,
  json: async () => ({ success, result, errors: success ? [] : [{ code: 10000, message: 'Invalid token' }] }),
  text: async () => JSON.stringify(result) });
const raw = (status, text) => ({ ok: status < 400, status, text: async () => text, json: async () => ({}) });

test('success:false on a 200 is still a failure', async () => {
  const h = mk({ fetch: async () => ({ ok: true, status: 200,
    json: async () => ({ success: false, errors: [{ code: 10000, message: 'Invalid API Token' }] }) }) });
  const r = await h.api.verify();
  assert.deepEqual([r.ok, r.reason, r.message], [false, 'badToken', 'Invalid API Token']);
});

test('an expired but well-formed token verifies as inactive', async () => {
  const h = mk({ fetch: async () => env(200, { status: 'expired', expires_on: '2026-01-01T00:00:00Z' }) });
  const r = await h.api.verify();
  assert.deepEqual([r.ok, r.status, r.reason, r.expiresOn], [false, 'expired', 'tokenInactive', '2026-01-01T00:00:00Z']);
  const live = mk({ fetch: async () => env(200, { status: 'active' }) });
  assert.equal((await live.api.verify()).ok, true);
});

test('configuration reports what is missing and never calls out', async () => {
  const h = mk({ config: { CF_KV_NAMESPACE: '' } });
  assert.deepEqual(h.api.configured().missing, ['namespace']);
  assert.deepEqual((await h.api.put()).missing, ['namespace']);
  assert.equal(h.calls.length, 0);
});

test('put writes the snapshot as text to the key', async () => {
  const h = mk();
  const r = await h.api.put({ key: 'snapshot-acme' });
  assert.deepEqual([r.ok, r.key], [true, 'snapshot-acme']);
  assert.match(h.calls[0].url, /\/accounts\/acc1\/storage\/kv\/namespaces\/ns1\/values\/snapshot-acme$/);
  assert.equal(h.calls[0].init.method, 'PUT');
  assert.equal(h.calls[0].init.headers['Content-Type'], 'text/plain');
  assert.deepEqual(JSON.parse(h.calls[0].init.body), { records: [{ id: 1 }] });
  assert.match(h.audits[0].after, /put \d+ bytes to ns1\/snapshot-acme/);
});

test('the default key is used when none is given', async () => {
  const h = mk();
  await h.api.put();
  assert.ok(h.calls[0].url.endsWith(`/values/${DEFAULT_KEY}`));
});

test('a TTL is clamped to the API minimum', async () => {
  const h = mk();
  await h.api.put({ ttlSeconds: 5 });
  assert.match(h.calls[0].url, /expiration_ttl=60$/);
  await h.api.put({ ttlSeconds: 3600 });
  assert.match(h.calls[1].url, /expiration_ttl=3600$/);
});

test('an oversized value is refused before the request', async () => {
  const h = mk({ snapshot: () => ({ blob: 'x'.repeat(MAX_VALUE_BYTES + 10) }) });
  const r = await h.api.put();
  assert.deepEqual([r.reason, r.max], ['tooLarge', MAX_VALUE_BYTES]);
  assert.equal(h.calls.length, 0);
});

test('get parses the raw body, with no envelope', async () => {
  const h = mk({ fetch: async () => raw(200, JSON.stringify({ records: [{ id: 7 }] })) });
  const r = await h.api.get({ key: 'k' });
  assert.deepEqual(r.data, { records: [{ id: 7 }] });
  assert.ok(r.bytes > 0);
});

test('a missing key and an unparsable value are distinct', async () => {
  assert.equal((await mk({ fetch: async () => raw(404, '') }).api.get()).reason, 'notFound');
  assert.equal((await mk({ fetch: async () => raw(200, 'not json') }).api.get()).reason, 'badJson');
  assert.equal((await mk({ fetch: async () => raw(500, '') }).api.get()).reason, 'http');
});

test('delete targets the key', async () => {
  const h = mk();
  const r = await h.api.remove({ key: 'k' });
  assert.deepEqual([r.ok, r.key], [true, 'k']);
  assert.equal(h.calls[0].init.method, 'DELETE');
});

test('failures are classified', async () => {
  for (const [status, reason] of [[401, 'badToken'], [403, 'forbiddenByCloudflare'], [429, 'rateLimited'], [500, 'http']]) {
    const h = mk({ fetch: async () => ({ ok: false, status, json: async () => ({ success: false, errors: [{ message: 'x' }] }) }) });
    assert.equal((await h.api.put()).reason, reason, `${status}`);
  }
  const down = mk({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.api.put()).reason, 'network');
});

test('the Worker ping uses the APP token, never the Cloudflare one', async () => {
  const h = mk({ fetch: async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '' }) });
  const r = await h.api.pingWorker();
  assert.equal(r.ok, true);
  assert.ok(r.ms >= 0);
  assert.equal(h.calls[0].url, 'https://w.example.workers.dev/health');
  assert.equal(h.calls[0].init.headers.Authorization, 'Bearer app-secret');
  assert.ok(!JSON.stringify(h.calls[0].init.headers).includes('tok'));
});

test('a Worker rejecting the token is a configuration mismatch, not a Cloudflare error', async () => {
  const h = mk({ fetch: async () => ({ ok: false, status: 401, json: async () => ({}), text: async () => '' }) });
  assert.equal((await h.api.pingWorker()).reason, 'workerAuth');
  const noWorker = mk({ config: { CF_WORKER_URL: '' } });
  assert.deepEqual((await noWorker.api.pingWorker()).missing, ['worker']);
});

test('a non-admin cannot reach the integration', async () => {
  const h = mk({ canUse: () => false });
  for (const r of [await h.api.verify(), await h.api.put(), await h.api.get(), await h.api.remove(), await h.api.pingWorker()]) {
    assert.deepEqual(r, { ok: false, reason: 'forbidden' });
  }
  assert.equal(h.calls.length, 0);
});

test('the Pages URL is derived from the project name', () => {
  assert.equal(mk().api.pagesUrl(), 'https://dash.pages.dev');
  assert.equal(mk({ config: { CF_PAGES_PROJECT: '' } }).api.pagesUrl(), '');
});
