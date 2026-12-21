import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator, readField, hasTranslation, cacheInto, toApiCode, API_CODE } from '../scripts/index.js';

const mk = ({ config: cfg, fetch: fetchFn, ...rest } = {}) => {
  const config = { TRANSLATE_API_KEY: 'plain-key', TRANSLATE_ON: true, ...(cfg || {}) };
  const calls = []; const saved = [];
  const api = createTranslator({
    config: () => config, save: async (p) => saved.push(p), canEdit: () => true, timeMs: () => 1000,
    fetch: fetchFn || (async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push(body);
      return { ok: true, json: async () => ({ data: { translations: body.q.map((q) => ({ translatedText: `[${body.target}] ${q}` })) } }) };
    }),
    ...rest });
  return { api, config, calls, saved };
};
const task = () => ({ id: 't1', lang: 'en', title: 'Thumbnails', content: 'Make 20' });

test('viewing in the language it was written in costs nothing', () => {
  const t = task();
  assert.equal(readField(t, 'title', 'en'), 'Thumbnails');
  assert.equal(hasTranslation(t, 'title', 'en'), true);
});

test('read order: cache, then any cached, then the original', () => {
  const t = cacheInto(task(), 'ko', { title: '썸네일' });
  assert.equal(readField(t, 'title', 'ko'), '썸네일');
  assert.equal(readField(t, 'title', 'vi', { fallbackOrder: ['ko'] }), '썸네일');
  assert.equal(readField(t, 'title', 'vi'), 'Thumbnails');
  assert.equal(readField(t, 'content', 'ko'), 'Make 20');     // field not cached
  assert.equal(readField(null, 'title', 'ko'), '');
});

test('cacheInto merges without mutating', () => {
  const t = task();
  const a = cacheInto(t, 'ko', { title: 'A' });
  const b = cacheInto(a, 'ko', { content: 'B' });
  assert.deepEqual(b.i18n.ko, { title: 'A', content: 'B' });
  assert.equal(t.i18n, undefined);
  assert.equal(a.i18n.ko.content, undefined);
});

test('language codes are mapped for the API', () => {
  assert.equal(toApiCode('yue'), 'zh-TW');
  assert.equal(toApiCode('zh'), 'zh-CN');
  assert.equal(toApiCode('tl'), 'fil');
  assert.equal(toApiCode('ko'), 'ko');
  assert.ok(API_CODE.yue);
});

test('translate batches and keeps the order', async () => {
  const h = mk({ batchSize: 2 });
  const r = await h.api.translate(['a', 'b', 'c'], 'ko');
  assert.deepEqual(r.texts, ['[ko] a', '[ko] b', '[ko] c']);
  assert.equal(h.calls.length, 2);
  assert.deepEqual(h.calls[0].q, ['a', 'b']);
  assert.equal(h.calls[0].target, 'ko');
});

test('empty strings are never billed and pass through', async () => {
  const h = mk();
  const r = await h.api.translate(['', '  ', 'real'], 'ko');
  assert.deepEqual(r.texts, ['', '  ', '[ko] real']);
  assert.deepEqual(h.calls[0].q, ['real']);
  assert.deepEqual((await h.api.translate([''], 'ko')).texts, ['']);
  assert.equal(h.calls.length, 1);
});

test('the source language is sent when known', async () => {
  const h = mk();
  await h.api.translate(['a'], 'ko', { source: 'yue' });
  assert.deepEqual([h.calls[0].source, h.calls[0].target], ['zh-TW', 'ko']);
});

test('a short reply is refused rather than shifting every later string', async () => {
  const h = mk({ fetch: async () => ({ ok: true, json: async () => ({ data: { translations: [{ translatedText: 'only one' }] } }) }) });
  const r = await h.api.translate(['a', 'b'], 'ko');
  assert.deepEqual([r.ok, r.reason, r.expected, r.got], [false, 'shortReply', 2, 1]);
});

test('failures are classified and recorded in health', async () => {
  const bad = mk({ fetch: async () => ({ ok: false, status: 403, json: async () => ({ error: { message: 'API key not valid' } }) }) });
  const r = await bad.api.translate(['a'], 'ko');
  assert.deepEqual([r.reason, r.health.ok], ['badKey', false]);
  const limited = mk({ fetch: async () => ({ ok: false, status: 429, json: async () => ({}) }) });
  assert.equal((await limited.api.translate(['a'], 'ko')).reason, 'rateLimited');
  const down = mk({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.api.translate(['a'], 'ko')).reason, 'network');
  const off = mk({ config: { TRANSLATE_ON: false } });
  assert.equal((await off.api.translate(['a'], 'ko')).reason, 'disabled');
  const noKey = mk({ config: { TRANSLATE_API_KEY: '' } });
  assert.equal((await noKey.api.translate(['a'], 'ko')).reason, 'noKey');
});

