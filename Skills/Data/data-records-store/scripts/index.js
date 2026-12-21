/**
 * data-records-store — one JSONB table for every module, with revisions, soft deletes and
 * delta reads.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/records.ts`
 * (`list`, `get`, `delta`, `upsert`, `remove`, `importRows`, `purgeDemo`, `resetAll`)
 * and migration `…_core.sql`.
 *
 * Seven modules, one table:
 *
 *     records(workspace_id, app_key, module, id)  →  data jsonb, rev, deleted, timestamps
 *
 * One schema, one set of RLS policies, one sync path, one backup. Adding a module is a
 * new value in a column, not a migration. The costs are real and listed in SKILL.md §2.
 */

export const PAGE_SIZE = 1000;
/**
 * Re-read a few seconds before the cursor. Rows committed slightly out of order — two
 * writers, or a transaction that took longer than the one after it — would otherwise be
 * skipped forever, because the cursor has already moved past their timestamp.
 */
export const DELTA_OVERLAP_MS = 5000;
/** Keep each import payload well under the request size limit. */
export const IMPORT_BATCH_BYTES = 1_500_000;

const isoOf = (t) => { const d = new Date(t); return Number.isNaN(d.getTime()) ? String(t) : d.toISOString(); };

/** A row becomes the document the UI sees: stored JSON plus server-owned metadata. */
export function rowToDoc(row) {
  return { ...(row?.data && typeof row.data === 'object' ? row.data : {}),
    id: row.id, rev: row.rev, createdAt: isoOf(row.created_at), updatedAt: isoOf(row.updated_at) };
}

/** Split rows into payloads below a byte budget, never splitting a row. */
export function batchByBytes(rows, maxBytes = IMPORT_BATCH_BYTES) {
  const out = []; let current = []; let size = 2;
  for (const row of rows || []) {
    const len = JSON.stringify(row).length + 1;
    if (current.length && size + len > maxBytes) { out.push(current); current = []; size = 2; }
    current.push(row); size += len;
  }
  if (current.length) out.push(current);
  return out;
}

/**
 * @param {object} opts
 * @param {object} opts.scope   `{ workspaceId, appKey }`
 * @param {object} opts.db      The adapter — see reference/adapter.md
 * @param {number} [opts.pageSize]
 */
