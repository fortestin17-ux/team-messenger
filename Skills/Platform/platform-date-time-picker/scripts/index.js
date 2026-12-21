/**
 * platform-date-time-picker — the self-drawn deadline picker.
 *
 * Source: Company Work Dashboard v3.4-22 — `const DTP` (app.js L4886) and the
 * `isAnyTime` / `dueAt` pair it writes.
 *
 * Why not `<input type="datetime-local">`: its calendar and its AM/PM follow the
 * *browser* locale, so picking English in the app still produced a Korean calendar on a
 * Korean machine. It also cannot express "that day, any time", which is what most
 * deadlines in this product actually are.
 *
 * This module is the model only — grid, parsing, formatting, constraints. Draw it with
 * whatever renders your UI; `reference/markup.md` has a 40-line reference renderer.
 */

/** `YYYY-MM-DD` = that day, any time. `YYYY-MM-DDTHH:MM` = that instant. */
export const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
export const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

const pad2 = (n) => String(n).padStart(2, '0');

export function parseValue(value) {
  const s = String(value || '').trim();
  if (DATE_TIME.test(s)) {
    const [date, time] = s.split('T');
    const [hh, mi] = time.split(':');
    return { date, hh, mi, anyTime: false, valid: true };
  }
  if (DATE_ONLY.test(s)) return { date: s, hh: '09', mi: '00', anyTime: true, valid: true };
  return { date: '', hh: '09', mi: '00', anyTime: false, valid: false };
}

export function formatValue({ date, hh = '09', mi = '00', anyTime = false }) {
  if (!date || !DATE_ONLY.test(date)) return '';
  return anyTime ? date : `${date}T${pad2(hh)}:${pad2(mi)}`;
}

/** Comparable instant: a clockless date is the END of its day, never 00:00. */
export const dueInstant = (value) => (DATE_ONLY.test(String(value || '')) ? `${value}T23:59:59` : value);

/** Month names and weekday names in the **app's** language, not the browser's. */
export function monthNames(locale, { format = 'long' } = {}) {
  const f = new Intl.DateTimeFormat(locale, { month: format });
  return Array.from({ length: 12 }, (_, m) => f.format(new Date(Date.UTC(2021, m, 15))));
}

export function weekdayNames(locale, { weekStart = 0, format = 'short' } = {}) {
  const f = new Intl.DateTimeFormat(locale, { weekday: format });
  // 2021-08-01 was a Sunday, so index 0 of this base is Sunday in every calendar.
  return Array.from({ length: 7 }, (_, i) =>
    f.format(new Date(Date.UTC(2021, 7, 1 + ((i + weekStart) % 7)))));
}

/**
 * A 6×7 grid, so the popup never changes height between months — a shifting popup moves
 * the day under the cursor between the mousedown and the click.
 *
 * @returns {{date:string, day:number, outside:boolean, today:boolean,
 *            selected:boolean, disabled:boolean, weekday:number}[]}
 */
export function buildMonthGrid(year, month, opts = {}) {
  const { weekStart = 0, today = '', selected = '', min = '', max = '' } = opts;
  const first = new Date(Date.UTC(year, month, 1));
  const lead = (first.getUTCDay() - weekStart + 7) % 7;
  const cells = [];
  for (let i = 0; i < 42; i += 1) {
    const d = new Date(Date.UTC(year, month, 1 - lead + i));
    const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
    cells.push({
      date,
      day: d.getUTCDate(),
      weekday: d.getUTCDay(),
      outside: d.getUTCMonth() !== month,
      today: date === today,
      selected: date === selected,
      disabled: (!!min && date < min) || (!!max && date > max),
    });
  }
  return cells;
}

/** 24-hour options, always — `17:00`, never `5 PM`. */
export function hourOptions() { return Array.from({ length: 24 }, (_, h) => pad2(h)); }
export function minuteOptions(step = 5) {
  const out = [];
  for (let m = 0; m < 60; m += step) out.push(pad2(m));
  return out;
}

/**
 * @param {object} [opts]
 * @param {string} [opts.value]
 * @param {string} [opts.locale='en-AU']   From the app's language, see header-language-switcher.
 * @param {number} [opts.weekStart=1]      Monday, as the dashboard's calendars use.
 * @param {string} [opts.min] [opts.max]   `YYYY-MM-DD` bounds.
 * @param {()=>string} [opts.today]        App-clock today — see header-clock.
 * @param {(value)=>void} [opts.onChange]
 */
export function createDateTimePicker(opts = {}) {
  const locale = opts.locale || 'en-AU';
  const weekStart = opts.weekStart ?? 1;
  const todayOf = opts.today || (() => new Date().toISOString().slice(0, 10));
  const onChange = opts.onChange || (() => {});
  const minuteStep = opts.minuteStep ?? 5;

  let state = parseValue(opts.value);
  let open = false;
  let cursor = cursorFrom(state.date || todayOf());

  function cursorFrom(date) {
    const [y, m] = date.split('-').map(Number);
    return { year: y, month: m - 1 };
  }
  function emit() { onChange(api.value, { ...state }); }

  const api = {
    get open() { return open; },
    get value() { return formatValue(state); },
    get state() { return { ...state, ...cursor }; },

    setValue(v) { state = parseValue(v); if (state.date) cursor = cursorFrom(state.date); emit(); return api.value; },
    openAt(v) { if (v) api.setValue(v); cursor = cursorFrom(state.date || todayOf()); open = true; return api.state; },
    close() { open = false; return api.state; },

    shiftMonth(n) {
      const d = new Date(Date.UTC(cursor.year, cursor.month + n, 1));
      cursor = { year: d.getUTCFullYear(), month: d.getUTCMonth() };
      return api.state;
    },
    goToday() { cursor = cursorFrom(todayOf()); return api.state; },

    pickDate(date) {
      if (!DATE_ONLY.test(date)) return api.value;
      if ((opts.min && date < opts.min) || (opts.max && date > opts.max)) return api.value;
      state = { ...state, date, valid: true };
      cursor = cursorFrom(date);
      emit();
      return api.value;
    },
    setTime(hh, mi) {
      state = { ...state, hh: pad2(hh), mi: pad2(mi), anyTime: false };
      emit(); return api.value;
    },
    /** The option `<input type="datetime-local">` cannot express. */
    setAnyTime(on) { state = { ...state, anyTime: !!on }; emit(); return api.value; },
    clear() { state = parseValue(''); emit(); return api.value; },

    grid() {
      return buildMonthGrid(cursor.year, cursor.month, {
        weekStart, today: todayOf(), selected: state.date, min: opts.min, max: opts.max,
      });
    },
    weekdays: () => weekdayNames(locale, { weekStart }),
    monthLabel: () => `${monthNames(locale)[cursor.month]} ${cursor.year}`,
    hours: hourOptions,
    minutes: () => minuteOptions(minuteStep),

    /** What goes in the closed field. `anyTimeLabel` comes from your i18n. */
    display({ anyTimeLabel = 'Any time', empty = '-' } = {}) {
      if (!state.valid || !state.date) return empty;
      return state.anyTime ? `${state.date} · ${anyTimeLabel}` : `${state.date} ${state.hh}:${state.mi}`;
    },
  };
  return api;
}
