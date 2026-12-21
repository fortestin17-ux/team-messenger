/**
 * auth-password-recovery — "forgot password" out, recovery link back in, new password set.
 *
 * Source: Company Work Dashboard v3.4-22 — `sendPasswordResetEmail()`,
 * `updateOwnPassword()`, `readAuthRedirect()` in `src/lib/supabase/auth.ts`,
 * `src/features/auth/PasswordRecovery.tsx`, and the fragment check at the top of
 * `src/main.ts` that runs *before* the auth client initialises.
 *
 * The whole feature hinges on one ordering problem: a recovery link carries a real
 * session. If the app boots normally, the user lands in the dashboard with a session that
 * expires shortly and a password they still do not know. The fragment must be read first.
 */

export const MIN_PASSWORD_LENGTH = 8;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Read the fragment BEFORE the auth client consumes it. See the module comment. */
export function readAuthRedirect(hash) {
  const raw = String(hash || '');
  const params = new URLSearchParams(raw.startsWith('#') ? raw.slice(1) : raw);
  return {
    isRecovery: params.get('type') === 'recovery',
    hasSession: !!params.get('access_token'),
    error: params.get('error') || null,
    errorDescription: params.get('error_description'),
    /** The link was used twice, or sat in an inbox too long. The commonest failure. */
    expired: /expired|invalid/i.test(params.get('error_description') || '')
      || params.get('error_code') === 'otp_expired',
  };
}

/**
 * Strength, as a report rather than a verdict — the UI shows every unmet rule at once
 * instead of revealing them one refusal at a time.
 */
export function checkPassword(password, { minLength = MIN_PASSWORD_LENGTH, email = '' } = {}) {
  const v = String(password ?? '');
  const rules = {
    length: v.length >= minLength,
    hasLetter: /[A-Za-z]/.test(v),
    // Whitespace does not count: "correct horse battery staple" should read as
    // letters-only here, so the hint it earns is honest.
    hasNumberOrSymbol: /\d/.test(v) || /[^\w\s]|_/.test(v),
    notEmail: !email || !v.toLowerCase().includes(String(email).split('@')[0].toLowerCase()),
    notCommon: !/^(password|passw0rd|12345678|qwertyui|letmein1?)$/i.test(v),
  };
  const failed = Object.entries(rules).filter(([, ok]) => !ok).map(([k]) => k);
  // Only `length` is enforced server-side; the rest guide without blocking a passphrase
  // that happens to look odd to a regex.
  return { ok: rules.length, strong: failed.length === 0, rules, failed };
}

/**
 * @param {object} opts
 * @param {object} opts.auth  `{ resetPasswordForEmail(email,{redirectTo}), updateUser({password}), signOut }`
 * @param {()=>string} [opts.origin]
 * @param {(entry)=>void} [opts.audit]
 */
export function createPasswordRecovery(opts = {}) {
  const auth = opts.auth || {};
  const originOf = opts.origin || (() => (typeof location !== 'undefined' ? location.origin : ''));
  const audit = opts.audit || (() => {});
  const minLength = opts.minLength ?? MIN_PASSWORD_LENGTH;

  const api = {
    readAuthRedirect, checkPassword,

    /**
     * Send the link. The result is the SAME whether or not the address has an account:
     * a different message is an account-existence oracle.
     */
    async request(email, { path = '/' } = {}) {
      const e = String(email ?? '').trim().toLowerCase();
      if (!EMAIL_PATTERN.test(e)) return { ok: false, reason: 'invalid' };
      const origin = String(originOf() || '').replace(/\/+$/, '');
      if (!origin) return { ok: false, reason: 'origin' };
      try {
        await auth.resetPasswordForEmail(e, { redirectTo: origin + path });
        audit({ action: 'update', module: 'auth', targetId: e, label: 'reset-requested' });
      } catch (error) {
        // A rate limit is worth telling the user about; anything else is swallowed so a
        // provider error cannot be used to probe which addresses exist.
        if (error?.status === 429 || /rate limit/i.test(String(error?.message || ''))) {
          return { ok: false, reason: 'rate_limited', error };
        }
      }
      return { ok: true, sent: true };
    },

    /** What boot should do with the fragment. Call this before the auth client starts. */
    inspect(hash) {
      const info = readAuthRedirect(hash);
      if (!info.isRecovery) return { outcome: 'normal', ...info };
      if (info.error) return { outcome: info.expired ? 'expired' : 'error', ...info };
      if (!info.hasSession) return { outcome: 'expired', ...info };
      return { outcome: 'recovery', ...info };
    },

    /**
     * Set the new password using the recovery session the link established.
     * On success, sign out everywhere: a reset usually means the old password leaked.
     */
    async complete(password, { confirm, email = '', signOutOthers = true } = {}) {
      if (confirm !== undefined && String(confirm) !== String(password)) {
        return { ok: false, reason: 'mismatch' };
      }
      const check = checkPassword(password, { minLength, email });
      if (!check.ok) return { ok: false, reason: 'weak', check };
      try {
        await auth.updateUser({ password: String(password) });
      } catch (error) {
        const message = String(error?.message || '');
        if (/session|jwt|expired|not authenticated/i.test(message)) return { ok: false, reason: 'expired', error };
        if (/same.*password|should be different/i.test(message)) return { ok: false, reason: 'reused', error };
        return { ok: false, reason: 'unknown', error };
      }
      audit({ action: 'update', module: 'auth', targetId: email || 'self', label: 'password-changed' });
      if (signOutOthers && auth.signOut) {
        try { await auth.signOut({ scope: 'global' }); } catch { /* best effort */ }
      }
      return { ok: true, signedOutEverywhere: signOutOthers };
    },

    /** Clear the fragment so a reload, a screenshot or the history does not carry a token. */
    clearHash(location, history) {
      if (!location || !history?.replaceState) return false;
      if (!String(location.hash || '')) return false;
      history.replaceState(history.state, '', location.pathname + (location.search || ''));
      return true;
    },

    messageKey: (reason) => ({
      invalid: 'recover.err.email', origin: 'recover.err.unknown', rate_limited: 'recover.err.rateLimited',
      mismatch: 'recover.err.mismatch', weak: 'recover.err.weak', expired: 'recover.err.expired',
      reused: 'recover.err.reused', unknown: 'recover.err.unknown',
    })[reason] || 'recover.err.unknown',
  };
  return api;
}
