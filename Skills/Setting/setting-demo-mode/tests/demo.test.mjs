import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDemoMode, formatLeft, EXPIRE_CHOICES, DEFAULT_EXPIRE_HOURS } from '../scripts/index.js';

const T0 = Date.parse('2026-10-22T09:00:00Z');
const mk = (cfg = {}, over = {}) => {
  const config = { DEMO_MODE: false, DEMO_EXPIRE_HOURS: 12, DEMO_STARTED_AT: '', ...cfg };
  const saved = []; const audits = []; const purged = []; let dropped = 0; let clock = T0;
  const api = createDemoMode({
    config: () => config, isAdmin: () => true, now: () => clock,
    save: async (p) => saved.push(p), purge: async () => { purged.push(1); return 3; },
    dropLocal: () => { dropped += 1; }, count: () => 37, audit: (e) => audits.push(e), ...over,
  });
  return { api, config, saved, audits, purged, get dropped() { return dropped; }, tick: (ms) => { clock += ms; } };
};

test('demo rows reach administrators in demo mode, and nobody else', () => {
  const rows = [{ id: 1, demo: true }, { id: 2 }];
  assert.deepEqual(mk({ DEMO_MODE: true }).api.filter(rows).map((r) => r.id), [1, 2]);
  assert.deepEqual(mk({ DEMO_MODE: false }).api.filter(rows).map((r) => r.id), [2]);
  const staff = mk({ DEMO_MODE: true }, { isAdmin: () => false });
  assert.deepEqual(staff.api.filter(rows).map((r) => r.id), [2]);
  assert.equal(staff.api.visible(), false);
});

test('expiry is derived from the stored stamp, not from a timer', () => {
  const { api, tick } = mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 12, DEMO_STARTED_AT: new Date(T0).toISOString() });
  assert.equal(api.expiresAt(), T0 + 12 * 3600000);
  assert.equal(api.expired(), false);
  tick(13 * 3600000);                       // a week-long closed tab is the same thing
  assert.equal(api.expired(), true);
});

test('expiry off, demo off, or an unreadable stamp means no expiry', () => {
  const iso = new Date(T0).toISOString();
  assert.equal(mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 0, DEMO_STARTED_AT: iso }).api.expiresAt(), 0);
  assert.equal(mk({ DEMO_MODE: false, DEMO_STARTED_AT: iso }).api.expiresAt(), 0);
  assert.equal(mk({ DEMO_MODE: true, DEMO_STARTED_AT: 'nonsense' }).api.expiresAt(), 0);
  assert.equal(mk({ DEMO_MODE: true, DEMO_STARTED_AT: 'nonsense' }).api.expired(), false);
});

test('enable stamps the start and accepts only offered hours', async () => {
  const { api, config, saved, audits } = mk();
  await api.enable({ expireHours: 6 });
  assert.equal(config.DEMO_MODE, true);
  assert.equal(config.DEMO_EXPIRE_HOURS, 6);
  assert.equal(config.DEMO_STARTED_AT, new Date(T0).toISOString());
  assert.equal(saved[0].DEMO_MODE, true);
  assert.match(audits[0].after, /ON/);
  const other = mk();
  await other.api.enable({ expireHours: 999 });
  assert.equal(other.config.DEMO_EXPIRE_HOURS, 12);
  assert.deepEqual(EXPIRE_CHOICES, [0, 1, 3, 6, 12, 24, 48, 72]);
  assert.equal(DEFAULT_EXPIRE_HOURS, 12);
});

test('disable purges, clears the stamp and records the count', async () => {
  const h = mk({ DEMO_MODE: true, DEMO_STARTED_AT: new Date(T0).toISOString() });
  const r = await h.api.disable();
  assert.deepEqual([r.ok, r.deleted, r.kind], [true, 37, 'manual']);
  assert.equal(h.config.DEMO_MODE, false);
  assert.equal(h.config.DEMO_STARTED_AT, '');
  assert.equal(h.purged.length, 1);
  assert.equal(h.dropped, 1);
  assert.match(h.audits[0].after, /samples deleted: 37/);
});

test('a failed purge leaves demo ON rather than orphaning the rows', async () => {
  const h = mk({ DEMO_MODE: true, DEMO_STARTED_AT: new Date(T0).toISOString() },
    { purge: async () => { throw new Error('rls'); } });
  const r = await h.api.disable();
  assert.equal(r.reason, 'purge');
  assert.equal(h.config.DEMO_MODE, true);
  assert.equal(h.saved.length, 0);
});

test('checkExpiry is a no-op until due, then writes back once', async () => {
  const h = mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 1, DEMO_STARTED_AT: new Date(T0).toISOString() });
  assert.equal((await h.api.checkExpiry()).reason, 'not-due');
  h.tick(2 * 3600000);
  const r = await h.api.checkExpiry();
  assert.equal(r.kind, 'auto');
  assert.match(h.audits[0].label, /auto-expire/);
  assert.equal(h.config.DEMO_MODE, false);
  assert.equal((await h.api.checkExpiry()).reason, 'not-due');   // idempotent
});

test('a staff session stops showing demo rows but writes nothing', async () => {
  const h = mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 1, DEMO_STARTED_AT: new Date(T0 - 2 * 3600000).toISOString() },
    { isAdmin: () => false });
  const r = await h.api.checkExpiry();
  assert.deepEqual(r, { ok: true, local: true });
  assert.equal(h.config.DEMO_MODE, false);
  assert.equal(h.saved.length, 0);
  assert.equal(h.purged.length, 0);
  assert.equal(h.audits.length, 0);
});

test('a non-admin cannot enable or disable', async () => {
  const h = mk({ DEMO_MODE: true }, { isAdmin: () => false });
  assert.deepEqual(await h.api.enable(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await h.api.disable(), { ok: false, reason: 'forbidden' });
  assert.equal(h.saved.length, 0);
});

test('the pill counts down and warns in the last five minutes', () => {
  const h = mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 1, DEMO_STARTED_AT: new Date(T0).toISOString() });
  assert.deepEqual(h.api.pill(), { show: true, left: 3600000, text: '1:00:00', soon: false });
  h.tick(56 * 60000);
  assert.equal(h.api.pill().soon, true);
  assert.equal(h.api.pill().text, '04:00');
  assert.equal(mk().api.pill().show, false);
});

test('formatLeft switches format at the hour', () => {
  assert.equal(formatLeft(0), '00:00');
  assert.equal(formatLeft(9000), '00:09');
  assert.equal(formatLeft(3661000), '1:01:01');
  assert.equal(formatLeft(-5), '00:00');
});

test('schedule ticks, then flips exactly at expiry, and cancels cleanly', async () => {
  const h = mk({ DEMO_MODE: true, DEMO_EXPIRE_HOURS: 1, DEMO_STARTED_AT: new Date(T0).toISOString() });
  const pending = []; const ticks = [];
  const stop = h.api.schedule({
    setTimer: (fn, ms) => { pending.push({ fn, ms }); return pending.length; },
    clearTimer: () => pending.pop(), onTick: (p) => ticks.push(p.text), tickMs: 1000,
  });
  assert.equal(ticks[0], '1:00:00');
  assert.equal(pending[0].ms, 1000);
  h.tick(3600000);
  pending.pop().fn();
  await new Promise((r) => setImmediate(r));
  assert.equal(h.config.DEMO_MODE, false);
  stop();
});
