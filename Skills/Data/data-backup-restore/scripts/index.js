/**
 * data-backup-restore — the whole-workspace JSON snapshot, and putting one back.
 *
 * Source: Company Work Dashboard v3.4-22 — `snapshot()` (app.js L4067),
 * `exportAll()`, `importAll()`, `resetAll()`, `discardLegacyLocal()`,
 * `offerLegacyImport()`, and `records.importRows()`.
 *
 * The most important thing this module does is **tell the truth about what a snapshot
 * is not**. A JSON file of records and settings looks like a backup and is not one:
 * it has no auth users, no storage objects, no audit trail and no tombstones. Restoring
 * it into an empty project produces a workspace that looks right and is missing the
 * things nobody checks until they need them.
 */

export const FORMAT = 'workspace-snapshot';
export const VERSION = 1;
/** Blanked on export. A snapshot travels; a token must not. */
export const SECRET_KEYS = ['GH_TOKEN', 'CF_API_TOKEN', 'SECRET_TOKEN', 'API_KEY',
  'GEMINI_API_KEY', 'TRANSLATE_API_KEY'];
/** What a snapshot does NOT contain. Shown to the user before they rely on it. */
export const NOT_INCLUDED = ['authUsers', 'storageObjects', 'auditLog', 'tombstones', 'taskScores'];

export const MODES = ['merge', 'replace'];

const clone = (v) => JSON.parse(JSON.stringify(v ?? null));

/** Strip every secret, including connector keys. Returns a copy. */
export function sanitiseConfig(config, keys = SECRET_KEYS) {
  const out = { ...clone(config) };
  for (const k of keys) if (k in out) out[k] = '';
  if (Array.isArray(out.CONNECTORS)) out.CONNECTORS = out.CONNECTORS.map((c) => ({ ...c, key: '' }));
  return out;
}

/**
 * @param {object} [opts]
 * @param {string[]} [opts.modules]
 * @param {(module)=>object[]} [opts.read]      Live rows per module.
 * @param {()=>object} [opts.config]
 * @param {()=>object[]} [opts.members]
 * @param {()=>object} [opts.meta]              company, app, version, build…
 * @param {(module, rows)=>Promise<object>} [opts.importRows]
 * @param {(patch)=>Promise<void>} [opts.saveConfig]
 * @param {()=>Promise<any>} [opts.resetRecords]
 * @param {()=>boolean} [opts.canExport] / [opts.canImport]
 */
