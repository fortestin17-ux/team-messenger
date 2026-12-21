/**
 * integration-google-drive — per-task file exchange through a company Drive folder.
 *
 * Source: Company Work Dashboard v3.4-22 — `const GDRIVE` (app.js L4303): `loadGis()`,
 * `token()`, `ok()`, `health()`, folder resolution and upload, plus `driveCounterparts()`,
 * `driveMissing()`, `driveBox()`.
 *
 * Why Drive at all, when the product already has object storage: the **counterparty**.
 * A manager uploads a brief; the staff member opens it in Drive, works on it there, and
 * drops the result back. Object storage is the app's own files; Drive is the shared
 * workspace people already live in.
 */

export const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const API = 'https://www.googleapis.com/drive/v3';
export const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
/** Refresh a minute early: a token that expires mid-upload fails the whole transfer. */
const EXPIRY_MARGIN_MS = 60000;

/** `drive.file` only reaches files this app created or the user explicitly opened. */
export const SCOPE_NOTE = 'drive.file';

/**
 * Settings tell you *what* is missing, not just that something is. The source added this
 * because "not configured" with no detail was the commonest support question.
 */
export function missingPieces(config) {
  const out = [];
  if (!String(config?.GDRIVE_CLIENT_ID || '').trim()) out.push('clientId');
  if (!String(config?.GDRIVE_FOLDER_ID || '').trim()) out.push('folderId');
  if (config?.GDRIVE_ON === false) out.push('disabled');
  return out;
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]  `GDRIVE_CLIENT_ID`, `GDRIVE_FOLDER_ID`, `GDRIVE_ON`, `GDRIVE_HEALTH`
 * @param {typeof fetch} [opts.fetch]
 * @param {()=>Promise<void>} [opts.loadGis]  Loads Google Identity Services.
 * @param {()=>object} [opts.gis]             `google.accounts.oauth2`, injectable for tests.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>number} [opts.now]
 */
