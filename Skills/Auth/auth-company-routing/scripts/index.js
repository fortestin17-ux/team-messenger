/**
 * auth-company-routing — one deployment, one domain, several companies at `/c/{slug}`.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/env.ts`
 * (`companySlugFromPath`, `companyPath`, `companyUrl`, `showCanonicalCompanyPath`),
 * `LegacyCore.init` / `signIn` in `src/legacy/core.ts`, and the `/select-company`
 * screen in `src/main.ts`.
 *
 * The rule the whole design rests on:
 *
 *   **The slug is a request, never an authorisation.**
 *
 * The path says which company the browser would like. The server answers only with a
 * company this user is an *active member* of, and every row is re-checked by RLS
 * afterwards. Typing another company's slug gets you a redirect, not their data.
 */

export const COMPANY_ROUTE_PREFIX = '/c';
export const SELECT_COMPANY_PATH = '/select-company';
/** Matches the database CHECK on `workspaces.slug`. */
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const COMPANY_PATH_RE = /^\/c\/([^/]+)(?:\/.*)?$/;

/** Lower-cased, validated, or `null`. Case is normalised so `/c/Messengertour` works. */
export function readSlug(value) {
  const slug = String(value ?? '').trim().toLowerCase();
  return SLUG_RE.test(slug) ? slug : null;
}

/** The company named by `/c/<slug>`, or `null` for root, `/select-company` and junk. */
export function companySlugFromPath(pathname) {
  let raw;
  try { raw = decodeURIComponent(String(pathname ?? '')); } catch { return null; }
  const m = COMPANY_PATH_RE.exec(raw);
  return m ? readSlug(m[1]) : null;
}

export const companyPath = (slug) => { const s = readSlug(slug); return s ? `${COMPANY_ROUTE_PREFIX}/${s}` : '/'; };
export const companyUrl = (slug, origin) => `${origin || ''}${companyPath(slug)}`;

/**
 * Anything that belongs to ONE company gets a company-scoped storage key. Pure UI
 * preferences (theme, language, layout) deliberately do not — see SKILL.md §4.
 */
export const scopedKey = (key, workspaceId) => `${key}:${workspaceId || 'none'}`;

/** Keys that MUST be company-scoped. Copied from the source's `LSC()` call sites. */
export const COMPANY_SCOPED_KEYS = ['pending', 'cmtSeen', 'ntSeen', 'ntDropped', 'noticeSoundAt', 'lastSyncAt', 'taskBackups'];
/** Keys that stay shared across companies, on purpose. */
export const SHARED_KEYS = ['theme', 'palette', 'lang', 'layoutMode', 'sidebarCollapsed'];

/**
 * @param {object} opts
 * @param {(userId, appKey, slug)=>Promise<object|null>} opts.resolveWorkspace
 *        Returns the workspace ONLY when the user is an active member. Never trusts the slug.
 * @param {(userId)=>Promise<object[]>} opts.listMyWorkspaces
 * @param {string} [opts.appKey='work']
 */
export function createCompanyRouter(opts = {}) {
  const resolveWorkspace = opts.resolveWorkspace || (async () => null);
  const listMyWorkspaces = opts.listMyWorkspaces || (async () => []);
  const appKey = opts.appKey || 'work';

  /**
   * The 0 / 1 / many decision, used identically on boot and after sign-in.
   *
   * @returns {Promise<{outcome:'ready'|'redirect'|'choose'|'none', …}>}
   */
  async function decide(userId, pathname) {
    const slug = companySlugFromPath(pathname);

    // A valid slug the user actually belongs to: nothing else to do.
    if (slug) {
      const ctx = await resolveWorkspace(userId, appKey, slug);
      if (ctx) return { outcome: 'ready', slug, workspace: ctx, canonical: companyPath(slug) };
    }

    // No slug, a slug they do not belong to, or junk: fall back to membership.
    const companies = await listMyWorkspaces(userId);
    if (!companies.length) return { outcome: 'none', reason: 'no_workspace', companies: [] };

    if (companies.length === 1) {
      const only = companies[0];
      // Already there and still refused? Then membership is inactive, not a wrong path.
      if (slug && slug === only.slug) return { outcome: 'none', reason: 'no_workspace', companies };
      return { outcome: 'redirect', slug: only.slug, path: companyPath(only.slug), companies };
    }

    return { outcome: 'choose', path: SELECT_COMPANY_PATH, companies };
  }

  return {
    decide,
    appKey,
    slugOf: companySlugFromPath,
    pathOf: companyPath,
    urlOf: companyUrl,

    /** Links for the `/select-company` screen. */
    chooserLinks: (companies, origin) => (companies || []).map((c) => ({
      slug: c.slug, name: c.name || c.slug, path: companyPath(c.slug), url: companyUrl(c.slug, origin),
    })),

    /** Put the canonical path in the address bar without reloading. */
    canonicalise(location, history) {
      const slug = companySlugFromPath(location?.pathname);
      if (!slug || !history?.replaceState) return null;
      const path = companyPath(slug);
      if (location.pathname === path) return null;
      history.replaceState(history.state, '', path + (location.search || '') + (location.hash || ''));
      return path;
    },

    /**
     * Switching company is a full page load at the new path — not a client-side route.
     * Cache, Realtime subscriptions, pending queue and settings all restart from scratch,
     * which is the only way to be sure nothing of company A survives into company B.
     */
    switchTo(slug, location) {
      const path = companyPath(slug);
      if (path === '/') return { ok: false, reason: 'badSlug' };
      if (location?.assign) location.assign(path); else if (location) location.href = path;
      return { ok: true, path, reload: true };
    },

    scopedKey,
    /** Audit a key list: anything company-specific that is not scoped is a leak. */
    checkKeys(keys) {
      const unscoped = (keys || []).filter((k) => COMPANY_SCOPED_KEYS.some((c) => k === c || k.endsWith(`:${c}`)) === false
        && COMPANY_SCOPED_KEYS.includes(k.split(':')[0]));
      return { unscoped, shared: (keys || []).filter((k) => SHARED_KEYS.includes(k.split(':').pop())) };
    },
  };
}
