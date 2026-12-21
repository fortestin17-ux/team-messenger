/**
 * setting-admin-notice — one admin-authored broadcast, shown red at the top of every
 * notification panel until it expires.
 *
 * Source: Company Work Dashboard v3.4-22 — `saveAdminNotice()`, `clearAdminNotice()`,
 * `CONFIG.ADMIN_NOTICE` and the `adminNotice` branch of `NOTIFY.build()`.
 *
 * Deliberately **one** notice, stored as a setting rather than a table. A broadcast that
 * can stack is a broadcast nobody reads; and riding the existing settings sync means it
 * reaches every signed-in PC with no new table, policy, fan-out job or cleanup.
 */

export const MAX_LENGTH = 280;
/** Hours. `0` = until an admin clears it. */
export const EXPIRE_CHOICES = [0, 1, 3, 6, 12, 24, 48, 72, 168];

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]     Settings holding `ADMIN_NOTICE`.
 * @param {()=>object} [opts.user]       `{ name }` of the author.
 * @param {()=>boolean} [opts.isAdmin]
 * @param {()=>number} [opts.now]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 */
export function createAdminNotice(opts = {}) {
  const config = opts.config || (() => ({}));
  const user = opts.user || (() => ({}));
  const isAdmin = opts.isAdmin || (() => false);
  const now = opts.now || (() => Date.now());
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});

  const stored = () => {
    const n = config().ADMIN_NOTICE;
    return n && typeof n === 'object' && n.text ? n : null;
  };

  const api = {
    /** Raw stored value, expired or not — the editor needs to see an expired one. */
    stored,

    /** What readers get: `null` once it has expired. Nothing is deleted on expiry. */
    active() {
      const n = stored();
      if (!n) return null;
      if (n.expiresAt && now() >= Date.parse(n.expiresAt)) return null;
      return n;
    },
    isExpired() {
      const n = stored();
      return !!(n && n.expiresAt && now() >= Date.parse(n.expiresAt));
    },
    msLeft() {
      const n = api.active();
      return n && n.expiresAt ? Math.max(0, Date.parse(n.expiresAt) - now()) : 0;
    },

    /** The notification-centre item. Keyed by `setAt`, so a new notice re-notifies. */
    toNotification(t = (k) => k) {
      const n = api.active();
      if (!n) return null;
      return { lv: 'danger', icon: '📣', title: t('nt.adminNotice'), desc: n.text,
        at: n.setAt, go: 'settings', key: `an:${n.setAt}` };
    },

    validate(text) {
      const body = String(text ?? '').trim();
      if (!body) return { ok: false, reason: 'empty' };
      if (body.length > MAX_LENGTH) return { ok: false, reason: 'long', length: body.length, max: MAX_LENGTH };
      return { ok: true, text: body };
    },

    async publish(text, { expireHours = 0 } = {}) {
      if (!isAdmin()) return { ok: false, reason: 'forbidden' };
      const v = api.validate(text);
      if (!v.ok) return v;
      const hours = EXPIRE_CHOICES.includes(Number(expireHours)) ? Number(expireHours) : 0;
      const at = now();
      const notice = {
        text: v.text,
        setBy: user()?.name || '',
        setAt: new Date(at).toISOString(),
        expiresAt: hours > 0 ? new Date(at + hours * 3600000).toISOString() : null,
      };
      await save({ ADMIN_NOTICE: notice });
      config().ADMIN_NOTICE = notice;
      // Only the first 60 characters: the audit log is a trail, not a message archive.
      audit({ action: 'update', module: 'settings', targetId: 'admin-notice', after: v.text.slice(0, 60) });
      return { ok: true, notice };
    },

    async clear() {
      if (!isAdmin()) return { ok: false, reason: 'forbidden' };
      await save({ ADMIN_NOTICE: null });
      config().ADMIN_NOTICE = null;
      audit({ action: 'update', module: 'settings', targetId: 'admin-notice', after: 'cleared' });
      return { ok: true };
    },

    choices: () => EXPIRE_CHOICES.slice(),
    maxLength: MAX_LENGTH,
    remaining: (text) => MAX_LENGTH - String(text ?? '').trim().length,
  };
  return api;
}
