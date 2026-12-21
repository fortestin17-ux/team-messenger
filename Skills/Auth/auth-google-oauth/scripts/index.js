/**
 * auth-google-oauth — "Sign in with Google", and the thing nobody plans for: what happens
 * when the Google account is real but has no membership.
 *
 * Source: Company Work Dashboard v3.4-22 — `signInWithGoogle()` in
 * `src/lib/supabase/auth.ts`, the redirect handling in `src/main.ts`, and the project
 * notes recording a Google account that authenticated with 0 memberships and was
 * correctly refused.
 *
 * OAuth answers "who is this?". It does not answer "may they use this workspace?".
 * Treating a successful redirect as access is the mistake this module is shaped to avoid.
 */

/** Providers this kit knows how to validate a redirect for. */
export const PROVIDERS = ['google'];

/**
 * The redirect target must be an **exact** entry in the provider's allow-list, and must be
 * built from the current origin rather than a stored value — a stale configured origin is
 * the usual cause of "redirect_uri_mismatch".
 */
export function buildRedirectTo(origin, { path = '/', keepQuery = '' } = {}) {
  const o = String(origin || '').replace(/\/+$/, '');
  if (!/^https:\/\/[^/]+$/.test(o) && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o)) {
    return { ok: false, reason: 'origin' };
  }
  const p = String(path || '/');
  if (!p.startsWith('/') || p.startsWith('//')) return { ok: false, reason: 'path' };
  return { ok: true, url: o + p + (keepQuery ? (p.includes('?') ? '&' : '?') + keepQuery : '') };
}

/**
 * Read the fragment the provider sends back, **before** the auth client consumes it.
 * Implicit-flow redirects put the session and any error in `#…`, and the client clears it.
 */
export function readOAuthRedirect(hash) {
  const raw = String(hash || '');
  const params = new URLSearchParams(raw.startsWith('#') ? raw.slice(1) : raw);
  const error = params.get('error') || null;
  return {
    hasSession: !!params.get('access_token'),
    isRecovery: params.get('type') === 'recovery',
    error,
    errorDescription: params.get('error_description'),
    /** The user closing the Google window is not a failure to report. */
    cancelled: error === 'access_denied' || /denied|cancell?ed/i.test(params.get('error_description') || ''),
  };
}

/**
 * @param {object} opts
 * @param {object} opts.auth   `{ signInWithOAuth({provider, redirectTo}) }`
 * @param {()=>string} [opts.origin]
 * @param {(entry)=>void} [opts.audit]
 */
export function createGoogleLogin(opts = {}) {
  const auth = opts.auth || {};
  const originOf = opts.origin || (() => (typeof location !== 'undefined' ? location.origin : ''));
  const audit = opts.audit || (() => {});

  return {
    buildRedirectTo, readOAuthRedirect,

    /**
     * Starts the redirect. The browser leaves the page, so there is no session to return:
     * anything the caller wants to survive must go in the URL, never in a variable.
     */
    async start({ path = '/', provider = 'google', keepQuery = '' } = {}) {
      if (!PROVIDERS.includes(provider)) return { ok: false, reason: 'provider' };
      const r = buildRedirectTo(originOf(), { path, keepQuery });
      if (!r.ok) return r;
      try {
        await auth.signInWithOAuth({ provider, redirectTo: r.url });
        return { ok: true, redirectTo: r.url, leaving: true };
      } catch (error) {
        return { ok: false, reason: 'start', error };
      }
    },

    /**
     * What to do with the fragment on the way back. `recovery` is **not** a sign-in:
     * a recovery link also carries a session, and treating it as one drops the user into
     * the dashboard without ever setting a password (`auth-password-recovery`).
     */
    handleRedirect(hash) {
      const info = readOAuthRedirect(hash);
      if (info.isRecovery) return { outcome: 'recovery', ...info };
      if (info.cancelled) return { outcome: 'cancelled', ...info };
      if (info.error) {
        audit({ action: 'denied', module: 'auth', label: `oauth:${info.error}` });
        return { outcome: 'error', ...info };
      }
      if (info.hasSession) return { outcome: 'session', ...info };
      return { outcome: 'none', ...info };
    },

    /**
     * A session is identity, not access. The caller must still resolve membership —
     * `auth-company-routing` — and a user with none is refused, by design.
     */
    async afterSession(session, decide) {
      if (!session?.user?.id) return { ok: false, reason: 'no_session' };
      const d = await decide(session.user.id);
      if (d.outcome === 'none') {
        audit({ action: 'denied', module: 'auth', targetId: session.user.email || session.user.id,
          label: 'oauth:no_workspace' });
        return { ok: false, reason: 'no_workspace', decision: d };
      }
      audit({ action: 'login', module: 'auth', targetId: session.user.email || session.user.id, label: 'google' });
      return { ok: true, decision: d };
    },

    messageKey: (reason) => ({
      origin: 'login.err.oauthOrigin', path: 'login.err.oauthOrigin',
      provider: 'login.err.oauthProvider', start: 'login.err.network',
      no_session: 'login.err.unknown', no_workspace: 'login.err.noWorkspace',
    })[reason] || 'login.err.unknown',
  };
}
