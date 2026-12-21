/**
 * setting-timezone — Settings › base time zone + a ± minute offset.
 *
 * Source: Company Work Dashboard v3.4-22 — `TZ_CHOICES`, `TZ_SHORT`, `appTz()`,
 * `tzOffsetMin()`, `tzShort()` and the DEFAULT_CONFIG comment that names what it drives:
 * "Task ID · header clock · report dates".
 *
 * This skill is the *setting*: the choices, validation, persistence and the explanation
 * the UI shows. `header-clock` is the consumer that formats and ticks.
 */

export const TZ_CHOICES = ['Asia/Ho_Chi_Minh', 'Asia/Seoul', 'Australia/Sydney', 'UTC'];
export const TZ_SHORT = { 'Asia/Ho_Chi_Minh': 'ICT', 'Asia/Seoul': 'KST', 'Australia/Sydney': 'AEST', UTC: 'UTC' };
export const DEFAULT_TZ = 'Australia/Sydney';   // kept: existing installs were built on it
export const OFFSET_LIMIT = 720;                // ±12 h, whole minutes

/** An unknown zone is not an error — it is an old or hand-edited value. Fall back. */
export const resolveTimeZone = (tz) => (TZ_CHOICES.includes(tz) ? tz : DEFAULT_TZ);

export function clampOffset(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(-OFFSET_LIMIT, Math.min(OFFSET_LIMIT, Math.round(n))) : 0;
}

/** `ICT`, `ICT+5m`, `KST−30m`. U+2212, matching the source. */
export function zoneLabel(tz, offsetMinutes = 0) {
  const base = TZ_SHORT[resolveTimeZone(tz)] || resolveTimeZone(tz);
  const off = clampOffset(offsetMinutes);
  return off ? base + (off > 0 ? '+' : '\u2212') + Math.abs(off) + 'm' : base;
}

/** Is this zone id one the runtime actually knows? Used to vet an added choice. */
export function isSupportedZone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Current UTC offset of a zone, in minutes, for the picker's "(UTC+07:00)" hint. */
export function utcOffsetMinutes(tz, at = new Date()) {
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hour12: false, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const p = Object.fromEntries(dtf.formatToParts(at).map((x) => [x.type, x.value]));
    const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
    return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000);
  } catch { return 0; }
}

export const formatUtcOffset = (minutes) => {
  const s = minutes < 0 ? '-' : '+';
  const a = Math.abs(minutes);
  return `UTC${s}${String(Math.floor(a / 60)).padStart(2, '0')}:${String(a % 60).padStart(2, '0')}`;
};

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]  Settings holding `TZ` and `TZ_OFFSET_MIN`.
 * @param {string[]} [opts.choices]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit]  Admin only in the source: it moves every Task ID.
 * @param {()=>Date} [opts.now]
 */
export function createTimeZoneSetting(opts = {}) {
  const config = opts.config || (() => ({}));
  const choices = (opts.choices || TZ_CHOICES).filter(isSupportedZone);
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);
  const now = opts.now || (() => new Date());

  const api = {
    timeZone: () => resolveTimeZone(config().TZ),
    offsetMinutes: () => clampOffset(config().TZ_OFFSET_MIN),
    label: () => zoneLabel(api.timeZone(), api.offsetMinutes()),
    /** What `header-clock` consumes. */
    resolved: () => ({ timeZone: api.timeZone(), offsetMinutes: api.offsetMinutes() }),

    options: () => choices.map((tz) => ({
      id: tz, short: TZ_SHORT[tz] || tz,
      utc: formatUtcOffset(utcOffsetMinutes(tz, now())),
      label: `${tz} (${TZ_SHORT[tz] || tz})`,
      current: tz === api.timeZone(),
    })),

    /** Validate before saving — the UI should disable Save, not silently clamp. */
    validate({ timeZone, offsetMinutes }) {
      const errors = [];
      if (timeZone !== undefined && !choices.includes(timeZone)) errors.push({ field: 'timeZone', code: 'unknown' });
      if (offsetMinutes !== undefined) {
        const n = Number(offsetMinutes);
        if (!Number.isFinite(n)) errors.push({ field: 'offsetMinutes', code: 'nan' });
        else if (Math.abs(n) > OFFSET_LIMIT) errors.push({ field: 'offsetMinutes', code: 'range', max: OFFSET_LIMIT });
        else if (!Number.isInteger(n)) errors.push({ field: 'offsetMinutes', code: 'fraction' });
      }
      return { ok: errors.length === 0, errors };
    },

    async apply({ timeZone, offsetMinutes }) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const v = api.validate({ timeZone, offsetMinutes });
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      const cfg = config();
      const before = { TZ: cfg.TZ || '', TZ_OFFSET_MIN: cfg.TZ_OFFSET_MIN ?? 0 };
      const patch = {};
      if (timeZone !== undefined) patch.TZ = timeZone;
      if (offsetMinutes !== undefined) patch.TZ_OFFSET_MIN = clampOffset(offsetMinutes);
      await save(patch);
      Object.assign(cfg, patch);
      audit({ action: 'update', module: 'settings', targetId: 'timezone', before, after: patch });
      return { ok: true, patch, label: api.label(), resolved: api.resolved() };
    },

    /** The warning the UI must show before saving. Changing this moves future Task IDs. */
    impact: () => ['taskId', 'headerClock', 'reportDates', 'dailySlotReminders', 'dueComparison'],

    readDraft: (d = {}) => ({ timeZone: d.timeZone ?? api.timeZone(), offsetMinutes: clampOffset(d.offsetMinutes ?? api.offsetMinutes()) }),
    baseline: () => api.resolved(),
  };
  return api;
}
