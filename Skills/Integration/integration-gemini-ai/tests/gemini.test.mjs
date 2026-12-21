import { test } from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { createGemini, createSealer, maskKey, MODELS, SEAL_PREFIX } from '../scripts/index.js';

globalThis.btoa ??= (s) => Buffer.from(s, 'binary').toString('base64');
globalThis.atob ??= (s) => Buffer.from(s, 'base64').toString('binary');

const sealer = createSealer({ appKey: 'work', salt: 'v1', crypto: webcrypto });
const mk = ({ config: cfg, fetch: fetchFn, ...rest } = {}) => {
  const config = { GEMINI_API_KEY: '', GEMINI_MODEL: '', GEMINI_ON: true, GEMINI_HEALTH: null, ...(cfg || {}) };
  const saved = []; const audits = []; let t = 1000;
  const api = createGemini({
    config: () => config, sealer, save: async (p) => saved.push(p),
    audit: (e) => audits.push(e), canEdit: () => true, timeMs: () => (t += 25),
    fetch: fetchFn || (async () => ({ ok: true, json: async () => ({}), text: async () => '' })),
    ...rest });
  return { api, config, saved, audits };
};

test('a sealed value round-trips and is not the plaintext', async () => {
  const sealed = await sealer.seal('AIza-secret-key');
  assert.ok(sealed.startsWith(SEAL_PREFIX));
  assert.ok(!sealed.includes('secret'));
  assert.equal(await sealer.open(sealed), 'AIza-secret-key');
});

test('sealing twice gives different ciphertext (random IV)', async () => {
  const a = await sealer.seal('same');
  const b = await sealer.seal('same');
  assert.notEqual(a, b);
  assert.equal(await sealer.open(a), await sealer.open(b));
});

test('a plaintext value from before sealing is still readable', async () => {
  assert.equal(await sealer.open('AIza-plain'), 'AIza-plain');
  assert.equal(sealer.isSealed('AIza-plain'), false);
  assert.equal(await sealer.open(''), '');
});

test('a tampered or foreign value reads as absent, never throws', async () => {
  const sealed = await sealer.seal('secret');
  const tampered = `${sealed.slice(0, -4)}AAAA`;
  assert.equal(await sealer.open(tampered), '');
  assert.equal(await sealer.open(`${SEAL_PREFIX}onlyonepart`), '');
  const other = createSealer({ appKey: 'work', salt: 'different', crypto: webcrypto });
  assert.equal(await other.open(sealed), '');
});

test('the key is masked, never rendered', () => {
  assert.equal(maskKey('AIzaSyA1234567890abcd'), 'AIza••••abcd');
  assert.equal(maskKey('short'), 'sh••••');
  assert.equal(maskKey(''), '');
});

test('setKey seals, persists and audits without the value', async () => {
  const h = mk();
  const r = await h.api.setKey('  AIza-secret  ');
  assert.deepEqual([r.ok, r.set], [true, true]);
  assert.ok(h.saved[0].GEMINI_API_KEY.startsWith(SEAL_PREFIX));
  assert.equal(await h.api.key(), 'AIza-secret');
  assert.equal(await h.api.mask(), 'AIza••••cret');
  assert.equal(h.audits[0].after, 'set');
  assert.ok(!JSON.stringify(h.audits).includes('secret'));
});

test('clearing the key is recorded as cleared', async () => {
  const h = mk();
  await h.api.setKey('');
  assert.deepEqual([h.config.GEMINI_API_KEY, h.audits[0].after], ['', 'cleared']);
  assert.equal(h.api.has(), false);
});

