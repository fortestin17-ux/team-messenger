/**
 * data-realtime-sync — keeping a client current: realtime events, delta pulls, and the
 * reconnect in between.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/realtime.ts`,
 * `records.delta()`, the sync mode in `src/legacy/core.ts`, and `CONFIG.SYNC_MODE` /
 * `POLL_INTERVAL_MS`.
 *
 * Realtime is an **optimisation**, never the source of truth. Events are dropped on a
 * flaky connection, delivered twice, or arrive out of order; a socket can be open and
 * silently dead. So an event is only ever a *hint to re-read*, and the delta pull — which
 * is idempotent and ordered — is what actually moves the cursor.
 */

export const MODES = ['realtime', 'manual'];
export const DEFAULT_POLL_MS = 5000;
/** Coalesce a burst of events into one pull: a bulk assignment fires one per task. */
export const DEBOUNCE_MS = 250;
const BACKOFF_MS = [1000, 2000, 5000, 10000, 30000];

/**
 * @param {object} [opts]
 * @param {string[]} [opts.modules]
 * @param {(module, cursor)=>Promise<object>} opts.pull  `records.delta`
 * @param {(delta, module)=>void} [opts.apply]           Cache apply
 * @param {(handlers)=>()=>void} [opts.subscribe]        Realtime; returns unsubscribe
 * @param {()=>object} [opts.config]                     `SYNC_MODE`, `POLL_INTERVAL_MS`
 * @param {Storage} [opts.storage]                       Cursor persistence
 * @param {string} [opts.storageKey]                     MUST be company-scoped
 * @param {(state)=>void} [opts.onState]
 * @param {(fn,ms)=>any} [opts.setTimer] / [opts.clearTimer]
 */
