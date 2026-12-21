/**
 * integration-webhook-connector — the outbound side: a cross-tab bus, an outbound webhook,
 * and the connector list that lets one dashboard talk to another.
 *
 * Source: Company Work Dashboard v3.4-22 — `const BUS` (app.js L3653),
 * `fireWebhook()`, `connAdd()`, `connSave()`, `connToggle()`, `connDel()`,
 * `CONFIG.CONNECTORS`, `CONFIG.WEBHOOK_URL`, `CONFIG.BUS_CHANNEL`.
 *
 * Three delivery routes for the same event, in order of cost:
 *   1. **BroadcastChannel** — other tabs of this browser. Free, instant, same-origin.
 *   2. **Webhook** — one configured URL. Fire-and-forget.
 *   3. **Connectors** — a list of other dashboards, each with its own URL, key and
 *      event filter.
 */

export const DEFAULT_CHANNEL = 'dashboard-bus';
export const DEFAULT_TIMEOUT_MS = 8000;
export const MAX_RETRIES = 2;
/** Events a connector may subscribe to. A connector with none receives everything. */
export const EVENT_TYPES = ['task:new', 'task:stage', 'task:comment', 'planner:new',
  'daily:save', 'assign:approved', 'config:updated', 'bus'];

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

/**
 * Same-origin, cross-DASHBOARD fan-out. Several dashboards from one origin (work,
 * recruitment, booking) hear each other's events for free, with no server and no
 * configuration.
 *
 * Messages carrying our OWN `appKey` are ignored — deliberately, and for two reasons:
 * this app already knows what it just did, and some platforms deliver a message back to
 * its sender, which would otherwise echo forever. Use your data layer's realtime channel
 * to keep two tabs of the SAME app in step (`data-realtime-sync`), not this.
 */
export function createBus({ channel = DEFAULT_CHANNEL, appKey = 'app', factory } = {}) {
  const make = factory || ((name) => (typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(name) : null));
  let ch = null;
  try { ch = make(channel); } catch { ch = null; }
  const handlers = new Map();

  if (ch) {
    ch.onmessage = (e) => {
      const { type, payload, app } = e?.data || {};
      // Our own app's messages are not for us — see the factory comment above.
      if (!type || app === appKey) return;
      for (const fn of handlers.get(type) || []) { try { fn(payload); } catch { /* one bad handler */ } }
    };
  }

  return {
    get available() { return !!ch; },
    emit(type, payload) {
      if (!ch) return false;
      try { ch.postMessage({ type, payload, app: appKey, at: Date.now() }); return true; }
      catch { return false; }
    },
    on(type, fn) {
      const list = handlers.get(type) || [];
      list.push(fn); handlers.set(type, list);
      return () => { const l = handlers.get(type) || []; const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); };
    },
    close() { try { ch?.close?.(); } catch { /* already closed */ } ch = null; },
  };
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   `WEBHOOK_URL`, `CONNECTORS`, `APP_KEY`, `APP_ID`
 * @param {typeof fetch} [opts.fetch]
 * @param {()=>string} [opts.company]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit]
 * @param {number} [opts.timeoutMs]
 */
