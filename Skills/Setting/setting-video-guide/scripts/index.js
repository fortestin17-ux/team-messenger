/**
 * setting-video-guide — "Video User Guide [URL or upload a video file (up to 200 MB)]".
 *
 * Source: Company Work Dashboard v3.4-22 — `MAX_VIDEO`, `tutFileRow()`,
 * `pickTutorialVideo()`, `removeTutorialVideo()`, `CONFIG.TUTORIAL_URL` /
 * `CONFIG.TUTORIAL_FILE` (app.js L5289-5330).
 *
 * Two sources, one guide. A URL costs nothing and works today; an uploaded file is for
 * customers who may not put an internal walkthrough on YouTube. The upload deliberately
 * does NOT go through the 3 MB record-attachment limit — it is a Storage object, bounded
 * only by the bucket's 200 MB ceiling.
 */

export const MAX_VIDEO_BYTES = 200 * 1024 * 1024;
/** Uploaded under the calendar module: the guide card lives there and every role already
 *  holds `calendar:read`, so the bucket's RLS check passes without a new policy. */
export const UPLOAD_MODULE = 'planner';

export const VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/ogg', 'video/quicktime'];

const PROVIDERS = [
  { id: 'youtube', re: /^(?:https?:\/\/)?(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/i,
    embed: (id) => `https://www.youtube-nocookie.com/embed/${id}` },
  { id: 'vimeo', re: /^(?:https?:\/\/)?(?:www\.)?vimeo\.com\/(?:video\/)?(\d{6,})/i,
    embed: (id) => `https://player.vimeo.com/video/${id}` },
  { id: 'loom', re: /^(?:https?:\/\/)?(?:www\.)?loom\.com\/share\/([\w-]{8,})/i,
    embed: (id) => `https://www.loom.com/embed/${id}` },
];

/** Recognise a provider so the guide can be embedded instead of opening a new tab. */
export function parseVideoUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return { ok: false, reason: 'empty' };
  let parsed;
  try { parsed = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`); } catch { return { ok: false, reason: 'malformed' }; }
  // http:// in an https page is blocked as mixed content and renders as a dead frame.
  if (parsed.protocol !== 'https:') return { ok: false, reason: 'insecure' };
  for (const p of PROVIDERS) {
    const m = p.re.exec(raw);
    if (m) return { ok: true, provider: p.id, videoId: m[1], url: parsed.href, embedUrl: p.embed(m[1]) };
  }
  return { ok: true, provider: 'link', url: parsed.href, embedUrl: null };
}

export function validateVideoFile(file, { maxBytes = MAX_VIDEO_BYTES, types = VIDEO_TYPES } = {}) {
  if (!file) return { ok: false, reason: 'empty' };
  const type = String(file.type || '');
  if (type.indexOf('video/') !== 0) return { ok: false, reason: 'type', type };
  if (types.length && !types.includes(type)) return { ok: false, reason: 'codec', type, allowed: types };
  if (file.size > maxBytes) {
    return { ok: false, reason: 'size', mb: +(file.size / 1048576).toFixed(1), maxMb: Math.round(maxBytes / 1048576) };
  }
  return { ok: true, mb: +(file.size / 1048576).toFixed(1) };
}

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]       Settings holding `TUTORIAL_URL`, `TUTORIAL_FILE`.
 * @param {object} [opts.files]            `{ upload(module,file), remove(path), signedUrl(path) }`
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {()=>boolean} [opts.canEdit]     Admin only in the source.
 * @param {number} [opts.maxBytes]
 */
export function createVideoGuide(opts = {}) {
  const config = opts.config || (() => ({}));
  const files = opts.files || {};
  const save = opts.save || (async () => {});
  const canEdit = opts.canEdit || (() => true);
  const maxBytes = opts.maxBytes ?? MAX_VIDEO_BYTES;
  const audit = opts.audit || (() => {});

  const api = {
    maxBytes,
    maxMb: Math.round(maxBytes / 1048576),

    /** An uploaded file wins over a URL: it is the more deliberate act. */
    source() {
      const f = config().TUTORIAL_FILE;
      if (f && f.path) return { kind: 'file', file: f };
      const url = String(config().TUTORIAL_URL || '').trim();
      if (url) return { kind: 'url', ...parseVideoUrl(url) };
      return { kind: 'none' };
    },
    has: () => api.source().kind !== 'none',

    /** Everything the guide card needs, including a fresh signed URL for an upload. */
    async view() {
      const s = api.source();
      if (s.kind === 'file') {
        let src = null;
        try { src = files.signedUrl ? await files.signedUrl(s.file.path) : null; } catch { src = null; }
        return { kind: 'file', name: s.file.name, sizeMb: +((s.file.size || 0) / 1048576).toFixed(1),
          type: s.file.type, src, embeddable: true };
      }
      if (s.kind === 'url') {
        return { kind: 'url', provider: s.provider, url: s.url, src: s.embedUrl,
          embeddable: !!s.embedUrl };
      }
      return { kind: 'none', embeddable: false };
    },

    validate: (file) => validateVideoFile(file, { maxBytes }),
    parseUrl: parseVideoUrl,

    async setUrl(url) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const trimmed = String(url || '').trim();
      if (trimmed) {
        const p = parseVideoUrl(trimmed);
        if (!p.ok) return { ok: false, reason: p.reason };
      }
      const before = config().TUTORIAL_URL || '';
      await save({ TUTORIAL_URL: trimmed });
      config().TUTORIAL_URL = trimmed;
      audit({ action: 'update', module: 'settings', targetId: 'tutorial', before, after: trimmed });
      return { ok: true, url: trimmed };
    },

    /** Upload, repoint, then delete the old object — in that order. */
    async upload(file) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const v = api.validate(file);
      if (!v.ok) return { ok: false, ...v };
      let up;
      try { up = await files.upload(UPLOAD_MODULE, file); } catch (error) { return { ok: false, reason: 'upload', error }; }
      const previous = config().TUTORIAL_FILE;
      const record = { name: up.name, type: up.type, size: up.size, path: up.path };
      await save({ TUTORIAL_FILE: record });
      config().TUTORIAL_FILE = record;
      // Only now: if the settings write had failed, the old guide would still play.
      if (previous && previous.path && previous.path !== record.path) {
        try { await files.remove(previous.path); } catch { /* orphan, not a failure */ }
      }
      audit({ action: 'update', module: 'settings', targetId: 'tutorial', before: previous?.name || '', after: record.name });
      return { ok: true, file: record };
    },

    async removeFile() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const previous = config().TUTORIAL_FILE;
      await save({ TUTORIAL_FILE: null });
      config().TUTORIAL_FILE = null;
      if (previous && previous.path) { try { await files.remove(previous.path); } catch { /* orphan */ } }
      audit({ action: 'update', module: 'settings', targetId: 'tutorial', before: previous?.name || '', after: '' });
      return { ok: true };
    },
  };
  return api;
}
