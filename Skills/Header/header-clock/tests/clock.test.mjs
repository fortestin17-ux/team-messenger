import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  zonedNow, clampOffset, zoneLabel, ymd, hm, hms, isAnyTime, dueAt,
  formatDateTime, formatLongDate, daysBetween, addDays, createClock, TZ_SHORT,
} from '../scripts/index.js';

const AT = new Date('2026-10-22T11:39:07Z'); // 18:39:07 ICT, 20:39 KST

test('zonedNow reads local getters as the zone wall clock', () => {
  assert.equal(hm(zonedNow('Asia/Ho_Chi_Minh', 0, AT)), '18:39');
  assert.equal(hm(zonedNow('Asia/Seoul', 0, AT)), '20:39');
  assert.equal(hm(zonedNow('UTC', 0, AT)), '11:39');
});

test('offset shifts the zone, and is clamped', () => {
  assert.equal(hm(zonedNow('Asia/Ho_Chi_Minh', 5, AT)), '18:44');
  assert.equal(hm(zonedNow('Asia/Ho_Chi_Minh', -30, AT)), '18:09');
  assert.equal(clampOffset(99999), 720);
  assert.equal(clampOffset(-99999), -720);
  assert.equal(clampOffset('abc'), 0);
  assert.equal(clampOffset(4.6), 5);
});

test('an unknown zone falls back to UTC instead of throwing', () => {
  assert.equal(hm(zonedNow('Mars/Olympus', 0, AT)), '11:39');
});

test('zone label uses the short name, and U+2212 for a negative offset', () => {
  assert.equal(zoneLabel('Asia/Ho_Chi_Minh', 0), 'ICT');
  assert.equal(zoneLabel('Asia/Ho_Chi_Minh', 5), 'ICT+5m');
  assert.equal(zoneLabel('Asia/Seoul', -30), 'KST−30m');
  assert.equal(zoneLabel('Europe/Rome', 0), 'Europe/Rome');
  assert.deepEqual(Object.keys(TZ_SHORT).length, 4);
});

test('a clockless due means end of day, not midnight', () => {
  assert.equal(isAnyTime('2026-10-22'), true);
  assert.equal(isAnyTime('2026-10-22T17:00'), false);
  assert.equal(dueAt('2026-10-22'), '2026-10-22T23:59:59');
  assert.equal(dueAt('2026-10-22T17:00'), '2026-10-22T17:00');
  // submitted at 17:00 on the due day is ON TIME for a clockless due
  assert.ok(new Date('2026-10-22T17:00') <= new Date(dueAt('2026-10-22')));
});

test('formatters', () => {
  assert.equal(formatDateTime(''), '-');
  assert.equal(formatDateTime('2026-10-22', { anyTimeLabel: 'Any time' }), '2026-10-22 · Any time');
  assert.equal(formatDateTime('2026-10-22T17:05'), '2026-10-22 17:05');
  assert.equal(formatDateTime('not a date'), 'not a date');
  assert.equal(formatLongDate('2026-10-22'), 'October 22, 2026');
  assert.equal(ymd(new Date(2026, 0, 3)), '2026-01-03');
  assert.equal(hms(new Date(2026, 0, 3, 7, 5, 9)), '07:05:09');
});

test('day arithmetic crosses month and year boundaries', () => {
  assert.equal(daysBetween('2026-10-22', '2026-11-01'), 10);
  assert.equal(addDays('2026-10-31', 1), '2026-11-01');
  assert.equal(addDays('2026-01-01', -1), '2025-12-31');
});

test('clock sleeps to the next minute boundary, never a fixed interval', () => {
  const delays = []; const ticks = [];
  let now = new Date('2026-10-22T11:39:59.250Z');
  const c = createClock({
    config: () => ({ timeZone: 'UTC', offsetMinutes: 0 }),
    now: () => now,
    onTick: (v) => ticks.push(v.time),
    setTimer: (fn, ms) => { delays.push(ms); return { fn }; },
    clearTimer: () => {},
  });
  c.start();
  assert.deepEqual(ticks, ['11:39']);
  assert.equal(delays[0], 750); // to :40:00.000, not 60000
});

test('clock in seconds mode aligns to the second', () => {
  const delays = [];
  const c = createClock({
    seconds: true,
    config: () => ({ timeZone: 'UTC', offsetMinutes: 0 }),
    now: () => new Date('2026-10-22T11:39:07.400Z'),
    setTimer: (fn, ms) => { delays.push(ms); return 1; }, clearTimer: () => {},
  });
  c.start();
  assert.equal(delays[0], 600);
});

test('config is re-read every tick so a setting change retimes the clock', () => {
  let tz = 'UTC';
  const c = createClock({ config: () => ({ timeZone: tz, offsetMinutes: 0 }), now: () => AT });
  assert.equal(c.read().time, '11:39');
  tz = 'Asia/Seoul';
  assert.equal(c.read().time, '20:39');
  assert.equal(c.read().zone, 'KST');
});

test('start is idempotent and stop clears the pending timer', () => {
  let cleared = 0; let scheduled = 0;
  const c = createClock({
    config: () => ({ timeZone: 'UTC', offsetMinutes: 0 }), now: () => AT,
    setTimer: () => { scheduled += 1; return 7; }, clearTimer: () => { cleared += 1; },
  });
  c.start(); c.start();
  assert.equal(scheduled, 1);
  assert.equal(c.running, true);
  c.stop();
  assert.equal(cleared, 1);
  assert.equal(c.running, false);
});

test('read() keeps UTC metadata separate from the displayed zone', () => {
  const v = createClock({ config: () => ({ timeZone: 'Asia/Seoul', offsetMinutes: 0 }), now: () => AT }).read();
  assert.equal(v.time, '20:39');
  assert.equal(v.iso, AT.toISOString());
});
