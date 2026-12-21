/**
 * integration-gemini-ai — an admin-entered API key, sealed at rest, plus the call and the
 * health check.
 *
 * Source: Company Work Dashboard v3.4-22 — `const GEMINI` (app.js L4104): `seal()`,
 * `open()`, `_kek()`, `mask()`, `test()`, `call()`, `MODELS`, `ENDPOINT`.
 *
 * Read the honest version of what the sealing buys, in SKILL.md §2, before adopting it.
 * Briefly: the key is sealed with a key derived from values in the bundle, so it is not
 * lying in plaintext in a settings row that every admin tool and every backup copies —
 * but anyone who can run the app's JavaScript can unseal it. It is defence in depth, not
 * a secret store.
 */

export const MODELS = ['gemini-flash-latest', 'gemini-flash-lite-latest', 'gemini-pro-latest', 'gemini-3.6-flash'];
export const PRO_MODEL = 'gemini-pro-latest';
export const ENDPOINT = 'https://generativelanguage.googleapis.com/v1beta';
/** Marks a sealed value. A value without it is plaintext from before sealing existed. */
export const SEAL_PREFIX = 'gcm1:';
const PBKDF2_ITERATIONS = 150000;

const b64 = (buf) => { let s = ''; new Uint8Array(buf).forEach((b) => { s += String.fromCharCode(b); }); return btoa(s); };
const unb64 = (str) => { const raw = atob(str); const a = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i += 1) a[i] = raw.charCodeAt(i); return a; };

/**
 * AES-256-GCM sealing with a PBKDF2-derived key.
 *
 * @param {object} opts
 * @param {string} opts.appKey  Part of the salt — separates apps on one deployment.
 * @param {string} opts.salt    Part of the salt and of the key material.
 * @param {Crypto} [opts.crypto]
 */
