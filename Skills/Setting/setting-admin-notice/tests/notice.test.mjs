import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAdminNotice, MAX_LENGTH, EXPIRE_CHOICES } from '../scripts/index.js';

const T0 = Date.parse('2026-10-22T09:00:00Z');
const mk = (cfg = {}, over = {}) => {
  const config = { ADMIN_NOTICE: null, ...cfg };
  const saved = []; const audits = []; let clock = T0;
  const api = createAdminNotice({ config: () => config, user: () => ({ name: 'Eric' }),
    isAdmin: () => true, now: () => clock, save: async (p) => saved.push(p),
    audit: (e) => audits.push(e), ...over });
  return { api, config, saved, audits, tick: (ms) => { clock += ms; } };
};

test('publish stores text, author, stamp and expiry', async () => {
  const h = mk();
  const r = await h.api.publish('  Maintenance tonight  ', { expireHours: 12 });
  assert.equal(r.ok, true);
  assert.equal(r.notice.text, 'Maintenance tonight');
  assert.equal(r.notice.setBy, 'Eric');
  assert.equal(r.notice.setAt, new Date(T0).toISOString());
  assert.equal(r.notice.expiresAt, new Date(T0 + 12 * 3600000).toISOString());
  assert.equal(h.saved[0].ADMIN_NOTICE.text, 'Maintenance tonight');
});

test('no expiry means until cleared', async () => {
  const h = mk();
  await h.api.publish('Permanent', { expireHours: 0 });
  assert.equal(h.config.ADMIN_NOTICE.expiresAt, null);
  h.tick(365 * 24 * 3600000);
  assert.ok(h.api.active());
});

test('an unlisted expiry falls back to no expiry', async () => {
  const h = mk();
  await h.api.publish('x', { expireHours: 999 });
  assert.equal(h.config.ADMIN_NOTICE.expiresAt, null);
  assert.deepEqual(EXPIRE_CHOICES[0], 0);
});

test('validation rejects empty, whitespace and over-long text', () => {
  const { api } = mk();
  assert.equal(api.validate('').reason, 'empty');
  assert.equal(api.validate('   ').reason, 'empty');
  const long = api.validate('x'.repeat(MAX_LENGTH + 1));
  assert.equal(long.reason, 'long');
  assert.equal(long.max, 280);
  assert.equal(api.validate('x'.repeat(MAX_LENGTH)).ok, true);
  assert.equal(api.remaining('hello'), MAX_LENGTH - 5);
});

test('expiry hides without deleting, so it can be republished', async () => {
  const h = mk();
  await h.api.publish('Tonight', { expireHours: 1 });
  assert.ok(h.api.active());
  h.tick(3600000);
  assert.equal(h.api.active(), null);
  assert.equal(h.api.isExpired(), true);
  assert.equal(h.api.stored().text, 'Tonight');       // the editor can still show it
  assert.equal(h.config.ADMIN_NOTICE !== null, true);
});

test('msLeft counts down and is zero without an expiry', async () => {
  const h = mk();
  await h.api.publish('x', { expireHours: 1 });
  assert.equal(h.api.msLeft(), 3600000);
  h.tick(600000);
  assert.equal(h.api.msLeft(), 3000000);
  await h.api.publish('y', { expireHours: 0 });
  assert.equal(h.api.msLeft(), 0);
});

test('the notification key is the stamp, so a new notice re-notifies', async () => {
  const h = mk();
  await h.api.publish('First');
  const a = h.api.toNotification((k) => k);
  assert.deepEqual([a.lv, a.key, a.desc], ['danger', `an:${new Date(T0).toISOString()}`, 'First']);
  h.tick(60000);
  await h.api.publish('Second');
  assert.notEqual(h.api.toNotification((k) => k).key, a.key);
});

test('no notice, or an expired one, yields no notification', async () => {
  assert.equal(mk().api.toNotification(), null);
  const h = mk();
  await h.api.publish('x', { expireHours: 1 });
  h.tick(3600001);
  assert.equal(h.api.toNotification(), null);
});

test('clear removes it and audits', async () => {
  const h = mk({ ADMIN_NOTICE: { text: 'x', setAt: new Date(T0).toISOString() } });
  await h.api.clear();
  assert.equal(h.config.ADMIN_NOTICE, null);
  assert.deepEqual(h.saved[0], { ADMIN_NOTICE: null });
  assert.equal(h.audits[0].after, 'cleared');
});

test('the audit keeps only the first 60 characters', async () => {
  const h = mk();
  await h.api.publish('y'.repeat(200));
  assert.equal(h.audits[0].after.length, 60);
});

test('a non-admin cannot publish or clear', async () => {
  const h = mk({ ADMIN_NOTICE: { text: 'keep', setAt: new Date(T0).toISOString() } }, { isAdmin: () => false });
  assert.deepEqual(await h.api.publish('hack'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.clear(), { ok: false, reason: 'forbidden' });
  assert.equal(h.config.ADMIN_NOTICE.text, 'keep');
  assert.equal(h.saved.length, 0);
});

test('a malformed stored value is treated as no notice', () => {
  assert.equal(mk({ ADMIN_NOTICE: 'just a string' }).api.active(), null);
  assert.equal(mk({ ADMIN_NOTICE: { setAt: 'x' } }).api.active(), null);
});