export function createConnectors(opts = {}) {
  const config = opts.config || (() => ({}));
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const company = opts.company || (() => '');
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => false);
  const audit = opts.audit || (() => {});
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const nowIso = opts.now || (() => new Date().toISOString());

  const list = () => (Array.isArray(config().CONNECTORS) ? config().CONNECTORS : []);

  /** The envelope every target receives. Stable: targets parse it. */
  function envelope(module, action, data) {
    return { company: company(), app: config().APP_KEY || 'app', appId: config().APP_ID || '',
      module, action, data, at: nowIso() };
  }

  async function post(url, body, { key, timeout = timeoutMs, retries = MAX_RETRIES } = {}) {
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeout) : null;
      try {
        const res = await doFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
          body: JSON.stringify(body), signal: controller?.signal,
        });
        if (timer) clearTimeout(timer);
        if (res.ok) return { ok: true, status: res.status, attempts: attempt + 1 };
        // 4xx is the target saying "no": retrying cannot help and may duplicate.
        if (res.status >= 400 && res.status < 500 && res.status !== 429) {
          return { ok: false, reason: 'rejected', status: res.status, attempts: attempt + 1 };
        }
        if (attempt === retries) return { ok: false, reason: res.status === 429 ? 'rateLimited' : 'http', status: res.status, attempts: attempt + 1 };
      } catch (error) {
        if (timer) clearTimeout(timer);
        if (attempt === retries) {
          return { ok: false, reason: error?.name === 'AbortError' ? 'timeout' : 'network', error, attempts: attempt + 1 };
        }
      }
      await sleep(200 * (2 ** attempt));
    }
    return { ok: false, reason: 'unknown' };
  }

  const api = {
    EVENT_TYPES, envelope, list,

    validate(draft) {
      const errors = [];
      const name = String(draft?.name || '').trim();
      const url = String(draft?.url || '').trim();
      if (!name) errors.push({ field: 'name', code: 'required' });
      if (!url) errors.push({ field: 'url', code: 'required' });
      else {
        let parsed = null;
        try { parsed = new URL(url); } catch { /* invalid */ }
        if (!parsed) errors.push({ field: 'url', code: 'malformed' });
        // A key sent over http: is a key sent in clear text.
        else if (parsed.protocol !== 'https:' && !/^(localhost|127\.0\.0\.1)$/.test(parsed.hostname)) {
          errors.push({ field: 'url', code: 'insecure' });
        }
      }
      for (const e of draft?.events || []) {
        if (!EVENT_TYPES.includes(e)) { errors.push({ field: 'events', code: 'unknown', value: e }); break; }
      }
      return { ok: errors.length === 0, errors };
    },

    async add(draft) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const v = api.validate(draft);
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      const row = { id: `cn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: String(draft.name).trim(), url: String(draft.url).trim(),
        key: String(draft.key || ''), events: (draft.events || []).slice(),
        on: draft.on !== false, createdAt: nowIso() };
      const next = list().concat([row]);
      await save({ CONNECTORS: next });
      config().CONNECTORS = next;
      audit({ action: 'create', module: 'settings', targetId: `connector:${row.id}`, after: row.name });
      return { ok: true, connector: { ...row, key: row.key ? '•••' : '' } };
    },

    async update(id, patch) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const current = list().find((c) => c.id === id);
      if (!current) return { ok: false, reason: 'missing' };
      const merged = { ...current, ...patch, id: current.id };
      const v = api.validate(merged);
      if (!v.ok) return { ok: false, reason: 'invalid', errors: v.errors };
      const next = list().map((c) => (c.id === id ? merged : c));
      await save({ CONNECTORS: next });
      config().CONNECTORS = next;
      return { ok: true };
    },
    toggle: (id) => api.update(id, { on: !(list().find((c) => c.id === id) || {}).on }),

    async remove(id) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      if (!list().some((c) => c.id === id)) return { ok: false, reason: 'missing' };
      const next = list().filter((c) => c.id !== id);
      await save({ CONNECTORS: next });
      config().CONNECTORS = next;
      audit({ action: 'delete', module: 'settings', targetId: `connector:${id}` });
      return { ok: true };
    },

    /** Never render a stored key. */
    rows: () => list().map((c) => ({ id: c.id, name: c.name, url: c.url, on: c.on !== false,
      events: c.events || [], hasKey: !!c.key, lastAt: c.lastAt || null, lastOk: c.lastOk ?? null })),

    /** A connector with no event list receives everything. */
    targetsFor(type) {
      return list().filter((c) => c.on !== false && (!c.events?.length || c.events.includes(type)));
    },

    /** The single configured webhook. Fire-and-forget: a failure must not block a save. */
    async fireWebhook(module, action, data) {
      const url = String(config().WEBHOOK_URL || '').trim();
      if (!url) return { ok: false, reason: 'notConfigured' };
      return post(url, envelope(module, action, data), { retries: 0 });
    },

    /** Fan out to every subscribed connector. Results are reported, never thrown. */
    async dispatch(type, module, action, data) {
      const targets = api.targetsFor(type);
      if (!targets.length) return { ok: true, sent: 0, results: [] };
      const body = envelope(module, action, data);
      const results = await Promise.all(targets.map(async (c) => {
        const r = await post(c.url, { ...body, event: type }, { key: c.key });
        return { id: c.id, name: c.name, ...r };
      }));
      return { ok: results.every((r) => r.ok), sent: results.filter((r) => r.ok).length,
        failed: results.filter((r) => !r.ok), results };
    },

    /** A one-off ping, for the settings card. */
    async test(id) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const c = list().find((x) => x.id === id);
      if (!c) return { ok: false, reason: 'missing' };
      return post(c.url, { ...envelope('test', 'ping', { ok: true }), event: 'bus' }, { key: c.key, retries: 0 });
    },

    /** Strip keys before a snapshot leaves the app — see `data-backup-restore`. */
    sanitised: () => clone(list()).map((c) => ({ ...c, key: '' })),
  };

  return api;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
