import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPasswordRecovery, checkPassword, readAuthRedirect, MIN_PASSWORD_LENGTH } from '../scripts/index.js';

const mk = (over = {}) => {
  const sent = []; const updated = []; const outs = []; const audits = [];
  const api = createPasswordRecovery({
    auth: {
      resetPasswordForEmail: async (e, o) => sent.push([e, o.redirectTo]),
      updateUser: async (o) => updated.push(o.password),
      signOut: async (o) => outs.push(o.scope),
    },
    origin: () => 'https://app.test', audit: (e) => audits.push(e), ...over });
  return { api, sent, updated, outs, audits };
};

test('the request answer never reveals whether the account exists', async () => {
  const known = mk();
  const unknown = mk({ auth: { resetPasswordForEmail: async () => { throw new Error('User not found'); } } });
  assert.deepEqual(await known.api.request('a@b.com'), { ok: true, sent: true });
  assert.deepEqual(await unknown.api.request('nobody@b.com'), { ok: true, sent: true });
});

test('a rate limit IS reported, because the user must wait', async () => {
  const { api } = mk({ auth: { resetPasswordForEmail: async () => { throw Object.assign(new Error('rate limit'), { status: 429 }); } } });
  assert.equal((await api.request('a@b.com')).reason, 'rate_limited');
});

test('an invalid address is refused before anything is sent', async () => {
  const { api, sent } = mk();
  assert.deepEqual(await api.request('not-an-email'), { ok: false, reason: 'invalid' });
  assert.equal(sent.length, 0);
});

test('the link is built from the live origin', async () => {
  const { api, sent } = mk();
  await api.request('  A@B.com ', { path: '/c/messenger' });
  assert.deepEqual(sent[0], ['a@b.com', 'https://app.test/c/messenger']);
  const noOrigin = mk({ origin: () => '' });
  assert.deepEqual(await noOrigin.api.request('a@b.com'), { ok: false, reason: 'origin' });
});

test('the fragment is classified before the auth client consumes it', () => {
  const { api } = mk();
  assert.equal(api.inspect('#access_token=abc&type=recovery').outcome, 'recovery');
  assert.equal(api.inspect('#access_token=abc').outcome, 'normal');
  assert.equal(api.inspect('').outcome, 'normal');
  assert.equal(api.inspect('#type=recovery').outcome, 'expired');          // no session left
  assert.equal(api.inspect('#type=recovery&error=access_denied&error_description=Email+link+is+invalid+or+has+expired').outcome, 'expired');
  assert.equal(api.inspect('#type=recovery&error=server_error&error_description=boom').outcome, 'error');
  assert.equal(readAuthRedirect('#type=recovery&error_code=otp_expired').expired, true);
});

test('password rules report everything at once and only length blocks', () => {
  const weak = checkPassword('abc');
  assert.deepEqual([weak.ok, weak.strong], [false, false]);
  assert.ok(weak.failed.includes('length'));
  const passphrase = checkPassword('correct horse battery staple');
  assert.equal(passphrase.ok, true);
  assert.ok(passphrase.failed.includes('hasNumberOrSymbol'));   // guidance, not a block
  assert.equal(checkPassword('password').ok, true);
  assert.ok(checkPassword('password').failed.includes('notCommon'));
  assert.ok(checkPassword('eric12345', { email: 'eric@co.com' }).failed.includes('notEmail'));
  assert.equal(checkPassword('Str0ng-passphrase').strong, true);
  assert.equal(MIN_PASSWORD_LENGTH, 8);
});

test('complete checks the confirm field before touching the server', async () => {
  const { api, updated } = mk();
  assert.deepEqual(await api.complete('abcdefgh', { confirm: 'abcdefgi' }), { ok: false, reason: 'mismatch' });
  assert.equal(updated.length, 0);
});

test('a too-short password is refused with its report', async () => {
  const { api, updated } = mk();
  const r = await api.complete('abc', { confirm: 'abc' });
  assert.equal(r.reason, 'weak');
  assert.ok(r.check.failed.includes('length'));
  assert.equal(updated.length, 0);
});

test('a successful change audits and signs out everywhere', async () => {
  const { api, updated, outs, audits } = mk();
  const r = await api.complete('new-passphrase-1', { confirm: 'new-passphrase-1', email: 'a@b.com' });
  assert.deepEqual([r.ok, r.signedOutEverywhere], [true, true]);
  assert.deepEqual(updated, ['new-passphrase-1']);
  assert.deepEqual(outs, ['global']);
  assert.deepEqual([audits[0].label, audits[0].targetId], ['password-changed', 'a@b.com']);
  assert.ok(!JSON.stringify(audits).includes('new-passphrase-1'));
});

test('signing out can be declined, and a failure there does not fail the change', async () => {
  const quiet = mk();
  await quiet.api.complete('new-passphrase-1', { signOutOthers: false });
  assert.deepEqual(quiet.outs, []);
  const broken = mk({ auth: { updateUser: async () => {}, signOut: async () => { throw new Error('x'); } } });
  assert.equal((await broken.api.complete('new-passphrase-1')).ok, true);
});

test('an expired recovery session and a reused password are distinct outcomes', async () => {
  const expired = mk({ auth: { updateUser: async () => { throw new Error('JWT expired'); } } });
  assert.equal((await expired.api.complete('new-passphrase-1')).reason, 'expired');
  const reused = mk({ auth: { updateUser: async () => { throw new Error('New password should be different from the old password.'); } } });
  assert.equal((await reused.api.complete('new-passphrase-1')).reason, 'reused');
  const other = mk({ auth: { updateUser: async () => { throw new Error('boom'); } } });
  assert.equal((await other.api.complete('new-passphrase-1')).reason, 'unknown');
});

test('clearHash removes the token but keeps the path and query', () => {
  const { api } = mk();
  const calls = [];
  const history = { state: null, replaceState: (s, t, u) => calls.push(u) };
  assert.equal(api.clearHash({ pathname: '/c/messenger', search: '?a=1', hash: '#access_token=abc' }, history), true);
  assert.deepEqual(calls, ['/c/messenger?a=1']);
  assert.equal(api.clearHash({ pathname: '/', search: '', hash: '' }, history), false);
});

test('message keys cover every reason', () => {
  const { api } = mk();
  for (const r of ['invalid', 'rate_limited', 'mismatch', 'weak', 'expired', 'reused', 'unknown']) {
    assert.match(api.messageKey(r), /^recover\.err\./);
  }
  assert.equal(api.messageKey('???'), 'recover.err.unknown');
});
