/**
 * data-audit-log — the append-only trail: what was written, when, by whom.
 *
 * Source: Company Work Dashboard v3.4-22 — `const AUDIT` (app.js L3991) and
 * `src/lib/supabase/audit.ts`.
 *
 * This is the **writer**; `setting-change-log` is the viewer. Three rules keep an audit
 * log worth having:
 *
 *   1. **Writing it must never fail the thing it records.** A trail that can block a save
 *      gets switched off the first time it misbehaves.
 *   2. **It must not carry secrets or payloads.** It is read by admins and exported; a
 *      token or a megabyte data URL in it is a leak and a cost.
 *   3. **Refusals are recorded too.** `denied` is the only trace that someone tried, and
 *      a run of them usually means a missing grant rather than an intrusion.
 */

export const ACTIONS = ['create', 'update', 'delete', 'stage', 'login', 'denied', 'import', 'restore'];
/** Values replaced before anything is written. Matched on the key, case-insensitively. */
export const SECRET_KEYS = [/token/i, /secret/i, /password/i, /api[-_]?key/i, /authorization/i, /credential/i];
export const REDACTED = '«redacted»';
/** Longer values are summarised: a brand logo data URL is megabytes. */
export const MAX_VALUE_CHARS = 200;
export const MAX_LABEL_CHARS = 120;

/** Replace secrets, summarise bulk, keep shape. Recursive, depth-bounded. */
export function sanitiseValue(value, depth = 0) {
  if (value == null) return value;
  if (typeof value === 'string') {
    if (/^data:[^;]+;base64,/i.test(value)) return `«${value.slice(5, value.indexOf(';')) || 'binary'} ${value.length}B»`;
    return value.length > MAX_VALUE_CHARS ? `${value.slice(0, MAX_VALUE_CHARS)}…(${value.length})` : value;
  }
  if (typeof value !== 'object') return value;
  if (depth >= 3) return '«…»';
  if (Array.isArray(value)) {
    return value.length > 20 ? `«${value.length} items»` : value.map((v) => sanitiseValue(v, depth + 1));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = SECRET_KEYS.some((re) => re.test(k)) ? (v ? REDACTED : '') : sanitiseValue(v, depth + 1);
  }
  return out;
}

/** Only the fields that moved — an entry that repeats both whole objects is unreadable. */
export function diffOnly(before, after) {
  const a = before && typeof before === 'object' && !Array.isArray(before) ? before : null;
  const b = after && typeof after === 'object' && !Array.isArray(after) ? after : null;
  if (!a || !b) return { before: sanitiseValue(before), after: sanitiseValue(after) };
  const outBefore = {}; const outAfter = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (JSON.stringify(a[k] ?? null) === JSON.stringify(b[k] ?? null)) continue;
    // Redaction is decided by the KEY, so it has to happen here: sanitiseValue only sees
    // the value once it is handed one, and `'ghp_x'` looks like any other string.
    const secret = SECRET_KEYS.some((re) => re.test(k));
    outBefore[k] = secret ? (a[k] ? REDACTED : a[k]) : sanitiseValue(a[k]);
    outAfter[k] = secret ? (b[k] ? REDACTED : b[k]) : sanitiseValue(b[k]);
  }
  return { before: outBefore, after: outAfter };
}

/**
 * @param {object} [opts]
 * @param {(rows)=>Promise<any>} [opts.write]   Batch insert.
 * @param {()=>object} [opts.scope]             `{ workspaceId, appKey }`
 * @param {()=>object} [opts.user]
 * @param {()=>string} [opts.now]
 * @param {number} [opts.batchSize] / [opts.flushMs] / [opts.maxBuffer]
 * @param {(error, rows)=>void} [opts.onDrop]
 */
export function createAuditLog(opts = {}) {
  const write = opts.write || (async () => {});
  const scopeOf = opts.scope || (() => ({}));
  const user = opts.user || (() => null);
  const nowIso = opts.now || (() => new Date().toISOString());
  const setTimer = opts.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer || ((h) => clearTimeout(h));
  const batchSize = opts.batchSize ?? 25;
  const flushMs = opts.flushMs ?? 2000;
  const maxBuffer = opts.maxBuffer ?? 500;
  const onDrop = opts.onDrop || (() => {});

  let buffer = [];
  let timer = null;
  let flushing = false;
  let dropped = 0;

  /** Build the row. Pure, and exported through `entry()` so it can be tested alone. */
  function entry(e = {}) {
    const scope = scopeOf() || {};
    const u = user() || {};
    const action = ACTIONS.includes(e.action) ? e.action : 'update';
    const { before, after } = ('before' in e || 'after' in e)
      ? diffOnly(e.before, e.after)
      : { before: undefined, after: undefined };
    const row = {
      workspaceId: scope.workspaceId, appKey: scope.appKey,
      at: e.at || nowIso(),
      actor: u.uid || u.id || null,
      // Denormalised: a deleted account must still read.
      actorName: u.name || u.id || '',
      action, module: e.module || '', targetId: e.targetId || '',
      label: e.label ? String(e.label).slice(0, MAX_LABEL_CHARS) : '',
    };
    if (before !== undefined) row.before = before;
    if (after !== undefined) row.after = after;
    return row;
  }

  const api = {
    ACTIONS, entry, sanitiseValue, diffOnly,
    get pending() { return buffer.length; },
    get droppedCount() { return dropped; },

    /**
     * Record something. Never throws, never returns a promise the caller must await:
     * the trail must not be in the way of the write it describes.
     */
    push(e) {
      try {
        buffer.push(entry(e));
        if (buffer.length > maxBuffer) {
          // The newest entries are the ones that matter; shed the oldest and say so.
          const shed = buffer.length - maxBuffer;
          buffer = buffer.slice(shed);
          dropped += shed;
          onDrop(new Error('audit buffer overflow'), shed);
        }
        if (buffer.length >= batchSize) { void api.flush(); }
        else if (timer == null) { timer = setTimer(() => { timer = null; void api.flush(); }, flushMs); }
      } catch { /* never let the trail break the caller */ }
      return buffer.length;
    },

    /** Shorthands for the two that are easy to forget. */
    denied: (module, targetId, label) => api.push({ action: 'denied', module, targetId, label }),
    login: (targetId) => api.push({ action: 'login', module: 'auth', targetId }),

    /** Send what is buffered. A failure keeps the rows for the next attempt. */
    async flush() {
      if (flushing || !buffer.length) return { ok: true, sent: 0 };
      flushing = true;
      if (timer != null) { clearTimer(timer); timer = null; }
      const rows = buffer;
      buffer = [];
      try {
        await write(rows);
        return { ok: true, sent: rows.length };
      } catch (error) {
        // Put them back at the FRONT so order is preserved.
        buffer = rows.concat(buffer);
        if (buffer.length > maxBuffer) {
          const shed = buffer.length - maxBuffer;
          buffer = buffer.slice(shed); dropped += shed;
        }
        onDrop(error, 0);
        return { ok: false, error, kept: buffer.length };
      } finally { flushing = false; }
    },

    /** Call on sign-out and on page hide — a buffered trail that never ships is no trail. */
    async close() { const r = await api.flush(); buffer = []; return r; },
  };

  return api;
}