test('a non-admin cannot change anything', async () => {
  const h = mk({ canEdit: () => false });
  assert.deepEqual(await h.api.setKey('x'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.setModel(MODELS[1]), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.setEnabled(false), { ok: false, reason: 'forbidden' });
  assert.equal(h.saved.length, 0);
});

test('an unknown stored model falls back instead of 404-ing every call', async () => {
  assert.equal(mk({ config: { GEMINI_MODEL: 'gemini-retired' } }).api.model(), MODELS[0]);
  assert.equal(mk({ config: { GEMINI_MODEL: MODELS[2] } }).api.model(), MODELS[2]);
  assert.equal((await mk().api.setModel('nope')).reason, 'unknownModel');
});

test('the health check stores ok, ms and at', async () => {
  const h = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: true, json: async () => ({ models: [] }), text: async () => '' }) });
  const r = await h.api.test();
  assert.equal(r.ok, true);
  assert.ok(r.health.ms >= 0 && r.health.at);
  assert.equal(h.config.GEMINI_HEALTH.ok, true);
});

test('a rejected key and a network failure are distinct health results', async () => {
  const bad = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: false, status: 403, text: async () => 'API key not valid' }) });
  const r1 = await bad.api.test();
  assert.deepEqual([r1.ok, r1.reason, r1.status], [false, 'badKey', 403]);
  assert.match(r1.health.message, /not valid/);

  const down = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => { throw new Error('Failed to fetch'); } });
  assert.equal((await down.api.test()).reason, 'network');
  assert.equal((await mk().api.test()).reason, 'noKey');
});

test('call returns text and respects the off switch', async () => {
  const reply = { candidates: [{ content: { parts: [{ text: 'hello' }] }, finishReason: 'STOP' }] };
  const h = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: true, json: async () => reply }) });
  const r = await h.api.call('hi');
  assert.deepEqual([r.ok, r.text, r.model], [true, 'hello', MODELS[0]]);
  const off = mk({ config: { GEMINI_API_KEY: await sealer.seal('k'), GEMINI_ON: false } });
  assert.equal((await off.api.call('hi')).reason, 'disabled');
  assert.equal((await mk().api.call('hi')).reason, 'noKey');
});

test('JSON mode parses, and strips a code fence', async () => {
  const fenced = { candidates: [{ content: { parts: [{ text: '```json\n{"a":1}\n```' }] }, finishReason: 'STOP' }] };
  const h = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: true, json: async () => fenced }) });
  const r = await h.api.call('hi', { json: true });
  assert.deepEqual(r.json, { a: 1 });
});

test('truncation is reported as truncation, not as bad JSON', async () => {
  const cut = { candidates: [{ content: { parts: [{ text: '{"a":1,' }] }, finishReason: 'MAX_TOKENS' }] };
  const h = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: true, json: async () => cut }) });
  const r = await h.api.call('hi', { json: true });
  assert.deepEqual([r.ok, r.reason], [false, 'truncated']);
});

test('safety blocks, bad JSON, empty replies and rate limits are each their own reason', async () => {
  const key = await sealer.seal('k');
  const reply = (body) => mk({ config: { GEMINI_API_KEY: key }, fetch: async () => ({ ok: true, json: async () => body }) });
  assert.equal((await reply({ candidates: [{ finishReason: 'SAFETY' }] }).api.call('x')).reason, 'blocked');
  assert.equal((await reply({ candidates: [{ content: { parts: [{ text: 'not json' }] } }] }).api.call('x', { json: true })).reason, 'badJson');
  assert.equal((await reply({ candidates: [] }).api.call('x')).reason, 'empty');

  const limited = mk({ config: { GEMINI_API_KEY: key },
    fetch: async () => ({ ok: false, status: 429, json: async () => ({ error: { message: 'Quota exceeded' } }) }) });
  const r = await limited.api.call('x');
  assert.deepEqual([r.reason, r.message], ['rateLimited', 'Quota exceeded']);
});

test("the provider's own message survives an HTTP error", async () => {
  const h = mk({ config: { GEMINI_API_KEY: await sealer.seal('k') },
    fetch: async () => ({ ok: false, status: 400, json: async () => ({ error: { message: 'Invalid argument: prompt' } }) }) });
  const r = await h.api.call('x');
  assert.deepEqual([r.reason, r.status, r.message], ['http', 400, 'Invalid argument: prompt']);
});
