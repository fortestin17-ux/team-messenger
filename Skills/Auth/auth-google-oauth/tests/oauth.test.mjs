import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleLogin, buildRedirectTo, readOAuthRedirect, PROVIDERS } from '../scripts/index.js';

const mk = (over = {}) => {
  const starts = []; const audits = [];
  const api = createGoogleLogin({
    auth: { signInWithOAuth: async (o) => starts.push(o) },
    origin: () => 'https://app.test', audit: (e) => audits.push(e), ...over });
  return { api, starts, audits };
};

test('the redirect URL is built from the live origin and validated', () => {
  assert.equal(buildRedirectTo('https://app.test', { path: '/c/messenger' }).url, 'https://app.test/c/messenger');
  assert.equal(buildRedirectTo('https://app.test/', { path: '/' }).url, 'https://app.test/');
  assert.equal(buildRedirectTo('http://localhost:5173', { path: '/' }).ok, true);
  assert.equal(buildRedirectTo('http://evil.test', { path: '/' }).reason, 'origin');
  assert.equal(buildRedirectTo('', { path: '/' }).reason, 'origin');
});

test('an open redirect is refused', () => {
  assert.equal(buildRedirectTo('https://app.test', { path: '//evil.test' }).reason, 'path');
  assert.equal(buildRedirectTo('https://app.test', { path: 'c/messenger' }).reason, 'path');
});

test('start hands the provider an exact redirect and reports that we are leaving', async () => {
  const { api, starts } = mk();
  const r = await api.start({ path: '/c/messenger' });
  assert.deepEqual([r.ok, r.leaving, r.redirectTo], [true, true, 'https://app.test/c/messenger']);
  assert.deepEqual(starts[0], { provider: 'google', redirectTo: 'https://app.test/c/messenger' });
  assert.deepEqual(await api.start({ provider: 'facebook' }), { ok: false, reason: 'provider' });
  assert.deepEqual(PROVIDERS, ['google']);
});

test('a provider failure is reported, not thrown', async () => {
  const { api } = mk({ auth: { signInWithOAuth: async () => { throw new Error('offline'); } } });
  const r = await api.start();
  assert.equal(r.reason, 'start');
  assert.equal(r.error.message, 'offline');
});

test('the fragment is classified before the auth client eats it', () => {
  const { api } = mk();
  assert.equal(api.handleRedirect('#access_token=abc&expires_in=3600').outcome, 'session');
  assert.equal(api.handleRedirect('#type=recovery&access_token=abc').outcome, 'recovery');
  assert.equal(api.handleRedirect('#error=access_denied&error_description=The+user+denied').outcome, 'cancelled');
  assert.equal(api.handleRedirect('#error=server_error&error_description=boom').outcome, 'error');
  assert.equal(api.handleRedirect('').outcome, 'none');
  assert.equal(api.handleRedirect('#').outcome, 'none');
});

test('recovery wins over a session, so the dashboard is not entered by a reset link', () => {
  const { api } = mk();
  const r = api.handleRedirect('#access_token=abc&type=recovery');
  assert.equal(r.outcome, 'recovery');
  assert.equal(r.hasSession, true);
  assert.equal(readOAuthRedirect('#type=recovery').isRecovery, true);
});

test('a real provider error is audited; a cancellation is not', () => {
  const h1 = mk(); h1.api.handleRedirect('#error=server_error&error_description=boom');
  assert.deepEqual([h1.audits[0].action, h1.audits[0].label], ['denied', 'oauth:server_error']);
  const h2 = mk(); h2.api.handleRedirect('#error=access_denied');
  assert.equal(h2.audits.length, 0);
});

test('a valid Google account with no membership is refused and audited', async () => {
  const { api, audits } = mk();
  const r = await api.afterSession({ user: { id: 'u9', email: 'stranger@gmail.com' } },
    async () => ({ outcome: 'none', reason: 'no_workspace' }));
  assert.deepEqual([r.ok, r.reason], [false, 'no_workspace']);
  assert.deepEqual([audits[0].action, audits[0].label, audits[0].targetId],
    ['denied', 'oauth:no_workspace', 'stranger@gmail.com']);
  assert.equal(api.messageKey('no_workspace'), 'login.err.noWorkspace');
});

test('a member is let through, with the routing decision attached', async () => {
  const { api, audits } = mk();
  const r = await api.afterSession({ user: { id: 'u1', email: 'eric@co' } },
    async () => ({ outcome: 'ready', slug: 'acme' }));
  assert.deepEqual([r.ok, r.decision.slug], [true, 'acme']);
  assert.deepEqual([audits[0].action, audits[0].label], ['login', 'google']);
});

test('no session at all is reported rather than assumed', async () => {
  const { api } = mk();
  assert.deepEqual(await api.afterSession(null, async () => ({ outcome: 'ready' })), { ok: false, reason: 'no_session' });
});

test('message keys cover every reason and fall back', () => {
  const { api } = mk();
  assert.equal(api.messageKey('origin'), 'login.err.oauthOrigin');
  assert.equal(api.messageKey('start'), 'login.err.network');
  assert.equal(api.messageKey('???'), 'login.err.unknown');
});
