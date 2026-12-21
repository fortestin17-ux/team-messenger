/**
 * data-client-errors — best-effort reporting of errors that happen in the browser.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/clientErrors.ts` and the
 * global handlers in `src/main.ts`, which cap reporting at 20 per page load and only
 * start **after** the workspace has resolved.
 *
 * "Best effort" is the whole specification: a reporter that can fail the app, flood the
 * table, or report before it knows where to write is worse than no reporter at all.
 */

/** Per page load. Past this, errors are counted, not sent. */
export const MAX_PER_LOAD = 20;
/** Identical errors within this window are one report with a count. */
export const DEDUPE_WINDOW_MS = 60000;
/** Noise from extensions, cancelled requests and cross-origin scripts. */
export const IGNORED = [
  /ResizeObserver loop/i,
  /^Script error\.?$/i,                 // cross-origin, no detail — nothing to act on
  /Non-Error promise rejection captured/i,
  /AbortError|The operation was aborted/i,
  /Extension context invalidated|chrome-extension:|moz-extension:/i,
  /Load failed$/i,                      // a navigation that cancelled an in-flight fetch
];

// The value may itself be prefixed with `Bearer `, so that has to be consumed too —
// otherwise `Authorization: Bearer <token>` redacts the word "Bearer" and leaks the token.
const SECRET_RE = /(token|secret|password|api[-_]?key|authorization)[=:"'\s]+(?:bearer\s+)?[^\s&"']{6,}/gi;
/** A bare `Bearer <token>` with no key in front of it. */
const BEARER_RE = /\bbearer\s+[A-Za-z0-9._~+/-]{8,}=*/gi;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g;

/** Strip credentials and addresses before anything leaves the browser. */
export function scrub(text, { keepEmails = false } = {}) {
  let out = String(text ?? '');
  out = out.replace(SECRET_RE, (m) => `${m.split(/[=:"'\s]/)[0]}=«redacted»`);
  out = out.replace(BEARER_RE, 'Bearer «redacted»');
  if (!keepEmails) out = out.replace(EMAIL_RE, '«email»');
  return out;
}

/** A stable key for the same fault: message plus the first frame, with noise removed. */
export function fingerprint(message, stack) {
  const msg = String(message || '').replace(/\d+/g, '#').slice(0, 160);
  const frame = String(stack || '').split('\n')[1] || '';
  const file = (frame.match(/([\w.-]+\.(?:js|mjs|ts|tsx)):(\d+)/) || [])[0] || '';
  return `${msg}|${file}`;
}

export function normalise(input) {
  if (input instanceof Error) return { message: input.message, stack: input.stack, name: input.name };
  if (typeof input === 'string') return { message: input, stack: '', name: 'Error' };
  if (input && typeof input === 'object') {
    return { message: input.message || String(input.reason || 'Unknown error'),
      stack: input.stack || '', name: input.name || 'Error' };
  }
  return { message: String(input), stack: '', name: 'Error' };
}

/**
 * @param {object} [opts]
 * @param {(rows)=>Promise<any>} [opts.write]
 * @param {()=>object} [opts.scope]     `{ workspaceId, appKey }` — falsy = do not report yet
 * @param {()=>object} [opts.user]
 * @param {()=>object} [opts.context]   version, route, language…
 * @param {number} [opts.max] / [opts.dedupeMs]
 */
export function createErrorReporter(opts = {}) {
  const write = opts.write || (async () => {});
  const scopeOf = opts.scope || (() => null);
  const user = opts.user || (() => null);
  const contextOf = opts.context || (() => ({}));
  const nowMs = opts.now || (() => Date.now());
  const max = opts.max ?? MAX_PER_LOAD;
  const dedupeMs = opts.dedupeMs ?? DEDUPE_WINDOW_MS;
  const ignored = opts.ignored || IGNORED;

  let sent = 0;
  let suppressed = 0;
  let reporting = false;                 // re-entrancy guard — see §4.1
  const seen = new Map();                // fingerprint -> { at, count }

  function ignorable(message) {
    const m = String(message || '');
    return ignored.some((re) => re.test(m));
  }

  const api = {
    get stats() { return { sent, suppressed, distinct: seen.size, capped: sent >= max }; },

    /**
     * Report one error. Always resolves; never throws, whatever happens.
     * Returns why it was not sent, which is what makes this testable.
     */
    async report(input, extra = {}) {
      if (reporting) return { ok: false, reason: 'reentrant' };
      const e = normalise(input);
      if (ignorable(e.message)) { suppressed += 1; return { ok: false, reason: 'ignored' }; }
      // Reporting before the workspace resolves would write to the wrong scope, or fail.
      const scope = scopeOf();
      if (!scope?.workspaceId) { suppressed += 1; return { ok: false, reason: 'noScope' }; }
      if (sent >= max) { suppressed += 1; return { ok: false, reason: 'capped', max }; }

      const key = fingerprint(e.message, e.stack);
      const prev = seen.get(key);
      const at = nowMs();
      if (prev && at - prev.at < dedupeMs) {
        prev.count += 1; suppressed += 1;
        return { ok: false, reason: 'duplicate', count: prev.count };
      }
      seen.set(key, { at, count: (prev?.count || 0) + 1 });

      const ctx = contextOf() || {};
      const row = {
        workspaceId: scope.workspaceId, appKey: scope.appKey,
        at: new Date(at).toISOString(),
        actor: user()?.uid || user()?.id || null,
        name: e.name,
        message: scrub(e.message).slice(0, 500),
        stack: scrub(e.stack).slice(0, 4000),
        fingerprint: key,
        url: scrub(ctx.url || '', { keepEmails: true }).slice(0, 300),
        route: ctx.route || '', version: ctx.version || '',
        language: ctx.language || '', userAgent: String(ctx.userAgent || '').slice(0, 300),
        ...extra,
      };

      reporting = true;
      try {
        await write([row]);
        sent += 1;
        return { ok: true, row };
      } catch (error) {
        // A reporter that reports its own failure loops until the tab dies.
        suppressed += 1;
        return { ok: false, reason: 'writeFailed', error };
      } finally { reporting = false; }
    },

    /** Install global handlers. Returns its own uninstall. */
    install(target) {
      const t = target || (typeof window !== 'undefined' ? window : null);
      if (!t?.addEventListener) return () => {};
      const onError = (ev) => {
        void api.report(ev?.error || ev?.message || 'Unknown error',
          { source: 'window.onerror', line: ev?.lineno, column: ev?.colno });
      };
      const onRejection = (ev) => {
        void api.report(ev?.reason ?? 'Unhandled rejection', { source: 'unhandledrejection' });
      };
      t.addEventListener('error', onError);
      t.addEventListener('unhandledrejection', onRejection);
      return () => {
        t.removeEventListener('error', onError);
        t.removeEventListener('unhandledrejection', onRejection);
      };
    },

    reset() { sent = 0; suppressed = 0; seen.clear(); },
  };

  return api;
}
