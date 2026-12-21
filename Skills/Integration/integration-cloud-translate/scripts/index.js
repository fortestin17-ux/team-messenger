/**
 * integration-cloud-translate — translate *content* (task titles, comments, categories)
 * on demand, one language at a time, and cache it on the record.
 *
 * Source: Company Work Dashboard v3.4-22 — `const TRANSLATE` (app.js L4235),
 * `taskI18n()`, `lazyTranslateTask()`, `lazyTranslateComment()`, `eagerTranslate*()`,
 * `lazyTrSchedule()`/`lazyTrPump()`, `trSweep()`, `activeLangs()`,
 * `translateCategoryAsync()`, `translateReportProjectAsync()`.
 *
 * The product ships eleven languages. Translating every task into all eleven on save
 * would mean 11 API calls per write for languages nobody opens. Instead:
 *
 *   · the original is stored with the language it was written in (`lang`);
 *   · viewing in that language costs nothing;
 *   · viewing in another language shows the original **now** and translates in the
 *     background, caching the result on the record for everyone;
 *   · only the language actually being viewed is ever requested.
 */

/** Separate from `platform-i18n-engine`: that translates the UI, this translates data. */
export const ENDPOINT = 'https://translation.googleapis.com/language/translate/v2';
/** Cloud Translation's codes differ from the app's for a few languages. */
export const API_CODE = { yue: 'zh-TW', zh: 'zh-CN', pa: 'pa', tl: 'fil', el: 'el', hi: 'hi', ar: 'ar' };
export const toApiCode = (lang) => API_CODE[lang] || lang;

/** Read a field in the viewed language: original → cache → any cached → original. */
export function readField(record, field, lang, { fallbackOrder = [] } = {}) {
  if (!record) return '';
  // Written in this language: no cache lookup, no fallback, no request.
  if (record.lang && record.lang === lang) return record[field] || '';
  const box = record.i18n;
  const hit = box && box[lang] && box[lang][field];
  if (hit) return hit;
  if (box) {
    for (const l of fallbackOrder) { const v = box[l] && box[l][field]; if (v) return v; }
  }
  return record[field] || '';
}

export const hasTranslation = (record, field, lang) =>
  !!(record?.lang === lang || (record?.i18n && record.i18n[lang] && record.i18n[lang][field]));

/** Merge a translation into the record's cache. Returns a copy. */
export function cacheInto(record, lang, fields) {
  const box = { ...(record?.i18n || {}) };
  box[lang] = { ...(box[lang] || {}), ...fields };
  return { ...record, i18n: box };
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]    `TRANSLATE_API_KEY` (sealed), `TRANSLATE_ON`, `TRANSLATE_HEALTH`
 * @param {object} [opts.sealer]        Reuses the AES-GCM sealer — see `integration-gemini-ai`.
 * @param {typeof fetch} [opts.fetch]
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit]
 * @param {number} [opts.batchSize]     Strings per request.
 * @param {number} [opts.concurrency]   In-flight requests.
 */
