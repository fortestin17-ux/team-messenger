import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDateTimePicker, parseValue, formatValue, dueInstant,
  buildMonthGrid, weekdayNames, monthNames, hourOptions, minuteOptions,
} from '../scripts/index.js';

test('the two value shapes round-trip', () => {
  assert.deepEqual(parseValue('2026-10-22T17:05'), { date: '2026-10-22', hh: '17', mi: '05', anyTime: false, valid: true });
  assert.deepEqual(parseValue('2026-10-22'), { date: '2026-10-22', hh: '09', mi: '00', anyTime: true, valid: true });
  assert.equal(parseValue('rubbish').valid, false);
  assert.equal(formatValue(parseValue('2026-10-22T17:05')), '2026-10-22T17:05');
  assert.equal(formatValue(parseValue('2026-10-22')), '2026-10-22');
  assert.equal(formatValue({ date: '' }), '');
});

test('a clockless date is compared at the END of the day', () => {
  assert.equal(dueInstant('2026-10-22'), '2026-10-22T23:59:59');
  assert.equal(dueInstant('2026-10-22T17:00'), '2026-10-22T17:00');
});

test('the grid is always 42 cells and starts on the configured weekday', () => {
  const mon = buildMonthGrid(2026, 9, { weekStart: 1 });   // October 2026
  assert.equal(mon.length, 42);
  assert.equal(mon[0].weekday, 1);
  assert.equal(buildMonthGrid(2026, 1, { weekStart: 1 }).length, 42);  // short February
  assert.equal(buildMonthGrid(2026, 0, { weekStart: 0 })[0].weekday, 0);
});

test('grid flags outside, today, selected and disabled', () => {
  const g = buildMonthGrid(2026, 9, { weekStart: 1, today: '2026-10-22', selected: '2026-10-05', min: '2026-10-10' });
  const by = (d) => g.find((c) => c.date === d);
  assert.equal(by('2026-09-28').outside, true);
  assert.equal(by('2026-10-22').today, true);
  assert.equal(by('2026-10-05').selected, true);
  assert.equal(by('2026-10-05').disabled, true);
  assert.equal(by('2026-10-22').disabled, false);
});

test('cells are built in UTC, so no day shifts near midnight', () => {
  const g = buildMonthGrid(2026, 0, { weekStart: 1 });
  assert.equal(g.find((c) => c.day === 1 && !c.outside).date, '2026-01-01');
  assert.equal(g.filter((c) => !c.outside).length, 31);
});

test('labels follow the given locale, not the machine', () => {
  assert.equal(monthNames('en-AU')[9], 'October');
  assert.equal(monthNames('ko-KR')[9], '10월');
  assert.equal(weekdayNames('en-AU', { weekStart: 1 })[0], 'Mon');
  assert.equal(weekdayNames('en-AU', { weekStart: 0 })[0], 'Sun');
  assert.equal(weekdayNames('ko-KR', { weekStart: 1 })[0], '월');
});

test('the clock is 24-hour with a configurable minute step', () => {
  const h = hourOptions();
  assert.equal(h.length, 24);
  assert.equal(h[0], '00');
  assert.equal(h[17], '17');
  assert.deepEqual(minuteOptions(15), ['00', '15', '30', '45']);
  assert.equal(minuteOptions(5).length, 12);
});

test('picker writes, respects bounds and reports changes', () => {
  const seen = [];
  const p = createDateTimePicker({
    value: '2026-10-22T17:00', locale: 'en-AU', weekStart: 1,
    min: '2026-10-10', max: '2026-10-31', today: () => '2026-10-22',
    onChange: (v) => seen.push(v),
  });
  assert.equal(p.value, '2026-10-22T17:00');
  assert.equal(p.pickDate('2026-10-01'), '2026-10-22T17:00');   // before min: refused
  assert.equal(p.pickDate('2026-11-05'), '2026-10-22T17:00');   // after max: refused
  assert.equal(p.pickDate('2026-10-25'), '2026-10-25T17:00');
  assert.equal(p.setTime(9, 5), '2026-10-25T09:05');
  assert.equal(p.setAnyTime(true), '2026-10-25');
  assert.equal(p.setTime(8, 0), '2026-10-25T08:00');            // a time cancels any-time
  assert.equal(p.clear(), '');
  assert.equal(seen.length, 5);   // the two refused picks emit nothing
});

test('month navigation crosses the year and goToday returns', () => {
  const p = createDateTimePicker({ value: '2026-12-15', today: () => '2026-10-22' });
  p.shiftMonth(1);
  assert.equal(p.state.year, 2027);
  assert.equal(p.state.month, 0);
  p.goToday();
  assert.equal(p.monthLabel(), 'October 2026');
});

test('display covers both shapes and the empty field', () => {
  const p = createDateTimePicker({ value: '2026-10-22', locale: 'en-AU' });
  assert.equal(p.display({ anyTimeLabel: 'Any time' }), '2026-10-22 · Any time');
  p.setTime(17, 30);
  assert.equal(p.display(), '2026-10-22 17:30');
  p.clear();
  assert.equal(p.display(), '-');
});

test('open/close keeps the value and lands on the selected month', () => {
  const p = createDateTimePicker({ today: () => '2026-10-22' });
  p.openAt('2026-03-09');
  assert.equal(p.open, true);
  assert.equal(p.monthLabel(), 'March 2026');
  p.close();
  assert.equal(p.open, false);
  assert.equal(p.value, '2026-03-09');
});