export function createDrive(opts = {}) {
  const config = opts.config || (() => ({}));
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const gisOf = opts.gis || (() => (typeof window !== 'undefined' ? window.google?.accounts?.oauth2 : null));
  const loadGis = opts.loadGis || defaultLoadGis;
  const save = opts.save || (async () => {});
  const now = opts.now || (() => Date.now());

  let token = null;
  let expiresAt = 0;
  let client = null;

  const cfg = () => {
    const c = config();
    return { clientId: String(c.GDRIVE_CLIENT_ID || '').trim(),
      folderId: String(c.GDRIVE_FOLDER_ID || '').trim(), on: c.GDRIVE_ON !== false };
  };

  const api = {
    SCOPE, SCOPE_NOTE,
    missing: () => missingPieces(config()),
    configured: () => missingPieces(config()).length === 0,
    health: () => (config().GDRIVE_HEALTH && typeof config().GDRIVE_HEALTH === 'object' ? config().GDRIVE_HEALTH : null),
    hasToken: () => !!token && now() < expiresAt - EXPIRY_MARGIN_MS,

    /**
     * Get an access token. `interactive: false` reuses a live one and will not pop a
     * window — calling the interactive path outside a click is what gets the popup blocked.
     */
    async token({ interactive = false } = {}) {
      if (api.hasToken()) return { ok: true, token, cached: true };
      const missing = api.missing();
      if (missing.includes('clientId')) return { ok: false, reason: 'noClientId' };
      if (missing.includes('disabled')) return { ok: false, reason: 'disabled' };
      try { await loadGis(); } catch (error) { return { ok: false, reason: 'gisUnavailable', error }; }
      const oauth2 = gisOf();
      if (!oauth2?.initTokenClient) return { ok: false, reason: 'gisUnavailable' };

      return new Promise((resolve) => {
        try {
          client = oauth2.initTokenClient({
            client_id: cfg().clientId, scope: SCOPE,
            prompt: interactive ? 'consent' : '',
            callback: (resp) => {
              if (resp?.error) { resolve({ ok: false, reason: mapGisError(resp.error), error: resp.error }); return; }
              if (!resp?.access_token) { resolve({ ok: false, reason: 'noToken' }); return; }
              token = resp.access_token;
              expiresAt = now() + (Number(resp.expires_in) || 3600) * 1000;
              resolve({ ok: true, token, cached: false });
            },
            error_callback: (err) => resolve({ ok: false, reason: mapGisError(err?.type), error: err }),
          });
          client.requestAccessToken();
        } catch (error) { resolve({ ok: false, reason: 'gisUnavailable', error }); }
      });
    },
    forgetToken() { token = null; expiresAt = 0; },

    async call(path, init = {}) {
      const t = await api.token({ interactive: false });
      if (!t.ok) return t;
      let res;
      try {
        res = await doFetch(path.startsWith('http') ? path : API + path, { ...init,
          headers: { Authorization: `Bearer ${t.token}`, ...(init.headers || {}) } });
      } catch (error) { return { ok: false, reason: 'network', error }; }
      if (res.status === 401) {
        // The token expired or was revoked; drop it so the next call re-asks.
        api.forgetToken();
        return { ok: false, reason: 'unauthorised', status: 401 };
      }
      const body = await safeJson(res);
      if (!res.ok) {
        return { ok: false, status: res.status,
          reason: res.status === 403 ? (/rate|quota/i.test(body?.error?.message || '') ? 'rateLimited' : 'forbidden')
            : (res.status === 404 ? 'notFound' : 'http'),
          message: body?.error?.message || `HTTP ${res.status}` };
      }
      return { ok: true, body };
    },

    /** Does the configured folder exist and is it reachable with this scope? */
    async test() {
      const missing = api.missing();
      if (missing.length) return api.recordHealth({ ok: false, reason: 'incomplete', missing });
      const r = await api.call(`/files/${encodeURIComponent(cfg().folderId)}?fields=id,name,mimeType`);
      if (!r.ok) return api.recordHealth(r);
      if (r.body.mimeType !== 'application/vnd.google-apps.folder') {
        return api.recordHealth({ ok: false, reason: 'notAFolder', name: r.body.name });
      }
      return api.recordHealth({ ok: true, folder: r.body.name });
    },

    /** One subfolder per task, created on demand and reused. */
    async folderForTask(taskId, { create = true } = {}) {
      const root = cfg().folderId;
      if (!root) return { ok: false, reason: 'noFolderId' };
      const name = String(taskId || '').trim();
      if (!name) return { ok: false, reason: 'noTaskId' };
      const q = `name='${name.replace(/'/g, "\\'")}' and '${root}' in parents`
        + " and mimeType='application/vnd.google-apps.folder' and trashed=false";
      const found = await api.call(`/files?q=${encodeURIComponent(q)}&fields=files(id,name)&pageSize=1`);
      if (!found.ok) return found;
      if (found.body.files?.length) return { ok: true, id: found.body.files[0].id, created: false };
      if (!create) return { ok: false, reason: 'notFound' };
      const made = await api.call('/files?fields=id,name', { method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, parents: [root], mimeType: 'application/vnd.google-apps.folder' }) });
      return made.ok ? { ok: true, id: made.body.id, created: true } : made;
    },

    /** Multipart upload: metadata and bytes in one request, so there is nothing to orphan. */
    async upload(file, { folderId, name } = {}) {
      if (!file) return { ok: false, reason: 'noFile' };
      const parent = folderId || cfg().folderId;
      if (!parent) return { ok: false, reason: 'noFolderId' };
      const t = await api.token({ interactive: false });
      if (!t.ok) return t;
      const boundary = `b${Math.random().toString(36).slice(2)}`;
      const metadata = JSON.stringify({ name: name || file.name, parents: [parent] });
      const body = buildMultipart(boundary, metadata, file);
      let res;
      try {
        res = await doFetch(`${UPLOAD}?uploadType=multipart&fields=id,name,webViewLink,size`, {
          method: 'POST', headers: { Authorization: `Bearer ${t.token}`,
            'Content-Type': `multipart/related; boundary=${boundary}` }, body });
      } catch (error) { return { ok: false, reason: 'network', error }; }
      if (res.status === 401) { api.forgetToken(); return { ok: false, reason: 'unauthorised' }; }
      const out = await safeJson(res);
      if (!res.ok) return { ok: false, status: res.status, reason: res.status === 403 ? 'forbidden' : 'http',
        message: out?.error?.message || `HTTP ${res.status}` };
      return { ok: true, file: { id: out.id, name: out.name, link: out.webViewLink, size: Number(out.size) || 0 } };
    },

    async listFolder(folderId) {
      const id = folderId || cfg().folderId;
      if (!id) return { ok: false, reason: 'noFolderId' };
      const q = `'${id}' in parents and trashed=false`;
      const r = await api.call(`/files?q=${encodeURIComponent(q)}&fields=files(id,name,mimeType,size,webViewLink,modifiedTime)&pageSize=100`);
      return r.ok ? { ok: true, files: r.body.files || [] } : r;
    },

    /**
     * Who the other party is for this task: an admin's upload goes to the assignee, a
     * staff member's goes to the assigner. Used to address the notification.
     */
    counterparts(task, { me, isOps } = {}) {
      if (!task) return [];
      if (isOps) return (task.assignees || []).filter(Boolean);
      return [task.assignerCode].filter((c) => c && c !== me);
    },

    async recordHealth(result) {
      const health = { ok: !!result.ok, at: new Date(now()).toISOString(),
        reason: result.reason || null, message: result.message || null, folder: result.folder || null };
      try { await save({ GDRIVE_HEALTH: health }); config().GDRIVE_HEALTH = health; } catch { /* best effort */ }
      return { ...result, health };
    },
  };

  return api;
}

function buildMultipart(boundary, metadata, file) {
  const head = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`
    + `--${boundary}\r\nContent-Type: ${file.type || 'application/octet-stream'}\r\n\r\n`;
  const tail = `\r\n--${boundary}--`;
  // A real File/Blob streams; anything else (a test double, a plain string payload) is
  // concatenated. `Blob` exists in Node too, so the check must be on the FILE, not on
  // whether the global is defined.
  const isBlob = typeof Blob !== 'undefined' && file instanceof Blob;
  if (isBlob) return new Blob([head, file, tail]);
  return head + (typeof file === 'string' ? file : (file.body ?? '')) + tail;
}

function mapGisError(code) {
  const c = String(code || '');
  if (/popup_closed|popup_failed_to_open/i.test(c)) return 'popupBlocked';
  if (/access_denied/i.test(c)) return 'denied';
  if (/idpiframe|invalid_client/i.test(c)) return 'badClientId';
  return 'oauth';
}

function defaultLoadGis() {
  if (typeof document === 'undefined') return Promise.reject(new Error('no document'));
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (defaultLoadGis._p) return defaultLoadGis._p;
  defaultLoadGis._p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC; s.async = true; s.defer = true;
    s.onload = () => resolve(); s.onerror = () => reject(new Error('gis load failed'));
    document.head.appendChild(s);
  });
  return defaultLoadGis._p;
}
async function safeJson(res) { try { return await res.json(); } catch { return null; } }