export function createSealer({ appKey = 'work', salt = 'v1', crypto: c } = {}) {
  const subtle = () => {
    const g = c || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    if (!g?.subtle) throw new Error('WebCrypto is not available');
    return g;
  };

  async function kek() {
    const g = subtle();
    const enc = new TextEncoder();
    const material = await g.subtle.importKey('raw', enc.encode(`KEK/${salt}`), { name: 'PBKDF2' }, false, ['deriveKey']);
    return g.subtle.deriveKey(
      { name: 'PBKDF2', salt: enc.encode(`${appKey}/${salt}`), iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  return {
    async seal(plain) {
      if (!plain) return '';
      const g = subtle();
      const iv = g.getRandomValues(new Uint8Array(12));
      const ct = await g.subtle.encrypt({ name: 'AES-GCM', iv }, await kek(), new TextEncoder().encode(plain));
      return `${SEAL_PREFIX}${b64(iv)}:${b64(ct)}`;
    },
    async open(sealed) {
      const v = String(sealed || '');
      if (!v) return '';
      // Not sealed: a value stored before sealing existed. Returned as-is, deliberately,
      // so an upgrade does not lock an existing workspace out of its own key.
      if (!v.startsWith(SEAL_PREFIX)) return v;
      const parts = v.slice(SEAL_PREFIX.length).split(':');
      if (parts.length !== 2) return '';
      try {
        const g = subtle();
        const pt = await g.subtle.decrypt({ name: 'AES-GCM', iv: unb64(parts[0]) }, await kek(), unb64(parts[1]));
        return new TextDecoder().decode(pt);
      } catch { return ''; }      // wrong key, tampered value, or a different workspace
    },
    isSealed: (v) => String(v || '').startsWith(SEAL_PREFIX),
  };
}

/** First four and last four characters. Never render a stored key in full. */
export function maskKey(key) {
  const k = String(key || '');
  if (!k) return '';
  return k.length <= 10 ? `${k.slice(0, 2)}••••` : `${k.slice(0, 4)}••••${k.slice(-4)}`;
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   `GEMINI_API_KEY` (sealed), `GEMINI_MODEL`, `GEMINI_ON`, `GEMINI_HEALTH`
 * @param {object} [opts.sealer]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {typeof fetch} [opts.fetch]
 * @param {()=>boolean} [opts.canEdit]  Admin only: the key is a workspace secret.
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>number} [opts.timeMs]
 */
export function createGemini(opts = {}) {
  const config = opts.config || (() => ({}));
  const sealer = opts.sealer || createSealer({});
  const save = opts.save || (async () => {});
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const canEdit = opts.canEdit || (() => false);
  const audit = opts.audit || (() => {});
  const timeMs = opts.timeMs || (() => Date.now());

  const api = {
    MODELS, ENDPOINT,
    has: () => !!String(config().GEMINI_API_KEY || '').trim(),
    enabled: () => config().GEMINI_ON !== false,
    /** An unknown stored model falls back rather than 404-ing every call. */
    model: () => (MODELS.includes(config().GEMINI_MODEL) ? config().GEMINI_MODEL : MODELS[0]),
    health: () => (config().GEMINI_HEALTH && typeof config().GEMINI_HEALTH === 'object' ? config().GEMINI_HEALTH : null),

    key: () => sealer.open(config().GEMINI_API_KEY),
    async mask() { return maskKey(await api.key()); },

    async setKey(plain) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const value = String(plain || '').trim();
      const sealed = value ? await sealer.seal(value) : '';
      await save({ GEMINI_API_KEY: sealed });
      config().GEMINI_API_KEY = sealed;
      // The audit records that it changed, never the value — not even masked.
      audit({ action: 'update', module: 'settings', targetId: 'gemini-key', after: value ? 'set' : 'cleared' });
      return { ok: true, set: !!value };
    },
    async setModel(model) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      if (!MODELS.includes(model)) return { ok: false, reason: 'unknownModel' };
      await save({ GEMINI_MODEL: model });
      config().GEMINI_MODEL = model;
      return { ok: true, model };
    },
    async setEnabled(on) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      await save({ GEMINI_ON: !!on });
      config().GEMINI_ON = !!on;
      return { ok: true, on: !!on };
    },

    /** Cheap reachability check. Stores `{ok, ms, at}` so the card can show it later. */
    async test() {
      const k = await api.key();
      if (!k) return { ok: false, reason: 'noKey' };
      const t0 = timeMs();
      let res;
      try { res = await doFetch(`${ENDPOINT}/models?key=${encodeURIComponent(k)}`); }
      catch (error) { return api.recordHealth({ ok: false, reason: 'network', error: String(error?.message || error) }); }
      const ms = Math.round(timeMs() - t0);
      if (!res.ok) {
        const body = await safeText(res);
        return api.recordHealth({ ok: false, reason: res.status === 403 || res.status === 401 ? 'badKey' : 'http',
          status: res.status, message: body.slice(0, 180), ms });
      }
      return api.recordHealth({ ok: true, ms });
    },
    async recordHealth(result) {
      const health = { ok: !!result.ok, ms: result.ms ?? null, at: new Date(timeMs()).toISOString(),
        reason: result.reason || null, status: result.status || null, message: result.message || null };
      try { await save({ GEMINI_HEALTH: health }); config().GEMINI_HEALTH = health; } catch { /* best effort */ }
      return { ...result, health };
    },

    /**
     * One call. Failures are thrown upward with the provider's own message, never
     * swallowed into a plausible-looking fake answer.
     */
    async call(prompt, { model, json = false, maxOutputTokens = 65536, temperature = 0.35, signal } = {}) {
      if (!api.enabled()) return { ok: false, reason: 'disabled' };
      const k = await api.key();
      if (!k) return { ok: false, reason: 'noKey' };
      const m = MODELS.includes(model) ? model : api.model();
      const generationConfig = { temperature, maxOutputTokens };
      if (json) generationConfig.responseMimeType = 'application/json';
      let res;
      try {
        res = await doFetch(`${ENDPOINT}/models/${m}:generateContent?key=${encodeURIComponent(k)}`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
          body: JSON.stringify({ contents: [{ parts: [{ text: String(prompt) }] }], generationConfig }),
        });
      } catch (error) { return { ok: false, reason: 'network', error }; }
      const body = await safeJson(res);
      if (!res.ok) {
        return { ok: false, reason: res.status === 429 ? 'rateLimited' : 'http', status: res.status,
          message: body?.error?.message || `HTTP ${res.status}` };
      }
      const candidate = body?.candidates?.[0];
      const text = (candidate?.content?.parts || []).map((p) => p.text || '').join('');
      // A reply cut off mid-JSON throws a confusing syntax error at the parse site unless
      // the real cause is reported here.
      if (candidate?.finishReason === 'MAX_TOKENS') {
        return { ok: false, reason: 'truncated', text, model: m };
      }
      if (candidate?.finishReason === 'SAFETY') return { ok: false, reason: 'blocked', model: m };
      if (!text) return { ok: false, reason: 'empty', model: m };
      if (!json) return { ok: true, text, model: m };
      try { return { ok: true, text, json: JSON.parse(stripFence(text)), model: m }; }
      catch (error) { return { ok: false, reason: 'badJson', text, error, model: m }; }
    },
  };

  return api;
}

/** Models sometimes wrap JSON in a ``` fence despite `responseMimeType`. */
function stripFence(text) {
  const t = String(text || '').trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(t);
  return m ? m[1] : t;
}
async function safeText(res) { try { return await res.text(); } catch { return ''; } }
async function safeJson(res) { try { return await res.json(); } catch { return null; } }
