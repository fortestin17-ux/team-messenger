/**
 * data-file-storage — private-bucket uploads, signed URLs, independent copies.
 *
 * Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/files.ts`
 * (`uploadFile`, `copyFile`, `signedFileUrl`, `removeFile`, `objectPath`), `pickFiles()`,
 * `fileChips()`, `fileErrText()`, `indexFiles()` and migration
 * `…_task_attachments_storage.sql`.
 *
 * Two decisions carry the module:
 *
 *   1. **The object path mirrors the record key**, so one RLS policy covers both:
 *      `<workspaceId>/<appKey>/<module>/<uuid>-<name>`.
 *   2. **A signed URL is never stored.** It expires in an hour; any copy saved into a
 *      record is a stale hint. Re-sign at the moment of opening.
 */

export const BUCKET = 'work-files';
export const SIGNED_URL_TTL_SECONDS = 60 * 60;
/** Record attachments stay small: they ride a row that syncs on every change. */
export const MAX_ATTACHMENT_BYTES = 3 * 1024 * 1024;
export const MAX_FILES_PER_RECORD = 20;

/** `<workspaceId>/<appKey>/<module>/<uuid>-<safe name>` — mirrors the record key. */
export function objectPath(scope, module, fileName, uuid) {
  const safe = String(fileName || 'file').replace(/[^A-Za-z0-9._-]/g, '_').slice(-120);
  const id = uuid || (globalThis.crypto?.randomUUID ? globalThis.crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
  return `${scope.workspaceId}/${scope.appKey}/${module}/${id}-${safe}`;
}

/** Read a path back — to check scope before trusting a path that came from a record. */
export function parseObjectPath(path) {
  const m = /^([^/]+)\/([^/]+)\/([^/]+)\/(.+)$/.exec(String(path || ''));
  return m ? { ok: true, workspaceId: m[1], appKey: m[2], module: m[3], file: m[4] } : { ok: false };
}

/**
 * "No bucket" is a deployment step, not a bad file. Telling them apart stops someone
 * shrinking a 39 KB image for an hour to get under a limit that is not the problem.
 */
export function classifyStorageError(error) {
  const message = String(error?.message || error?.reason || '');
  const status = error?.status ?? error?.statusCode;
  if (/bucket not found/i.test(message)) return 'no_bucket';
  if (/exceeded the maximum allowed size|payload too large/i.test(message) || status === 413) return 'too_large';
  if (/already exists|duplicate/i.test(message) || status === 409) return 'exists';
  if (status === 401 || /jwt|not authenticated/i.test(message)) return 'unauthenticated';
  if (status === 403 || /row-level security|permission denied/i.test(message)) return 'forbidden';
  if (status === 404 || /not found/i.test(message)) return 'not_found';
  if (error instanceof TypeError || /failed to fetch|network|load failed/i.test(message)) return 'network';
  return 'unknown';
}

/**
 * @param {object} opts
 * @param {object} opts.scope    `{ workspaceId, appKey }`
 * @param {object} opts.storage  `{ upload, copy, createSignedUrl, remove }` — see reference/
 * @param {number} [opts.maxBytes]
 * @param {number} [opts.ttlSeconds]
 */
export function createFileStore(opts = {}) {
  const scope = opts.scope || { workspaceId: '', appKey: '' };
  const storage = opts.storage || {};
  const maxBytes = opts.maxBytes ?? MAX_ATTACHMENT_BYTES;
  const ttl = opts.ttlSeconds ?? SIGNED_URL_TTL_SECONDS;
  const maxFiles = opts.maxFiles ?? MAX_FILES_PER_RECORD;

  const api = {
    BUCKET, objectPath: (module, name, uuid) => objectPath(scope, module, name, uuid),
    parseObjectPath, classifyStorageError,

    validate(file, { limitBytes = maxBytes } = {}) {
      if (!file) return { ok: false, reason: 'empty' };
      if (!file.size) return { ok: false, reason: 'empty', name: file.name };
      if (file.size > limitBytes) {
        return { ok: false, reason: 'too_large', name: file.name,
          mb: +(file.size / 1048576).toFixed(1), maxMb: +(limitBytes / 1048576).toFixed(1) };
      }
      return { ok: true };
    },

    /** Upload one file. `upsert: false` so a path collision is an error, not a silent overwrite. */
    async upload(module, file, { limitBytes } = {}) {
      const v = api.validate(file, { limitBytes });
      if (!v.ok) return v;
      const path = objectPath(scope, module, file.name);
      try {
        await storage.upload(path, file, { contentType: file.type || 'application/octet-stream', upsert: false });
      } catch (error) { return { ok: false, reason: classifyStorageError(error), error, name: file.name }; }
      return { ok: true, file: { path, name: file.name, type: file.type || 'application/octet-stream', size: file.size } };
    },

    /** Several at once, bounded, reporting per file instead of failing as a block. */
    async uploadMany(module, files, { limitBytes, limitCount = maxFiles } = {}) {
      const list = [...(files || [])];
      const accepted = list.slice(0, limitCount);
      const rejected = list.slice(limitCount).map((f) => ({ ok: false, reason: 'too_many', name: f.name, max: limitCount }));
      const results = [];
      for (const f of accepted) results.push(await api.upload(module, f, { limitBytes }));
      const all = results.concat(rejected);
      return { ok: all.every((r) => r.ok), files: results.filter((r) => r.ok).map((r) => r.file),
        failures: all.filter((r) => !r.ok) };
    },

    /**
     * Server-side copy to a fresh path. Attaching ONE upload to several records must give
     * each its own object: `remove()` deletes the object, not a per-record reference, so a
     * shared path means any one record's delete destroys everybody else's attachment.
     */
    async copy(module, source) {
      if (!source?.path) return { ok: false, reason: 'empty' };
      const path = objectPath(scope, module, source.name);
      try { await storage.copy(source.path, path); }
      catch (error) { return { ok: false, reason: classifyStorageError(error), error }; }
      return { ok: true, file: { path, name: source.name, type: source.type, size: source.size } };
    },

    /** Minted on demand, never stored. `downloadName` forces a download cross-origin. */
    async url(path, { downloadName } = {}) {
      if (!path) return { ok: false, reason: 'empty' };
      try {
        const signed = await storage.createSignedUrl(path, ttl, downloadName ? { download: downloadName } : undefined);
        return { ok: true, url: signed, expiresInSeconds: ttl };
      } catch (error) { return { ok: false, reason: classifyStorageError(error), error }; }
    },

    /** Best effort: a failed delete must not fail the flow that triggered it. */
    async remove(path) {
      if (!path) return { ok: false, reason: 'empty' };
      try { await storage.remove([path]); return { ok: true, path }; }
      catch (error) { return { ok: false, reason: classifyStorageError(error), error, path }; }
    },
    async removeMany(paths) {
      const list = (paths || []).filter(Boolean);
      if (!list.length) return { ok: true, removed: 0 };
      const results = await Promise.all(list.map((p) => api.remove(p)));
      return { ok: results.every((r) => r.ok), removed: results.filter((r) => r.ok).length,
        failures: results.filter((r) => !r.ok) };
    },

    /** A path from a record is only ours if its scope matches. Check before signing it. */
    inScope(path) {
      const p = parseObjectPath(path);
      return p.ok && p.workspaceId === scope.workspaceId && p.appKey === scope.appKey;
    },

    /** Paths referenced by records but absent from the bucket, and objects nothing points at. */
    audit(referencedPaths, existingPaths) {
      const refs = new Set((referencedPaths || []).filter(Boolean));
      const have = new Set((existingPaths || []).filter(Boolean));
      return { missing: [...refs].filter((p) => !have.has(p)), orphans: [...have].filter((p) => !refs.has(p)) };
    },

    /** Message key per reason — the UI must not invent its own wording. */
    messageKey: (reason) => ({
      no_bucket: 'file.err.noBucket', too_large: 'file.err.tooBig', too_many: 'file.err.tooMany',
      exists: 'file.err.exists', unauthenticated: 'file.err.signedOut', forbidden: 'file.err.noPerm',
      not_found: 'file.err.gone', network: 'file.err.network', empty: 'file.err.empty',
    })[reason] || 'file.err.unknown',
  };

  return api;
}
