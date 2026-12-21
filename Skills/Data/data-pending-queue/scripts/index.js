/**
 * data-pending-queue — writes that could not reach the server, kept until they can.
 *
 * Source: Company Work Dashboard v3.4-22 — `const PENDING` (app.js L3751) and
 * `paintPending()`.
 *
 * The rule that keeps it small and safe: **only a network failure is retried.** A
 * conflict, a refusal or an invalid payload will fail identically forever, so the queue
 * drops it and the server's copy — already in the cache — wins. A queue that retries
 * everything grows without bound and keeps re-sending work the server has rejected.
 */

export const MAX_TRIES = 5;
/** Failure codes worth retrying. Everything else is permanent. */
export const RETRYABLE = new Set(['network', 'unknown', 'timeout', 'offline']);
export const ACTIONS = ['upsert', 'delete'];

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) };
};

/** Classify a thrown error. Anything unrecognised is treated as permanent, on purpose. */
export function classify(error) {
  const code = error?.code || error?.reason;
  if (typeof code === 'string') return RETRYABLE.has(code) ? 'retry' : 'drop';
  const message = String(error?.message || '');
  if (error instanceof TypeError || /failed to fetch|network|load failed|timeout|offline/i.test(message)) return 'retry';
  return 'drop';
}

/**
 * @param {object} [opts]
 * @param {Storage} [opts.storage]
 * @param {string} [opts.key]            MUST carry the company **and** the user — see §4.3.
 * @param {(module, record)=>Promise<any>} opts.upsert
 * @param {(module, id)=>Promise<any>} opts.remove
 * @param {()=>boolean} [opts.online]
 * @param {()=>boolean} [opts.signedIn]
 * @param {(state)=>void} [opts.onChange]
 * @param {number} [opts.maxTries] / [opts.maxBytes]
 */
export function createPendingQueue(opts = {}) {
  const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  const key = opts.key || 'app:pending';
  const upsert = opts.upsert || (async () => {});
  const remove = opts.remove || (async () => {});
  const online = opts.online || (() => true);
  const signedIn = opts.signedIn || (() => true);
  const onChange = opts.onChange || (() => {});
  const nowIso = opts.now || (() => new Date().toISOString());
  const maxTries = opts.maxTries ?? MAX_TRIES;
  const maxBytes = opts.maxBytes ?? 2 * 1024 * 1024;

  let rows = read();
  let flushing = false;

  function read() {
    try { const v = JSON.parse(storage.getItem(key) || '[]'); return Array.isArray(v) ? v : []; }
    catch { return []; }
  }
  function persist() {
    const payload = JSON.stringify(rows);
    if (payload.length > maxBytes) return { ok: false, reason: 'quota', bytes: payload.length };
    try { storage.setItem(key, payload); } catch (error) { return { ok: false, reason: 'quota', error }; }
    onChange(api.state);
    return { ok: true };
  }

  const idOf = (job) => (job.action === 'delete'
    ? (job.payload?.id ?? job.payload)
    : job.payload?.id);

  const api = {
    get rows() { return rows.map((r) => ({ ...r })); },
    get length() { return rows.length; },
    get state() { return { pending: rows.length, oldest: rows[0]?.at || null, flushing }; },

    /**
     * Queue a write. A later write to the same record **replaces** the earlier one:
     * what matters is the final state, not the keystrokes that got there.
     */
    add(module, action, payload) {
      if (!ACTIONS.includes(action)) return { ok: false, reason: 'unknownAction' };
      const id = action === 'delete' ? (payload?.id ?? payload) : payload?.id;
      if (!id) return { ok: false, reason: 'noId' };
      const i = rows.findIndex((r) => r.module === module && idOf(r) === id);
      const job = { module, action, payload, at: nowIso(), tries: 0 };
      const before = rows;
      if (i >= 0) rows = rows.map((r, n) => (n === i ? { ...job, at: r.at } : r));
      else rows = rows.concat([job]);
      const w = persist();
      if (!w.ok) { rows = before; return w; }
      return { ok: true, pending: rows.length, replaced: i >= 0 };
    },

    /**
     * Try everything once, in order. Order matters: a delete queued after an edit must
     * not be sent first. A retryable failure stays; anything else is dropped.
     */
    async flush() {
      if (flushing) return { ok: true, skipped: true };
      if (!rows.length) return { ok: true, sent: 0, kept: 0, dropped: 0 };
      if (!signedIn()) return { ok: false, reason: 'signedOut', kept: rows.length };
      if (!online()) return { ok: false, reason: 'offline', kept: rows.length };
      flushing = true;
      onChange(api.state);
      const keep = []; const dropped = [];
      let sent = 0;
      try {
        for (const job of rows) {
          try {
            if (job.action === 'delete') await remove(job.module, idOf(job));
            else await upsert(job.module, job.payload);
            sent += 1;
          } catch (error) {
            const tries = (job.tries || 0) + 1;
            if (classify(error) === 'retry' && tries < maxTries) keep.push({ ...job, tries, lastError: codeOf(error) });
            else dropped.push({ ...job, tries, reason: classify(error) === 'retry' ? 'tooManyTries' : 'permanent', error: codeOf(error) });
          }
        }
        rows = keep;
        persist();
        return { ok: keep.length === 0, sent, kept: keep.length, dropped: dropped.length, droppedJobs: dropped };
      } finally { flushing = false; onChange(api.state); }
    },

    /** Drop one job, or everything. The UI must be able to escape a stuck queue. */
    drop(module, id) {
      const before = rows.length;
      rows = rows.filter((r) => !(r.module === module && idOf(r) === id));
      persist();
      return before - rows.length;
    },
    clear() { const n = rows.length; rows = []; persist(); return n; },
    reload() { rows = read(); onChange(api.state); return api.state; },

    /** What the header pill shows. */
    label(t = (k, v) => `${k}:${JSON.stringify(v)}`, lastSyncAt) {
      const when = lastSyncAt ? t('topbar.lastSync', { t: lastSyncAt }) : t('topbar.lastSync', { t: '-' });
      return rows.length ? `${when} · ${t('topbar.pending', { n: rows.length })}` : when;
    },
  };

  return api;
}

function codeOf(error) { return error?.code || error?.reason || String(error?.message || error).slice(0, 80); }