export function createBackup(opts = {}) {
  const modules = opts.modules || [];
  const read = opts.read || (() => []);
  const config = opts.config || (() => ({}));
  const members = opts.members || (() => []);
  const metaOf = opts.meta || (() => ({}));
  const importRows = opts.importRows || (async (m, rows) => ({ ok: true, imported: rows.length }));
  const saveConfig = opts.saveConfig || (async () => {});
  const resetRecords = opts.resetRecords || (async () => 0);
  const canExport = opts.canExport || (() => false);
  const canImport = opts.canImport || (() => false);
  const audit = opts.audit || (() => {});
  const nowIso = opts.now || (() => new Date().toISOString());

  const api = {
    FORMAT, VERSION, NOT_INCLUDED, sanitiseConfig,

    /** Build the document. Demo rows are excluded — see §4.2. */
    snapshot({ includeDemo = false } = {}) {
      const doc = {
        _meta: { format: FORMAT, version: VERSION, at: nowIso(), ...metaOf(),
          notIncluded: NOT_INCLUDED.slice() },
      };
      for (const m of modules) {
        const rows = read(m) || [];
        doc[m] = clone(includeDemo ? rows : rows.filter((r) => !r?.demo));
      }
      doc.members = (members() || []).map((u) => ({
        id: u.id, name: u.name, empCode: u.empCode, role: u.role, active: u.active, grants: u.grants }));
      doc.config = sanitiseConfig(config());
      return doc;
    },

    export({ includeDemo = false, pretty = true } = {}) {
      if (!canExport()) return { ok: false, reason: 'forbidden' };
      const doc = api.snapshot({ includeDemo });
      const text = JSON.stringify(doc, null, pretty ? 2 : 0);
      audit({ action: 'update', module: 'settings', targetId: 'backup',
        after: `exported ${text.length} bytes` });
      return { ok: true, doc, text, bytes: text.length, fileName: api.fileName(doc) };
    },

    fileName(doc) {
      const safe = (s) => String(s || 'workspace').replace(/[\\/:*?"<>|]+/g, '-').trim();
      return `${safe(doc?._meta?.company)}_${String(doc?._meta?.at || '').slice(0, 10)}.json`;
    },

    /** Check a document before doing anything with it. Never throws. */
    inspect(text) {
      let doc;
      if (typeof text === 'string') {
        try { doc = JSON.parse(text); } catch { return { ok: false, reason: 'malformed' }; }
      } else doc = text;
      if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { ok: false, reason: 'shape' };
      const meta = doc._meta || {};
      // A foreign document is refused by format, not guessed at.
      if (meta.format && meta.format !== FORMAT) return { ok: false, reason: 'foreign', format: meta.format };
      if (meta.version && Number(meta.version) > VERSION) return { ok: false, reason: 'newerVersion', version: meta.version };
      const found = modules.filter((m) => Array.isArray(doc[m]));
      if (!found.length && !doc.config) return { ok: false, reason: 'empty' };
      const counts = Object.fromEntries(found.map((m) => [m, doc[m].length]));
      const warnings = [];
      if (!meta.format) warnings.push('noFormatMarker');
      if (meta.company && metaOf().company && meta.company !== metaOf().company) {
        warnings.push('differentCompany');
      }
      if (found.some((m) => doc[m].some((r) => r?.demo))) warnings.push('containsDemoRows');
      return { ok: true, doc, meta, counts, modules: found,
        members: Array.isArray(doc.members) ? doc.members.length : 0,
        hasConfig: !!doc.config, warnings, notIncluded: NOT_INCLUDED.slice() };
    },

    /**
     * What a restore would do. Nothing is written — the caller shows this and confirms.
     * `replace` deletes everything first; `merge` upserts over what is there.
     */
    plan(text, { mode = 'merge' } = {}) {
      const seen = api.inspect(text);
      if (!seen.ok) return seen;
      if (!MODES.includes(mode)) return { ok: false, reason: 'unknownMode' };
      const existing = Object.fromEntries(modules.map((m) => [m, (read(m) || []).length]));
      const rows = Object.values(seen.counts).reduce((a, n) => a + n, 0);
      return { ok: true, mode, counts: seen.counts, existing, rows,
        willDelete: mode === 'replace' ? Object.values(existing).reduce((a, n) => a + n, 0) : 0,
        config: seen.hasConfig, members: seen.members,
        warnings: seen.warnings, notIncluded: NOT_INCLUDED.slice() };
    },

    /**
     * Apply. Records first, settings last: a half-restored workspace with the old
     * settings still works, while new settings over missing records does not.
     */
    async restore(text, { mode = 'merge', confirmed = false, restoreConfig = true } = {}) {
      if (!canImport()) return { ok: false, reason: 'forbidden' };
      const planned = api.plan(text, { mode });
      if (!planned.ok) return planned;
      if (!confirmed) return { ok: false, reason: 'needConfirm', plan: planned };

      const doc = api.inspect(text).doc;
      const results = [];
      if (mode === 'replace') {
        try { await resetRecords(); } catch (error) { return { ok: false, reason: 'resetFailed', error }; }
      }
      for (const m of planned.modules || Object.keys(planned.counts)) {
        const rows = doc[m] || [];
        if (!rows.length) continue;
        try {
          const r = await importRows(m, rows);
          results.push({ module: m, ok: r?.ok !== false, imported: r?.imported ?? rows.length });
        } catch (error) { results.push({ module: m, ok: false, error }); }
      }
      let configRestored = false;
      if (restoreConfig && doc.config) {
        try {
          // Never restore blanked secrets over live ones: the export cleared them, and
          // writing '' back would silently disconnect every integration.
          const patch = { ...doc.config };
          for (const k of SECRET_KEYS) if (patch[k] === '') delete patch[k];
          if (Array.isArray(patch.CONNECTORS)) {
            const live = config().CONNECTORS || [];
            patch.CONNECTORS = patch.CONNECTORS.map((c) => ({ ...c, key: (live.find((x) => x.id === c.id) || {}).key || '' }));
          }
          await saveConfig(patch);
          configRestored = true;
        } catch (error) { results.push({ module: 'config', ok: false, error }); }
      }
      const failed = results.filter((r) => !r.ok);
      audit({ action: 'restore', module: 'settings', targetId: 'backup',
        after: `${mode} · ${results.reduce((a, r) => a + (r.imported || 0), 0)} row(s), ${failed.length} failure(s)` });
      return { ok: failed.length === 0, mode, results, failed, configRestored,
        /** After a restore, sync cursors MUST be reset — see §4.5. */
        resetCursors: true };
    },
  };

  return api;
}
