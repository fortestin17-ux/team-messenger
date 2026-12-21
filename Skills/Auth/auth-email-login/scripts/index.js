/**
 * auth-email-login — email + password sign-in, with the error mapping that decides what
 * the user is told.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/auth.ts`
 * (`signInWithPassword`, `isValidEmail`, `normalizeEmail`, `signOut`, `SignInError`),
 * `src/lib/supabase/errors.ts` (`toDataError`) and `AUTH.login` in `public/legacy/app.js`.
 *
 * The part worth porting is not the call — it is the classification. A failed sign-in is
 * one of four very different situations, and telling them apart is the difference between
 * "check your password" and twenty minutes of confusion.
 */

export const SIGN_IN_FAILURES = ['bad_credentials', 'rate_limited', 'network', 'unknown'];

export class SignInError extends Error {
  constructor(reason, message, cause) {
    super(message);
    this.name = 'SignInError';
    this.reason = SIGN_IN_FAILURES.includes(reason) ? reason : 'unknown';
    this.cause = cause;
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isValidEmail = (v) => EMAIL_PATTERN.test(String(v ?? '').trim());
/** Lower-cased and trimmed. `Eric@Co.com ` and `eric@co.com` are one account. */
export const normalizeEmail = (v) => String(v ?? '').trim().toLowerCase();

/**
 * Map a provider error onto the four reasons.
 *
 * `bad_credentials` deliberately covers "wrong password", "no such user" **and**
 * "email not confirmed": distinguishing them for the *user* tells an attacker which
 * addresses exist. The distinction belongs in the logs, not on the screen.
 */
export function classifySignInError(error) {
  if (error instanceof SignInError) return error.reason;
  const status = error?.status;
  const message = String(error?.message || '');
  if (status === 429 || /rate limit|too many/i.test(message)) return 'rate_limited';
  if (status === 400 || status === 401
    || /invalid login|invalid credentials|email not confirmed|invalid grant/i.test(message)) {
    return 'bad_credentials';
  }
  if (error instanceof TypeError || /failed to fetch|network|load failed|timeout|offline/i.test(message)) {
    return 'network';
  }
  return 'unknown';
}

/**
 * @param {object} opts
 * @param {object} opts.auth      `{ signInWithPassword, signOut, getSession, onAuthStateChange }`
 * @param {(entry)=>void} [opts.audit]
 * @param {(ms)=>void} [opts.onLockout]
 * @param {()=>number} [opts.now]
 * @param {number} [opts.maxAttempts=5]  Client-side throttle; the server has its own.
 * @param {number} [opts.lockoutMs=60000]
 */
export function createEmailLogin(opts = {}) {
  const auth = opts.auth || {};
  const audit = opts.audit || (() => {});
  const now = opts.now || (() => Date.now());
  const maxAttempts = opts.maxAttempts ?? 5;
  const lockoutMs = opts.lockoutMs ?? 60000;

  /** Per email, in memory only. A page reload clears it — this is a UX guard that stops
   *  someone hammering a typo'd password, not a security control. The server rate-limits. */
  const attempts = new Map();

  function lockedUntil(email) {
    const a = attempts.get(email);
    return a && a.count >= maxAttempts ? a.at + lockoutMs : 0;
  }

  const api = {
    validate(email, password) {
      const errors = [];
      const e = normalizeEmail(email);
      if (!e) errors.push({ field: 'email', code: 'required' });
      else if (!isValidEmail(e)) errors.push({ field: 'email', code: 'format' });
      if (!String(password ?? '').length) errors.push({ field: 'password', code: 'required' });
      return { ok: errors.length === 0, errors, email: e };
    },

    lockoutMsLeft(email) {
      const until = lockedUntil(normalizeEmail(email));
      return until ? Math.max(0, until - now()) : 0;
    },

    async signIn(email, password) {
      const v = api.validate(email, password);
      // Never send an obviously invalid form to the server: it costs a round trip and
      // burns the account's real rate limit on a typo.
      if (!v.ok) return { ok: false, reason: 'bad_credentials', errors: v.errors };

      const left = api.lockoutMsLeft(v.email);
      if (left > 0) return { ok: false, reason: 'rate_limited', retryInMs: left, local: true };

      try {
        const session = await auth.signInWithPassword(v.email, String(password));
        attempts.delete(v.email);
        audit({ action: 'login', module: 'auth', targetId: v.email });
        return { ok: true, session };
      } catch (error) {
        const reason = classifySignInError(error);
        // Only credential failures count toward the throttle: a flaky network must not
        // lock someone out of their own account.
        if (reason === 'bad_credentials') {
          const a = attempts.get(v.email) || { count: 0, at: 0 };
          attempts.set(v.email, { count: a.count + 1, at: now() });
        }
        if (reason !== 'network') audit({ action: 'denied', module: 'auth', targetId: v.email, label: reason });
        return { ok: false, reason, error, retryInMs: api.lockoutMsLeft(v.email) };
      }
    },

    /** Message key per reason. The UI must not invent its own mapping. */
    messageKey: (reason) => ({
      bad_credentials: 'login.err.badCredentials',
      rate_limited: 'login.err.rateLimited',
      network: 'login.err.network',
      unknown: 'login.err.unknown',
    })[reason] || 'login.err.unknown',

    /** `'local'`: this browser only. Signing out of a shared PC must not end the session
     *  on the same person's phone. */
    async signOut({ scope = 'local' } = {}) {
      try {
        await auth.signOut({ scope });
        return { ok: true };
      } catch (error) {
        // A missing session is the state the caller wanted anyway.
        if (/session.*missing|not authenticated/i.test(String(error?.message || ''))) return { ok: true };
        return { ok: false, error };
      }
    },

    getSession: () => (auth.getSession ? auth.getSession() : Promise.resolve(null)),
    onAuthStateChange: (fn) => (auth.onAuthStateChange ? auth.onAuthStateChange(fn) : () => {}),
    resetThrottle: (email) => attempts.delete(normalizeEmail(email)),
  };
  return api;
}
