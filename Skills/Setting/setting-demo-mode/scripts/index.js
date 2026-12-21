/**
 * setting-demo-mode — sample data that cannot be mistaken for real data, and cannot be
 * left switched on by accident.
 *
 * Source: Company Work Dashboard v3.4-22 — `demoVisible()`, `liveFilter()`,
 * `demoCount()`, `DEMO_EXPIRE_CHOICES`, `demoExpireHours()`, `demoExpiresAt()`,
 * `demoMsLeft()`, `demoExpired()`, `expireDemoNow()`, `paintDemoExpiry()`,
 * `toggleDemo()` (app.js L3697, L10946-11078).
 *
 * Three rules make the feature safe:
 *   1. Demo rows are visible only while demo mode is ON **and** the viewer is an admin.
 *      Staff always see live data, whatever the workspace flag says.
 *   2. Expiry is DERIVED from stored timestamps, never from a live timer — so closing
 *      the tab cannot leave a workspace in demo mode.
 *   3. Only an admin session writes the expiry back and records it; other sessions just
 *      stop showing the rows.
 */

export const EXPIRE_CHOICES = [0, 1, 3, 6, 12, 24, 48, 72];   // hours; 0 = never
export const DEFAULT_EXPIRE_HOURS = 12;
const HOUR = 3600000;

const pad2 = (n) => String(n).padStart(2, '0');

/** `1:04:09` or `04:09` — the countdown pill. */
export function formatLeft(ms) {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]     `DEMO_MODE`, `DEMO_EXPIRE_HOURS`, `DEMO_STARTED_AT`.
 * @param {()=>boolean} [opts.isAdmin]
 * @param {()=>number} [opts.now]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>Promise<number>} [opts.purge]  Server-side delete of demo rows.
 * @param {()=>void} [opts.dropLocal]         Drop demo rows from the local cache.
 * @param {()=>number} [opts.count]           How many demo rows exist.
 * @param {(entry)=>void} [opts.audit]
 */
export function createDemoMode(opts = {}) {
  const config = opts.config || (() => ({}));
  const isAdmin = opts.isAdmin || (() => false);
  const now = opts.now || (() => Date.now());
  const save = opts.save || (async () => {});
  const purge = opts.purge || (async () => 0);
  const dropLocal = opts.dropLocal || (() => {});
  const count = opts.count || (() => 0);
  const audit = opts.audit || (() => {});
  let expiring = false;

  const on = () => config().DEMO_MODE === true;

  function expireHours() {
    const h = Number(config().DEMO_EXPIRE_HOURS);
    return Number.isFinite(h) && h > 0 ? h : 0;
  }

  /** 0 when demo is off, expiry is off, or the start stamp is unreadable. */
  function expiresAt() {
    if (!on()) return 0;
    const h = expireHours();
    if (!h) return 0;
    const started = Date.parse(config().DEMO_STARTED_AT || '');
    return Number.isFinite(started) ? started + h * HOUR : 0;
  }

  const api = {
    get on() { return on(); },
    /** The gate. Demo rows exist for admins in demo mode, and for nobody else. */
    visible: () => on() && isAdmin(),
    /** Apply to any row list before rendering. */
    filter: (rows) => (api.visible() ? (rows || []) : (rows || []).filter((r) => !r.demo)),

    expireHours, expiresAt,
    msLeft() { const at = expiresAt(); return at ? Math.max(0, at - now()) : 0; },
    expired() { const at = expiresAt(); return !!at && now() >= at; },
    choices: () => EXPIRE_CHOICES.slice(),

    /** The countdown pill. `soon` within five minutes. */
    pill() {
      if (!api.visible() || !expiresAt()) return { show: false };
      const left = api.msLeft();
      return { show: true, left, text: formatLeft(left), soon: left <= 5 * 60000 };
    },

    async enable({ expireHours: hours } = {}) {
      if (!isAdmin()) return { ok: false, reason: 'forbidden' };
      const cfg = config();
      const h = EXPIRE_CHOICES.includes(Number(hours)) ? Number(hours) : (expireHours() || DEFAULT_EXPIRE_HOURS);
      const patch = { DEMO_MODE: true, DEMO_EXPIRE_HOURS: h, DEMO_STARTED_AT: new Date(now()).toISOString() };
      await save(patch);
      Object.assign(cfg, patch);
      audit({ action: 'update', module: 'settings', targetId: 'demo-mode', before: 'OFF',
        after: `ON · expires in ${h || '∞'}h` });
      return { ok: true, expiresAt: expiresAt() };
    },

    /** Manual switch-off. Purges the samples, like the automatic path. */
    async disable() {
      if (!isAdmin()) return { ok: false, reason: 'forbidden' };
      return finish('manual');
    },

    /**
     * Call on login, on focus and from the countdown. Idempotent and re-entrant-safe.
     * A non-admin session only stops showing the rows — it has no write permission and
     * must not pretend to.
     */
    async checkExpiry() {
      if (expiring || !on() || !api.expired()) return { ok: false, reason: 'not-due' };
      expiring = true;
      try {
        if (!isAdmin()) {
          config().DEMO_MODE = false;     // local only
          dropLocal();
          return { ok: true, local: true };
        }
        return await finish('auto');
      } finally { expiring = false; }
    },

    /** Schedule the exact flip. Returns its own cancel. */
    schedule({ setTimer = setTimeout, clearTimer = clearTimeout, onTick = () => {}, tickMs = 1000 } = {}) {
      let handle = null;
      const stop = () => { if (handle != null) clearTimer(handle); handle = null; };
      const loop = () => {
        onTick(api.pill());
        if (!on() || !expiresAt()) return;
        if (api.expired()) { void api.checkExpiry(); return; }
        handle = setTimer(loop, Math.min(tickMs, Math.max(50, api.msLeft())));
      };
      loop();
      return stop;
    },
  };

  async function finish(kind) {
    const cfg = config();
    const n = count();
    const startedAt = cfg.DEMO_STARTED_AT || '';
    const hours = expireHours();
    try { await purge(); } catch (error) { return { ok: false, reason: 'purge', error }; }
    dropLocal();
    const patch = { DEMO_MODE: false, DEMO_STARTED_AT: '' };
    await save(patch);
    Object.assign(cfg, patch);
    audit({ action: 'update', module: 'settings', targetId: 'demo-mode',
      label: kind === 'auto' ? 'demo auto-expire' : 'demo off',
      before: { DEMO_MODE: true, DEMO_STARTED_AT: startedAt, DEMO_EXPIRE_HOURS: hours },
      after: `OFF · ${kind === 'auto' ? `auto-expired after ${hours}h · ` : ''}samples deleted: ${n}` });
    return { ok: true, deleted: n, kind };
  }

  return api;
}