export function createSync(opts = {}) {
  const modules = opts.modules || [];
  const pull = opts.pull || (async () => ({ created: [], updated: [], deleted: [], cursor: '' }));
  const apply = opts.apply || (() => {});
  const subscribe = opts.subscribe || null;
  const config = opts.config || (() => ({}));
  const storage = opts.storage || memoryStorage();
  const key = opts.storageKey || 'app:cursors';
  const onState = opts.onState || (() => {});
  const setTimer = opts.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer || ((h) => clearTimeout(h));
  const now = opts.now || (() => Date.now());

  let cursors = readCursors();
  let unsubscribe = null;
  let pollHandle = null;
  let debounceHandle = null;
  const dirty = new Set();
  let running = false;
  let inFlight = false;
  let status = 'idle';          // idle · live · polling · reconnecting · error
  let failures = 0;
  let lastAt = null;
  let lastError = null;

  function readCursors() {
    try { const v = JSON.parse(storage.getItem(key) || '{}'); return v && typeof v === 'object' ? v : {}; }
    catch { return {}; }
  }
  function saveCursors() { try { storage.setItem(key, JSON.stringify(cursors)); } catch { /* private mode */ } }
  function setStatus(next, error) {
    status = next; lastError = error || null;
    onState(api.state);
  }

  const mode = () => (MODES.includes(config().SYNC_MODE) ? config().SYNC_MODE : 'realtime');
  const pollMs = () => Math.max(1000, Number(config().POLL_INTERVAL_MS) || DEFAULT_POLL_MS);

  /** Pull the modules marked dirty. Never two at once: a second call waits its turn. */
  async function drain() {
    if (inFlight || !dirty.size) return { ok: true, skipped: true };
    inFlight = true;
    const wanted = [...dirty];
    dirty.clear();
    const results = [];
    try {
      for (const m of wanted) {
        try {
          const delta = await pull(m, cursors[m] || '');
          apply(delta, m);
          // The cursor moves ONLY after the delta has been applied. Moving it first and
          // then failing to apply loses those rows permanently.
          if (delta?.cursor) { cursors[m] = delta.cursor; }
          results.push({ module: m, ok: true,
            changed: (delta?.created?.length || 0) + (delta?.updated?.length || 0) + (delta?.deleted?.length || 0) });
        } catch (error) {
          dirty.add(m);                       // put it back; the next tick retries
          results.push({ module: m, ok: false, error });
        }
      }
      saveCursors();
      const failed = results.filter((r) => !r.ok);
      lastAt = new Date(now()).toISOString();
      if (failed.length) { failures += 1; setStatus('reconnecting', failed[0].error); }
      else { failures = 0; setStatus(mode() === 'realtime' && unsubscribe ? 'live' : 'polling'); }
      return { ok: failed.length === 0, results,
        changed: results.reduce((a, r) => a + (r.changed || 0), 0) };
    } finally { inFlight = false; }
  }

  /** Coalesce a burst of events into one pull. */
  function schedule(ms = DEBOUNCE_MS) {
    if (debounceHandle != null) clearTimer(debounceHandle);
    debounceHandle = setTimer(() => { debounceHandle = null; void drain(); }, ms);
  }

  function startPolling() {
    // `tick` returns its promise so a caller (and a test) can await a whole cycle,
    // including the scheduling of the next one.
    const tick = () => {
      if (!running) return Promise.resolve();
      for (const m of modules) dirty.add(m);
      return drain().finally(() => {
        if (!running) return;
        // Back off while failing, so a dead server is not hammered every 5 seconds.
        const wait = failures ? BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)] : pollMs();
        pollHandle = setTimer(tick, wait);
      });
    };
    return tick();
  }

  const api = {
    get state() {
      return { status, mode: mode(), failures, lastAt, pending: dirty.size, inFlight,
        cursors: { ...cursors }, error: lastError ? String(lastError.message || lastError) : null };
    },
    cursorOf: (m) => cursors[m] || '',
    /** Marking a module dirty is the ONLY thing an event does. */
    markDirty(m) { if (m) dirty.add(m); else for (const x of modules) dirty.add(x); return dirty.size; },

    start() {
      if (running) return api.state;
      running = true;
      if (mode() === 'realtime' && subscribe) {
        try {
          unsubscribe = subscribe({
            onChange: (m) => { api.markDirty(m); schedule(); },
            // A reconnect means events were missed: re-read everything, do not assume.
            onReconnect: () => { api.markDirty(); schedule(0); },
            onError: (error) => { setStatus('reconnecting', error); api.markDirty(); schedule(1000); },
          });
          setStatus('live');
        } catch (error) { unsubscribe = null; setStatus('error', error); }
      }
      // Polling runs in both modes: in realtime it is the safety net for a socket that is
      // open but silently dead.
      void startPolling();
      return api.state;
    },

    stop() {
      running = false;
      if (debounceHandle != null) { clearTimer(debounceHandle); debounceHandle = null; }
      if (pollHandle != null) { clearTimer(pollHandle); pollHandle = null; }
      try { unsubscribe?.(); } catch { /* already gone */ }
      unsubscribe = null;
      setStatus('idle');
      return api.state;
    },

    /** Manual "Sync all". Pulls every module, whatever the mode. */
    async syncAll() { api.markDirty(); return drain(); },
    /** Flush whatever is pending now, without waiting for the debounce. */
    flush() { if (debounceHandle != null) { clearTimer(debounceHandle); debounceHandle = null; } return drain(); },

    /** Start again from nothing — after a restore, or when a cursor is suspect. */
    resetCursors(m) {
      if (m) delete cursors[m]; else cursors = {};
      saveCursors();
      api.markDirty(m);
      return api.state;
    },

    /** Document visibility: a hidden tab should not poll, but must catch up on return. */
    onVisibility(hidden) {
      if (hidden) { if (pollHandle != null) { clearTimer(pollHandle); pollHandle = null; } return api.state; }
      if (running) { api.markDirty(); schedule(0); startPolling(); }
      return api.state;
    },
  };

  return api;
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) };
}
