/**
 * integration-cloudflare-kv — snapshot into a Cloudflare KV key, plus the token check and
 * a Worker health ping.
 *
 * Source: Company Work Dashboard v3.4-22 — `const CLOUDFLARE` (app.js L4039):
 * `ok()`, `verify()`, `workerPing()`, `kvPut()`, and `snapshot()`.
 *
 * KV is the opposite trade from a git repo (`integration-github-backup`): no history, no
 * diff, one value per key — but a single read from anywhere in the world in milliseconds.
 * Use it for "the current state", not for "every state".
 */

export const API = 'https://api.cloudflare.com/client/v4';
/** KV refuses a value above 25 MiB. */
export const MAX_VALUE_BYTES = 25 * 1024 * 1024;
export const DEFAULT_KEY = 'dashboard-snapshot';

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]  `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `CF_KV_NAMESPACE`, `CF_WORKER_URL`, `CF_PAGES_PROJECT`
 * @param {typeof fetch} [opts.fetch]
 * @param {()=>object} [opts.snapshot]
 * @param {()=>string} [opts.workerAuth]  Bearer for the Worker ping — NOT the CF token.
 * @param {()=>boolean} [opts.canUse]
 * @param {()=>number} [opts.timeMs]
 */
export function createCloudflareKv(opts = {}) {
  const config = opts.config || (() => ({}));
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const snapshotOf = opts.snapshot || (() => ({}));
  const workerAuth = opts.workerAuth || (() => '');
  const canUse = opts.canUse || (() => false);
  const audit = opts.audit || (() => {});
  const timeMs = opts.timeMs || (() => Date.now());

  const cfg = () => {
    const c = config();
    return { account: String(c.CF_ACCOUNT_ID || '').trim(), token: String(c.CF_API_TOKEN || '').trim(),
      namespace: String(c.CF_KV_NAMESPACE || '').trim(),
      worker: String(c.CF_WORKER_URL || '').trim().replace(/\/+$/, ''),
      pages: String(c.CF_PAGES_PROJECT || '').trim() };
  };

  /** Cloudflare answers 200 with `success:false`, so the HTTP status alone is not enough. */
  async function call(path, init = {}) {
    const { token } = cfg();
    let res;
    try {
      res = await doFetch(API + path, { ...init,
        headers: { Authorization: `Bearer ${token}`, ...(init.headers || {}) } });
    } catch (error) { return { ok: false, reason: 'network', error }; }
    const body = await safeJson(res);
    const failed = !res.ok || (body && body.success === false);
    if (!failed) return { ok: true, body, status: res.status };
    const first = (body?.errors || [])[0] || {};
    return { ok: false, status: res.status, code: first.code ?? null,
      reason: classify(res.status, first.code), message: first.message || `HTTP ${res.status}` };
  }

  const api = {
    configured() {
      const c = cfg();
      const missing = ['account', 'token', 'namespace'].filter((k) => !c[k]);
      return { ok: missing.length === 0, missing };
    },

    /** Is the token valid, and is it still active? An expired token verifies as inactive. */
    async verify() {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      if (!cfg().token) return { ok: false, reason: 'incomplete', missing: ['token'] };
      const r = await call('/user/tokens/verify');
      if (!r.ok) return r;
      const status = r.body?.result?.status || 'unknown';
      return { ok: status === 'active', status, reason: status === 'active' ? null : 'tokenInactive',
        expiresOn: r.body?.result?.expires_on || null };
    },

    /** Write the snapshot. One key, overwritten; KV has no history. */
    async put({ key = DEFAULT_KEY, ttlSeconds } = {}) {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { account, namespace } = cfg();
      const text = JSON.stringify(snapshotOf());
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_VALUE_BYTES) return { ok: false, reason: 'tooLarge', bytes, max: MAX_VALUE_BYTES };
      const query = ttlSeconds ? `?expiration_ttl=${Math.max(60, Math.round(ttlSeconds))}` : '';
      const r = await call(`/accounts/${enc(account)}/storage/kv/namespaces/${enc(namespace)}/values/${enc(key)}${query}`,
        { method: 'PUT', headers: { 'Content-Type': 'text/plain' }, body: text });
      if (!r.ok) return r;
      audit({ action: 'update', module: 'settings', targetId: 'cloudflare-kv',
        after: `put ${bytes} bytes to ${namespace}/${key}` });
      return { ok: true, bytes, key };
    },

    /** Read it back. Returns `notFound` rather than an empty document. */
    async get({ key = DEFAULT_KEY } = {}) {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { account, namespace, token } = cfg();
      let res;
      try {
        res = await doFetch(`${API}/accounts/${enc(account)}/storage/kv/namespaces/${enc(namespace)}/values/${enc(key)}`,
          { headers: { Authorization: `Bearer ${token}` } });
      } catch (error) { return { ok: false, reason: 'network', error }; }
      if (res.status === 404) return { ok: false, reason: 'notFound', key };
      if (!res.ok) return { ok: false, status: res.status, reason: classify(res.status) };
      // This endpoint returns the raw value, not the usual envelope.
      const text = await safeText(res);
      try { return { ok: true, data: JSON.parse(text), bytes: text.length, key }; }
      catch (error) { return { ok: false, reason: 'badJson', error, key }; }
    },

    async remove({ key = DEFAULT_KEY } = {}) {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { account, namespace } = cfg();
      const r = await call(`/accounts/${enc(account)}/storage/kv/namespaces/${enc(namespace)}/values/${enc(key)}`,
        { method: 'DELETE' });
      return r.ok ? { ok: true, key } : r;
    },

    /**
     * Ping a Worker's `/health`. Deliberately authorised with the **app's** token, not the
     * Cloudflare API token — sending an account-wide token to a Worker would hand it the
     * keys to the account.
     */
    async pingWorker() {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const { worker } = cfg();
      if (!worker) return { ok: false, reason: 'incomplete', missing: ['worker'] };
      const t0 = timeMs();
      let res;
      try {
        const auth = workerAuth();
        res = await doFetch(`${worker}/health`, { headers: auth ? { Authorization: `Bearer ${auth}` } : {} });
      } catch (error) { return { ok: false, reason: 'network', error }; }
      const ms = Math.round(timeMs() - t0);
      if (!res.ok) return { ok: false, reason: res.status === 401 || res.status === 403 ? 'workerAuth' : 'http', status: res.status, ms };
      return { ok: true, ms };
    },

    pagesUrl() {
      const { pages } = cfg();
      return pages ? `https://${pages}.pages.dev` : '';
    },
  };

  return api;
}

function classify(status, code) {
  if (status === 401 || code === 10000) return 'badToken';
  if (status === 403) return 'forbiddenByCloudflare';
  if (status === 404) return 'notFound';
  if (status === 429) return 'rateLimited';
  return 'http';
}
const enc = encodeURIComponent;
async function safeJson(res) { try { return await res.json(); } catch { return null; } }
async function safeText(res) { try { return await res.text(); } catch { return ''; } }
