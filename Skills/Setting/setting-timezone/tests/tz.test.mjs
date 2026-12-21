import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createTimeZoneSetting, resolveTimeZone, clampOffset, zoneLabel, isSupportedZone,
  utcOffsetMinutes, formatUtcOffset, TZ_CHOICES, DEFAULT_TZ, OFFSET_LIMIT,
} from '../scripts/index.js';

const mk = (cfg = {}, over = {}) => {
  const config = { TZ: '', TZ_OFFSET_MIN: 0, ...cfg }; const saved = []; const audits = [];
  const api = createTimeZoneSetting({ config: () => config, save: async (p) => saved.push(p),
    audit: (e) => audits.push(e), now: () => new Date('2026-10-22T00:00:00Z'), ...over });
  return { api, config, saved, audits };
};

test('an unset or unknown zone resolves to the default', () => {
  assert.equal(resolveTimeZone(''), DEFAULT_TZ);
  assert.equal(resolveTimeZone('Mars/Olympus'), DEFAULT_TZ);
  assert.equal(resolveTimeZone('Asia/Seoul'), 'Asia/Seoul');
  assert.equal(mk().api.timeZone(), DEFAULT_TZ);
});

test('offsets clamp, round and reject junk', () => {
  assert.equal(clampOffset(5), 5);
  assert.equal(clampOffset(99999), OFFSET_LIMIT);
  assert.equal(clampOffset(-99999), -OFFSET_LIMIT);
  assert.equal(clampOffset('x'), 0);
  assert.equal(clampOffset(4.6), 5);
});

test('labels use the short name and U+2212 for negatives', () => {
  assert.equal(zoneLabel('Asia/Ho_Chi_Minh', 0), 'ICT');
  assert.equal(zoneLabel('Asia/Ho_Chi_Minh', 5), 'ICT+5m');
  assert.equal(zoneLabel('Asia/Seoul', -30), 'KST\u221230m');
  assert.equal(zoneLabel('nonsense', 0), TZ_SHORT_FALLBACK());
  function TZ_SHORT_FALLBACK() { return 'AEST'; }
});

test('validate reports instead of silently clamping', () => {
  const { api } = mk();
  assert.equal(api.validate({ offsetMinutes: 5 }).ok, true);
  assert.equal(api.validate({ offsetMinutes: 9999 }).errors[0].code, 'range');
  assert.equal(api.validate({ offsetMinutes: 4.5 }).errors[0].code, 'fraction');
  assert.equal(api.validate({ offsetMinutes: 'x' }).errors[0].code, 'nan');
  assert.equal(api.validate({ timeZone: 'Mars/Olympus' }).errors[0].code, 'unknown');
});

test('apply persists both fields and audits before/after', async () => {
  const { api, config, saved, audits } = mk({ TZ: 'UTC', TZ_OFFSET_MIN: 0 });
  const r = await api.apply({ timeZone: 'Asia/Ho_Chi_Minh', offsetMinutes: 5 });
  assert.equal(r.ok, true);
  assert.equal(r.label, 'ICT+5m');
  assert.deepEqual(r.resolved, { timeZone: 'Asia/Ho_Chi_Minh', offsetMinutes: 5 });
  assert.equal(config.TZ, 'Asia/Ho_Chi_Minh');
  assert.deepEqual(saved[0], { TZ: 'Asia/Ho_Chi_Minh', TZ_OFFSET_MIN: 5 });
  assert.deepEqual(audits[0].before, { TZ: 'UTC', TZ_OFFSET_MIN: 0 });
});

test('apply refuses invalid input and a viewer without permission', async () => {
  const { api, config, saved } = mk({ TZ: 'UTC' });
  assert.equal((await api.apply({ offsetMinutes: 9999 })).reason, 'invalid');
  assert.equal(config.TZ, 'UTC');
  const locked = mk({ TZ: 'UTC' }, { canEdit: () => false });
  assert.deepEqual(await locked.api.apply({ timeZone: 'Asia/Seoul' }), { ok: false, reason: 'forbidden' });
  assert.equal(saved.length, 0);
});

test('only the offered zones appear, each with a current UTC hint', () => {
  const o = mk({ TZ: 'Asia/Seoul' }).api.options();
  assert.deepEqual(o.map((x) => x.id), TZ_CHOICES);
  assert.equal(o.find((x) => x.id === 'Asia/Seoul').current, true);
  assert.match(o[0].utc, /^UTC[+-]\d\d:\d\d$/);
  assert.equal(o.find((x) => x.id === 'UTC').utc, 'UTC+00:00');
});

test('an unsupported zone is filtered out of the choices', () => {
  const { api } = mk({}, { choices: ['UTC', 'Mars/Olympus'] });
  assert.deepEqual(api.options().map((x) => x.id), ['UTC']);
  assert.equal(isSupportedZone('Mars/Olympus'), false);
  assert.equal(isSupportedZone('Asia/Seoul'), true);
});

test('UTC offsets are computed live, including the DST difference', () => {
  const jan = utcOffsetMinutes('Australia/Sydney', new Date('2026-01-15T00:00:00Z'));
  const jul = utcOffsetMinutes('Australia/Sydney', new Date('2026-07-15T00:00:00Z'));
  assert.equal(jan, 660);
  assert.equal(jul, 600);
  assert.equal(utcOffsetMinutes('Asia/Ho_Chi_Minh', new Date('2026-07-15T00:00:00Z')), 420);
  assert.equal(formatUtcOffset(420), 'UTC+07:00');
  assert.equal(formatUtcOffset(-330), 'UTC-05:30');
});

test('impact names every consumer the dialog must warn about', () => {
  assert.deepEqual(mk().api.impact(),
    ['taskId', 'headerClock', 'reportDates', 'dailySlotReminders', 'dueComparison']);
});