test('the same text in the same language is one request', async () => {
  const h = mk();
  const [a, b] = await Promise.all([h.api.one('hello', 'ko'), h.api.one('hello', 'ko')]);
  assert.equal(a.text, '[ko] hello');
  assert.equal(b.text, '[ko] hello');
  assert.equal(h.calls.length, 1);
  await h.api.one('hello', 'vi');
  assert.equal(h.calls.length, 2);                   // a different language is a new request
});

test('lazy translates only the missing fields and caches them', async () => {
  const h = mk();
  const t = cacheInto(task(), 'ko', { title: 'already' });
  const persisted = [];
  const r = await h.api.lazy(t, ['title', 'content'], 'ko', { persist: async (x) => persisted.push(x) });
  assert.equal(r.ok, true);
  assert.deepEqual(h.calls[0].q, ['Make 20']);       // title was already cached
  assert.equal(r.record.i18n.ko.title, 'already');
  assert.equal(r.record.i18n.ko.content, '[ko] Make 20');
  assert.equal(persisted.length, 1);
});

test('lazy is a no-op when everything is cached', async () => {
  const h = mk();
  const t = cacheInto(task(), 'ko', { title: 'a', content: 'b' });
  assert.deepEqual(await h.api.lazy(t, ['title', 'content'], 'ko'), { ok: true, skipped: true });
  assert.equal(h.calls.length, 0);
});

test('a failed translation caches nothing, so it can be retried', async () => {
  let fail = true;
  const h = mk({ fetch: async (url, init) => (fail
    ? { ok: false, status: 500, json: async () => ({}) }
    : { ok: true, json: async () => ({ data: { translations: JSON.parse(init.body).q.map((q) => ({ translatedText: `ok ${q}` })) } }) }) });
  const persisted = [];
  const first = await h.api.lazy(task(), ['title'], 'ko', { persist: async (x) => persisted.push(x) });
  assert.equal(first.ok, false);
  assert.equal(persisted.length, 0);
  fail = false;
  const second = await h.api.lazy(task(), ['title'], 'ko', { persist: async (x) => persisted.push(x) });
  assert.equal(second.record.i18n.ko.title, 'ok Thumbnails');
});

test('a failing persist is reported without losing the translation', async () => {
  const h = mk();
  const r = await h.api.lazy(task(), ['title'], 'ko', { persist: async () => { throw new Error('offline'); } });
  assert.equal(r.reason, 'persist');
});

test('concurrency is bounded', async () => {
  let inFlight = 0; let peak = 0;
  const h = mk({ concurrency: 1, fetch: async (url, init) => {
    inFlight += 1; peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    return { ok: true, json: async () => ({ data: { translations: JSON.parse(init.body).q.map((q) => ({ translatedText: q })) } }) };
  } });
  await Promise.all([1, 2, 3].map((n) => h.api.lazy({ id: n, lang: 'en', title: `t${n}` }, ['title'], 'ko')));
  assert.equal(peak, 1);
  assert.equal(h.api.pending(), 0);
});

test('sweep fills gaps up to a limit and reports what is left', async () => {
  const h = mk();
  const rows = [1, 2, 3, 4].map((n) => ({ id: n, lang: 'en', title: `t${n}` }));
  rows[0] = cacheInto(rows[0], 'ko', { title: 'done' });
  const r = await h.api.sweep(rows, ['title'], 'ko', { limit: 2 });
  assert.deepEqual([r.translated, r.remaining], [2, 1]);
});

test('activeLanguages drops the source and duplicates', () => {
  assert.deepEqual(mk().api.activeLanguages(['en', 'ko', 'ko', 'vi', ''], 'en'), ['ko', 'vi']);
});

test('the key is sealed on write and never audited in full', async () => {
  const audits = [];
  const h = mk({ sealer: { seal: async (v) => `sealed:${v}`, open: async (v) => String(v).replace(/^sealed:/, '') },
    audit: (e) => audits.push(e) });
  await h.api.setKey('  secret  ');
  assert.equal(h.saved[0].TRANSLATE_API_KEY, 'sealed:secret');
  assert.equal(await h.api.key(), 'secret');
  assert.equal(audits[0].after, 'set');
  assert.ok(!JSON.stringify(audits).includes('secret'));
  const locked = mk({ canEdit: () => false });
  assert.deepEqual(await locked.api.setKey('x'), { ok: false, reason: 'forbidden' });
});
