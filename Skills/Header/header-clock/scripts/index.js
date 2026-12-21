/**
 * header-clock — the ticking clock in the dashboard header.
 *
 * Source: Company Work Dashboard v3.4-22 — `kstNow()`, `tzShort()`, `ymd()`, `hm()`,
 * `fmtDT()`, `isAnyTime()`, `dueAt()` and `tickClock()`.
 *
 * Every timestamp the product generates — the header clock, Task IDs, report dates,
 * deadline comparisons — is built from one app clock: a configured IANA zone, shifted by
 * a configured ± minute offset. That is why this is a module and not a `new Date()`.
 */

/** Short labels for the zones the dashboard offers. Anything else prints its IANA id. */
export const TZ_SHORT = {
  'Asia/Ho_Chi_Minh': 'ICT', 'Asia/Seoul': 'KST', 'Australia/Sydney': 'AEST', UTC: 'UTC',
};

const pad2 = (n) => String(n).padStart(2, '0');
const MONTHS_EN = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

/**
 * A Date whose *local* getters read as the wall clock in `timeZone`, shifted by
 * `offsetMinutes`. The source does exactly this; it is the only way to get
 * `getHours()` in another zone without pulling in a date library.
 */
export function zonedNow(timeZone = 'UTC', offsetMinutes = 0, now = new Date()) {
  let base;
  try {
    base = new Date(now.toLocaleString('en-US', { timeZone }));
  } catch {
    base = new Date(now.toLocaleString('en-US', { timeZone: 'UTC' }));
  }
  const off = clampOffset(offsetMinutes);
  return off ? new Date(base.getTime() + off * 60000) : base;
}

/** ±12 hours, whole minutes. Matches the source's -720..+720 clamp. */
export function clampOffset(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(-720, Math.min(720, Math.round(n))) : 0;
}

/** `ICT`, or `ICT+5m` / `KST−30m` when an offset is set. Note: U+2212, not a hyphen. */
export function zoneLabel(timeZone, offsetMinutes = 0) {
  const base = TZ_SHORT[timeZone] || timeZone || 'UTC';
  const off = clampOffset(offsetMinutes);
  return off ? base + (off > 0 ? '+' : '−') + Math.abs(off) + 'm' : base;
}

export const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
export const hm = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
export const hms = (d) => `${hm(d)}:${pad2(d.getSeconds())}`;

/** A due stored as `YYYY-MM-DD` means "any time that day" — no clock was chosen. */
export const isAnyTime = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
/** …and it is compared as the very end of that day, never as 00:00. */
export const dueAt = (s) => (isAnyTime(s) ? `${s}T23:59:59` : s);

/** `2026-10-22 18:39`, or `2026-10-22 · <anytime label>` for a clockless date. */
export function formatDateTime(value, { anyTimeLabel = 'Any time' } = {}) {
  if (!value) return '-';
  if (isAnyTime(value)) return `${value} · ${anyTimeLabel}`;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? String(value) : `${ymd(d)} ${hm(d)}`;
}

/** `October 22, 2026` — the long form used on printed reports. */
export function formatLongDate(value, months = MONTHS_EN) {
  if (!value) return '-';
  const [y, m, d] = String(value).slice(0, 10).split('-');
  return `${months[+m] || m} ${+d}, ${y}`;
}

export const daysBetween = (a, b) =>
  Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 86400000);

export function addDays(dateStr, n) {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + n);
  return ymd(d);
}

/**
 * The header clock itself.
 *
 * @param {object} opts
 * @param {()=>({timeZone:string,offsetMinutes:number})} [opts.config] Read live, so changing
 *        the setting retimes the clock without a restart.
 * @param {(view)=>void} opts.onTick   Receives `{date,time,seconds,zone,iso,now}`.
 * @param {()=>Date} [opts.now]
 * @param {(fn:Function,ms:number)=>any} [opts.setTimer]  Injectable `setTimeout`.
 * @param {(h:any)=>void} [opts.clearTimer]
 * @param {boolean} [opts.seconds=false] Tick every second instead of every minute.
 */
export function createClock(opts = {}) {
  const config = opts.config || (() => ({ timeZone: 'UTC', offsetMinutes: 0 }));
  const onTick = opts.onTick || (() => {});
  const nowFn = opts.now || (() => new Date());
  const setTimer = opts.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer || ((h) => clearTimeout(h));
  const wantSeconds = opts.seconds === true;
  let handle = null;
  let running = false;

  function view() {
    const { timeZone, offsetMinutes } = config();
    const real = nowFn();
    const d = zonedNow(timeZone, offsetMinutes, real);
    return {
      now: d,
      real,
      date: ymd(d),
      time: hm(d),
      seconds: hms(d),
      zone: zoneLabel(timeZone, offsetMinutes),
      timeZone,
      offsetMinutes: clampOffset(offsetMinutes),
      iso: nowFn().toISOString(),
    };
  }

  /** Sleep to the next boundary, not a fixed interval — a 60 s interval started at
   *  :59 shows every minute one second late, and drifts further on a throttled tab.
   *  Measured on the *real* clock: `toLocaleString` drops milliseconds, and every offered
   *  zone (and the ± offset) is a whole number of minutes, so seconds never differ. */
  function msToBoundary(real) {
    const ms = real.getMilliseconds();
    return wantSeconds ? 1000 - ms : (60 - real.getSeconds()) * 1000 - ms;
  }

  function schedule() {
    if (!running) return;
    const v = view();
    onTick(v);
    handle = setTimer(schedule, Math.max(50, msToBoundary(v.real)));
  }

  return {
    read: view,
    start() { if (running) return; running = true; schedule(); },
    stop() { running = false; if (handle != null) clearTimer(handle); handle = null; },
    get running() { return running; },
  };
}