export function createTranslator(opts = {}) {
  const config = opts.config || (() => ({}));
  const sealer = opts.sealer || { open: async (v) => v, seal: async (v) => v };
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => false);
  const audit = opts.audit || (() => {});
  const timeMs = opts.timeMs || (() => Date.now());
  const batchSize = opts.batchSize ?? 32;
  const concurrency = opts.concurrency ?? 1;

  /** One in-flight promise per (text, lang): the same title on 20 rows is one request. */
  const inflight = new Map();
  const queue = [];
  let running = 0;

  const api = {
    enabled: () => config().TRANSLATE_ON !== false,
    key: () => sealer.open(config().TRANSLATE_API_KEY),
    has: async () => !!(await api.key()),
    health: () => config().TRANSLATE_HEALTH || null,
    readField, hasTranslation, cacheInto, toApiCode,

    async setKey(plain) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const value = String(plain || '').trim();
      const sealed = value ? await sealer.seal(value) : '';
      await save({ TRANSLATE_API_KEY: sealed });
      config().TRANSLATE_API_KEY = sealed;
      audit({ action: 'update', module: 'settings', targetId: 'translate-key', after: value ? 'set' : 'cleared' });
      return { ok: true, set: !!value };
    },
    async setEnabled(on) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      await save({ TRANSLATE_ON: !!on });
      config().TRANSLATE_ON = !!on;
      return { ok: true, on: !!on };
    },

    /** Translate strings. Batched, deduplicated, and never partially applied. */
    async translate(texts, target, { source } = {}) {
      if (!api.enabled()) return { ok: false, reason: 'disabled' };
      const key = await api.key();
      if (!key) return { ok: false, reason: 'noKey' };
      const list = (Array.isArray(texts) ? texts : [texts]).map((t) => String(t ?? ''));
      const nonEmpty = list.filter((t) => t.trim());
      if (!nonEmpty.length) return { ok: true, texts: list };

      const out = new Map();
      for (let i = 0; i < nonEmpty.length; i += batchSize) {
        const slice = nonEmpty.slice(i, i + batchSize);
        let res;
        const t0 = timeMs();
        try {
          res = await doFetch(`${ENDPOINT}?key=${encodeURIComponent(key)}`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ q: slice, target: toApiCode(target),
              ...(source ? { source: toApiCode(source) } : {}), format: 'text' }),
          });
        } catch (error) { return api.recordHealth({ ok: false, reason: 'network', error: String(error?.message || error) }); }
        const body = await safeJson(res);
        if (!res.ok) {
          return api.recordHealth({ ok: false,
            reason: res.status === 403 || res.status === 400 ? 'badKey' : (res.status === 429 ? 'rateLimited' : 'http'),
            status: res.status, message: body?.error?.message || `HTTP ${res.status}`,
            ms: Math.round(timeMs() - t0) });
        }
        const got = (body?.data?.translations || []).map((x) => x.translatedText);
        // A short reply would silently shift every later string onto the wrong source.
        if (got.length !== slice.length) return { ok: false, reason: 'shortReply', expected: slice.length, got: got.length };
        slice.forEach((text, n) => out.set(text, got[n]));
      }
      await api.recordHealth({ ok: true, ms: 0 });
      return { ok: true, texts: list.map((t) => (t.trim() ? out.get(t) ?? t : t)) };
    },

    /** Deduplicated single-string translate — the per-row path. */
    async one(text, target, options) {
      const cacheKey = `${target}\u0000${text}`;
      if (inflight.has(cacheKey)) return inflight.get(cacheKey);
      const p = api.translate([text], target, options)
        .then((r) => (r.ok ? { ok: true, text: r.texts[0] } : r))
        .finally(() => inflight.delete(cacheKey));
      inflight.set(cacheKey, p);
      return p;
    },

    /**
     * Queue a record for background translation into ONE language, then persist the
     * cache. Returns a promise that settles when this item has been handled.
     */
    lazy(record, fields, target, { persist } = {}) {
      return new Promise((resolve) => {
        queue.push({ record, fields, target, persist, resolve });
        pump();
      });
    },
    pending: () => queue.length + running,

    /** Which languages are worth translating into: the ones people actually view. */
    activeLanguages(viewedLangs, sourceLang) {
      return [...new Set((viewedLangs || []).filter((l) => l && l !== sourceLang))];
    },

    /** Fill gaps for a list of records, one language, bounded. */
    async sweep(records, fields, target, { limit = 20, persist } = {}) {
      const todo = (records || []).filter((r) => fields.some((f) => !hasTranslation(r, f, target) && r[f]));
      const slice = todo.slice(0, limit);
      const results = [];
      for (const r of slice) results.push(await api.lazy(r, fields, target, { persist }));
      return { translated: results.filter((x) => x.ok).length, remaining: todo.length - slice.length };
    },

    async recordHealth(result) {
      const health = { ok: !!result.ok, ms: result.ms ?? null, at: new Date(timeMs()).toISOString(),
        reason: result.reason || null, status: result.status || null, message: result.message || null };
      try { await save({ TRANSLATE_HEALTH: health }); config().TRANSLATE_HEALTH = health; } catch { /* best effort */ }
      return { ...result, health };
    },
  };

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift();
      running += 1;
      handle(job).then((r) => { running -= 1; job.resolve(r); pump(); });
    }
  }

  async function handle({ record, fields, target, persist }) {
    const need = fields.filter((f) => record[f] && !hasTranslation(record, f, target));
    if (!need.length) return { ok: true, skipped: true };
    const r = await api.translate(need.map((f) => record[f]), target, { source: record.lang });
    if (!r.ok) return r;
    const patch = {};
    need.forEach((f, i) => { patch[f] = r.texts[i]; });
    const next = cacheInto(record, target, patch);
    if (persist) { try { await persist(next); } catch (error) { return { ok: false, reason: 'persist', error }; } }
    return { ok: true, record: next, fields: patch };
  }

  return api;
}

async function safeJson(res) { try { return await res.json(); } catch { return null; } }
