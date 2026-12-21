import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEmailLogin, classifySignInError, isValidEmail, normalizeEmail, SignInError } from '../scripts/index.js';

const mk = (signIn, over = {}) => {
  const audits = []; let clock = 1000;
  const api = createEmailLogin({
    auth: { signInWithPassword: signIn, signOut: async () => {}, getSession: async () => null },
    audit: (e) => audits.push(e), now: () => clock, ...over });
  return { api, audits, tick: (ms) => { clock += ms; } };
};
const fail = (status, message) => async () => { throw Object.assign(new Error(message), { status }); };

test('email normalisation makes one address one account', () => {
  assert.equal(normalizeEmail('  Eric@Co.COM '), 'eric@co.com');
  assert.equal(isValidEmail('eric@co.com'), true);
  assert.equal(isValidEmail('eric@co'), false);
  assert.equal(isValidEmail('no at sign'), false);
});

test('classification covers the four cases', () => {
  assert.equal(classifySignInError({ status: 400, message: 'Invalid login credentials' }), 'bad_credentials');
  assert.equal(classifySignInError({ status: 400, message: 'Email not confirmed' }), 'bad_credentials');
  assert.equal(classifySignInError({ status: 429, message: 'rate limit exceeded' }), 'rate_limited');
  assert.equal(classifySignInError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifySignInError({ status: 500, message: 'boom' }), 'unknown');
  assert.equal(classifySignInError(new SignInError('network', 'x')), 'network');
});

test('an invalid form never reaches the server', async () => {
  let called = 0;
  const { api } = mk(async () => { called += 1; return {}; });
  const r = await api.signIn('not-an-email', 'pw');
  assert.deepEqual([r.ok, r.reason, called], [false, 'bad_credentials', 0]);
  assert.equal(r.errors[0].code, 'format');
  assert.equal((await api.signIn('a@b.com', '')).errors[0].field, 'password');
});

test('a successful sign-in normalises the email and audits a login', async () => {
  const seen = [];
  const { api, audits } = mk(async (e, p) => { seen.push([e, p]); return { user: { id: 'u1' } }; });
  const r = await api.signIn('  Eric@Co.COM ', 'secret');
  assert.equal(r.ok, true);
  assert.deepEqual(seen, [['eric@co.com', 'secret']]);
  assert.deepEqual([audits[0].action, audits[0].targetId], ['login', 'eric@co.com']);
});

test('the audit records the reason but never the password', async () => {
  const { api, audits } = mk(fail(400, 'Invalid login credentials'));
  await api.signIn('a@b.com', 'hunter2');
  assert.deepEqual([audits[0].action, audits[0].label], ['denied', 'bad_credentials']);
  assert.ok(!JSON.stringify(audits).includes('hunter2'));
});

test('a network failure is not audited and does not count as an attempt', async () => {
  const { api, audits } = mk(async () => { throw new TypeError('Failed to fetch'); });
  for (let i = 0; i < 9; i += 1) await api.signIn('a@b.com', 'pw');
  assert.equal(audits.length, 0);
  assert.equal(api.lockoutMsLeft('a@b.com'), 0);
});

test('credential failures throttle, and a wait clears it', async () => {
  const h = mk(fail(400, 'Invalid login credentials'), { maxAttempts: 3, lockoutMs: 60000 });
  for (let i = 0; i < 3; i += 1) assert.equal((await h.api.signIn('a@b.com', 'pw')).reason, 'bad_credentials');
  const locked = await h.api.signIn('a@b.com', 'pw');
  assert.deepEqual([locked.reason, locked.local, locked.retryInMs], ['rate_limited', true, 60000]);
  h.tick(60001);
  assert.equal(h.api.lockoutMsLeft('a@b.com'), 0);
});

test('the throttle is per email', async () => {
  const h = mk(fail(400, 'Invalid login'), { maxAttempts: 2 });
  await h.api.signIn('a@b.com', 'x'); await h.api.signIn('a@b.com', 'x');
  assert.ok(h.api.lockoutMsLeft('a@b.com') > 0);
  assert.equal(h.api.lockoutMsLeft('c@d.com'), 0);
});

test('a success clears the throttle', async () => {
  let failNext = true;
  const h = mk(async () => { if (failNext) throw Object.assign(new Error('Invalid login'), { status: 400 }); return { ok: 1 }; },
    { maxAttempts: 5 });
  await h.api.signIn('a@b.com', 'x');
  failNext = false;
  await h.api.signIn('a@b.com', 'right');
  assert.equal(h.api.lockoutMsLeft('a@b.com'), 0);
});

test('a server 429 is reported without being counted locally', async () => {
  const { api } = mk(fail(429, 'rate limit'));
  const r = await api.signIn('a@b.com', 'pw');
  assert.equal(r.reason, 'rate_limited');
  assert.equal(r.local, undefined);
  assert.equal(api.lockoutMsLeft('a@b.com'), 0);
});

test('one message mapping, with a fallback', () => {
  const { api } = mk(async () => ({}));
  assert.equal(api.messageKey('network'), 'login.err.network');
  assert.equal(api.messageKey('nonsense'), 'login.err.unknown');
});

test('sign-out defaults to this browser and tolerates a missing session', async () => {
  const calls = [];
  const api = createEmailLogin({ auth: { signOut: async (o) => { calls.push(o.scope); } } });
  assert.deepEqual(await api.signOut(), { ok: true });
  await api.signOut({ scope: 'global' });
  assert.deepEqual(calls, ['local', 'global']);

  const gone = createEmailLogin({ auth: { signOut: async () => { throw new Error('Auth session missing!'); } } });
  assert.deepEqual(await gone.signOut(), { ok: true });

  const broken = createEmailLogin({ auth: { signOut: async () => { throw new Error('boom'); } } });
  assert.equal((await broken.signOut()).ok, false);
});
