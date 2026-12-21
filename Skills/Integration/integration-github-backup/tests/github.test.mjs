import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGithubBackup, toBase64, fromBase64, MAX_CONTENT_BYTES } from '../scripts/index.js';

globalThis.btoa ??= (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob ??= (s) => Buffer.from(s, 'base64').toString('binary');

const CFG = { GH_OWNER: 'acme', GH_REPO: 'backups', GH_BRANCH: 'main', GH_PATH: 'data/work.json', GH_TOKEN: 'ghp_x' };
const mk = ({ config: cfg, fetch: fetchFn, ...rest } = {}) => {
  const calls = []; const audits = [];
  const api = createGithubBackup({
    config: () => ({ ...CFG, ...(cfg || {}) }), canUse: () => true,
    snapshot: () => ({ records: [{ id: 1, title: '썸네일' }] }), audit: (e) => audits.push(e),
    fetch: async (url, init) => { calls.push({ url, init }); return (fetchFn ? fetchFn(url, init) : { ok: true, json: async () => ({}) }); },
    ...rest });
  return { api, calls, audits };
};
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('base64 round-trips UTF-8', () => {
  const text = '썸네일 · Thiết kế · 😀';
  assert.equal(fromBase64(toBase64(text)), text);
  assert.doesNotThrow(() => toBase64(text));
});

test('configuration reports exactly what is missing', () => {
  assert.deepEqual(mk().api.configured(), { ok: true, missing: [] });
  assert.deepEqual(mk({ config: { GH_TOKEN: '', GH_PATH: '  ' } }).api.configured().missing, ['path', 'token']);
});

test('test() reports the repo and warns about a public one', async () => {
  const priv = mk({ fetch: async () => json(200, { full_name: 'acme/backups', default_branch: 'main', private: true }) });
  assert.deepEqual(await priv.api.test(), { ok: true, repo: 'acme/backups', defaultBranch: 'main', private: true, warning: null });
  const pub = mk({ fetch: async () => json(200, { full_name: 'acme/open', default_branch: 'main', private: false }) });
  assert.equal((await pub.api.test()).warning, 'publicRepo');
});

test('HTTP failures are classified', async () => {
  const cases = [
    [401, {}, 'badToken'],
    [403, { message: 'API rate limit exceeded' }, 'rateLimited'],
    [403, { message: 'Resource not accessible' }, 'forbiddenByGithub'],
    [500, { message: 'boom' }, 'http'],
  ];
  for (const [status, body, reason] of cases) {
    const h = mk({ fetch: async () => json(status, body) });
    assert.equal((await h.api.test()).reason, reason, `${status} should be ${reason}`);
  }
  const down = mk({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.api.test()).reason, 'network');
});

test('pull decodes the document and returns the sha', async () => {
  const doc = { records: [{ id: 1, title: '썸네일' }] };
  const h = mk({ fetch: async () => json(200, { content: toBase64(JSON.stringify(doc)), sha: 'abc', size: 42 }) });
  const r = await h.api.pull();
  assert.deepEqual([r.ok, r.data, r.sha, r.size], [true, doc, 'abc', 42]);
  assert.match(h.calls[0].url, /contents\/data\/work\.json\?ref=main/);
});

test('a missing file, an unreadable one and a corrupt one are distinct', async () => {
  assert.equal((await mk({ fetch: async () => json(404, {}) }).api.pull()).reason, 'notFound');
  const big = mk({ fetch: async () => json(200, { content: '', sha: 'abc', size: 2000000 }) });
  const r = await big.api.pull();
  assert.deepEqual([r.reason, r.sha], ['tooLargeToRead', 'abc']);
  const bad = mk({ fetch: async () => json(200, { content: toBase64('{not json'), sha: 'abc' }) });
  assert.deepEqual((await bad.api.pull()).reason, 'badJson');
});

test('push fetches the sha first and sends it', async () => {
  const h = mk({ fetch: async (url, init) => (init?.method === 'PUT'
    ? json(200, { content: { sha: 'new' }, commit: { sha: 'c1' } })
    : json(200, { content: toBase64('{}'), sha: 'old' })) });
  const r = await h.api.push();
  assert.equal(r.ok, true);
  assert.deepEqual([r.sha, r.commit], ['new', 'c1']);
  const put = h.calls.find((c) => c.init?.method === 'PUT');
  const body = JSON.parse(put.init.body);
  assert.deepEqual([body.sha, body.branch], ['old', 'main']);
  assert.ok(fromBase64(body.content).includes('썸네일'));
});

test('a first push creates the file with no sha', async () => {
  const h = mk({ fetch: async (url, init) => (init?.method === 'PUT' ? json(201, {}) : json(404, {})) });
  const r = await h.api.push();
  assert.equal(r.ok, true);
  assert.equal('sha' in JSON.parse(h.calls.at(-1).init.body), false);
});

test('a known sha skips the read', async () => {
  const h = mk({ fetch: async () => json(200, {}) });
  await h.api.push({ sha: 'given' });
  assert.equal(h.calls.length, 1);
  assert.equal(JSON.parse(h.calls[0].init.body).sha, 'given');
});

test('a stale sha is a conflict, not something to retry blindly', async () => {
  const h = mk({ fetch: async (url, init) => (init?.method === 'PUT'
    ? json(409, { message: 'is at 1234 but expected abcd' })
    : json(200, { content: toBase64('{}'), sha: 'old' })) });
  const r = await h.api.push();
  assert.deepEqual([r.ok, r.reason], [false, 'conflict']);
  assert.equal((await mk({ fetch: async (u, i) => (i?.method === 'PUT' ? json(422, {}) : json(404, {})) }).api.push()).reason, 'conflict');
});

test('an unreadable or corrupt existing file can still be overwritten', async () => {
  const big = mk({ fetch: async (url, init) => (init?.method === 'PUT' ? json(200, {}) : json(200, { content: '', sha: 'abc', size: 2e6 })) });
  assert.equal((await big.api.push()).ok, true);
  assert.equal(JSON.parse(big.calls.at(-1).init.body).sha, 'abc');

  const bad = mk({ fetch: async (url, init) => (init?.method === 'PUT' ? json(200, {}) : json(200, { content: toBase64('oops'), sha: 'zzz' })) });
  assert.equal((await bad.api.push()).ok, true);
  assert.equal(JSON.parse(bad.calls.at(-1).init.body).sha, 'zzz');
});

test('a read failure that is not notFound stops the push', async () => {
  const h = mk({ fetch: async () => json(401, {}) });
  assert.equal((await h.api.push()).reason, 'badToken');
  assert.ok(!h.calls.some((c) => c.init?.method === 'PUT'));
});

test('an oversized snapshot is refused before the request', async () => {
  const h = mk({ snapshot: () => ({ blob: 'x'.repeat(MAX_CONTENT_BYTES + 10) }),
    fetch: async () => json(404, {}) });
  const r = await h.api.push();
  assert.deepEqual([r.reason, r.max], ['tooLarge', MAX_CONTENT_BYTES]);
  assert.ok(!h.calls.some((c) => c.init?.method === 'PUT'));
});

test('a large but legal snapshot pushes with a warning', async () => {
  const h = mk({ snapshot: () => ({ blob: 'x'.repeat(41 * 1024 * 1024) }),
    fetch: async (url, init) => (init?.method === 'PUT' ? json(200, {}) : json(404, {})) });
  const r = await h.api.push();
  assert.deepEqual([r.ok, r.warning], [true, 'large']);
});

test('the push is audited without the content', async () => {
  const h = mk({ fetch: async (url, init) => (init?.method === 'PUT' ? json(200, {}) : json(404, {})) });
  await h.api.push();
  assert.match(h.audits[0].after, /pushed \d+ bytes to acme\/backups:data\/work\.json/);
  assert.ok(!JSON.stringify(h.audits).includes('썸네일'));
});

test('a non-admin cannot reach the integration at all', async () => {
  const h = mk({ canUse: () => false });
  for (const r of [await h.api.test(), await h.api.pull(), await h.api.push()]) {
    assert.deepEqual(r, { ok: false, reason: 'forbidden' });
  }
  assert.equal(h.calls.length, 0);
});

test('an incomplete configuration never reaches the network', async () => {
  const h = mk({ config: { GH_TOKEN: '' }, fetch: async () => json(200, {}) });
  assert.deepEqual((await h.api.push()).missing, ['token']);
  assert.equal(h.calls.length, 0);
});

test('the history link points at the file', () => {
  assert.equal(mk().api.historyUrl(), 'https://github.com/acme/backups/commits/main/data/work.json');
  assert.equal(mk({ config: { GH_REPO: '' } }).api.historyUrl(), '');
});