export function createRecordsRepository(opts = {}) {
  const scope = opts.scope || { workspaceId: '', appKey: '' };
  const db = opts.db || {};
  const pageSize = opts.pageSize ?? PAGE_SIZE;

  /** Every read pages: a `select` with no range silently stops at the server's cap. */
  async function pageAll(module, params) {
    const rows = [];
    for (let from = 0; ; from += pageSize) {
      const page = await db.select({ ...scope, module, ...params, from, to: from + pageSize - 1 });
      const got = page || [];
      rows.push(...got);
      if (got.length < pageSize) break;
    }
    return rows;
  }

  const api = {
    scope, PAGE_SIZE: pageSize,

    async list(module) {
      const rows = await pageAll(module, { deleted: false, order: 'updated_at.desc,id' });
      return rows.map(rowToDoc);
    },

    /** A deleted row is reported as deleted, not as missing: the caller must drop it. */
    async get(module, id) {
      const row = await db.selectOne({ ...scope, module, id });
      if (!row) return { record: null, deleted: false };
      return row.deleted ? { record: null, deleted: true } : { record: rowToDoc(row), deleted: false };
    },

    /**
     * Everything that changed since `cursor`, with the overlap applied. Tombstones come
     * back as ids to remove — a client that only reads live rows never learns about a
     * delete.
     */
    async delta(module, cursor) {
      const created = []; const updated = []; const deleted = [];
      let highest = cursor || '';
      const ms = cursor ? Date.parse(cursor) : NaN;
      const since = Number.isNaN(ms) ? null : new Date(ms - DELTA_OVERLAP_MS).toISOString();
      const rows = await pageAll(module, { since, order: 'updated_at.asc,id' });
      for (const row of rows) {
        const at = isoOf(row.updated_at);
        if (!highest || at > highest) highest = at;
        if (row.deleted) { deleted.push(row.id); continue; }
        const doc = rowToDoc(row);
        // Created vs updated is decided against the OVERLAP point, not the cursor, so a
        // row re-read by the overlap is not reported as newly created.
        (!since || doc.createdAt > since ? created : updated).push(doc);
      }
      return { created, updated, deleted, cursor: highest };
    },

    /**
     * Write through a server-side RPC, which assigns `rev` and the timestamps. A stale
     * `rev` comes back as `conflict` with the server's version — the caller decides.
     */
    async upsert(module, record) {
      const result = await db.rpc('record_upsert', {
        p_workspace: scope.workspaceId, p_app: scope.appKey, p_module: module, p_record: record });
      const doc = rowToDoc(toRow(result?.record));
      return result?.status === 'conflict' ? { status: 'conflict', record: doc } : { status: 'ok', record: doc };
    },

    /** Soft delete. The row stays as a tombstone so every client learns about it. */
    async remove(module, id) {
      await db.rpc('record_delete', { p_workspace: scope.workspaceId, p_app: scope.appKey, p_module: module, p_id: id });
      return { ok: true, id };
    },

    /** Bulk import, batched by payload size. Reports per batch rather than all or nothing. */
    async importRows(module, rows, { maxBytes = IMPORT_BATCH_BYTES } = {}) {
      const batches = batchByBytes(rows, maxBytes);
      let imported = 0; const failures = [];
      for (const [i, batch] of batches.entries()) {
        try {
          const n = await db.rpc('record_import', {
            p_workspace: scope.workspaceId, p_app: scope.appKey, p_module: module, p_rows: batch });
          imported += Number(n) || batch.length;
        } catch (error) { failures.push({ batch: i, size: batch.length, error }); }
      }
      return { ok: failures.length === 0, imported, batches: batches.length, failures };
    },

    purgeDemo: () => db.rpc('records_purge_demo', { p_workspace: scope.workspaceId, p_app: scope.appKey }),
    resetAll: () => db.rpc('records_reset', { p_workspace: scope.workspaceId, p_app: scope.appKey }),
  };

  function toRow(v) {
    const o = v && typeof v === 'object' ? v : {};
    return { id: o.id, data: o.data ?? stripMeta(o), rev: o.rev ?? 1,
      created_at: o.createdAt ?? o.created_at ?? '', updated_at: o.updatedAt ?? o.updated_at ?? '' };
  }
  function stripMeta(o) {
    const { id, rev, createdAt, updatedAt, created_at: c, updated_at: u, ...rest } = o;
    return rest;
  }

  return api;
}

/**
 * The in-memory cache the UI reads from. Not a local database: it is filled from the
 * server at sign-in and kept current by realtime and delta pulls.
 */
export function createRecordCache() {
  const byModule = new Map();
  const map = (m) => { if (!byModule.has(m)) byModule.set(m, new Map()); return byModule.get(m); };
  return {
    read: (m) => [...map(m).values()],
    get: (m, id) => map(m).get(id) || null,
    seed(m, rows) { const t = map(m); t.clear(); for (const r of rows || []) t.set(r.id, r); },
    /** A write that is older than what we hold is ignored — see SKILL.md §4.4. */
    put(m, rec) {
      if (!rec?.id) return false;
      const existing = map(m).get(rec.id);
      if (existing && Number(existing.rev) > Number(rec.rev)) return false;
      map(m).set(rec.id, rec);
      return true;
    },
    drop(m, id) { return map(m).delete(id); },
    applyDelta(m, { created = [], updated = [], deleted = [] } = {}) {
      let n = 0;
      for (const r of [...created, ...updated]) if (this.put(m, r)) n += 1;
      for (const id of deleted) if (this.drop(m, id)) n += 1;
      return n;
    },
    clear(m) { if (m) map(m).clear(); else byModule.clear(); },
    modules: () => [...byModule.keys()],
    size: (m) => (m ? map(m).size : [...byModule.values()].reduce((a, t) => a + t.size, 0)),
  };
}
