import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createVideoGuide, parseVideoUrl, validateVideoFile, MAX_VIDEO_BYTES, UPLOAD_MODULE } from '../scripts/index.js';

const mkFiles = () => {
  const removed = []; const uploads = [];
  return { removed, uploads,
    upload: async (m, f) => { uploads.push([m, f.name]); return { name: f.name, type: f.type, size: f.size, path: `ws/app/${m}/u-${f.name}` }; },
    remove: async (p) => { removed.push(p); },
    signedUrl: async (p) => `https://cdn.test/${p}?token=fresh`,
  };
};
const mk = (cfg = {}, over = {}) => {
  const config = { TUTORIAL_URL: '', TUTORIAL_FILE: null, ...cfg };
  const files = mkFiles(); const saved = [];
  const api = createVideoGuide({ config: () => config, files, save: async (p) => saved.push(p), ...over });
  return { api, config, files, saved };
};

test('provider URLs map to a playable embed', () => {
  assert.equal(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ').embedUrl, 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  assert.equal(parseVideoUrl('https://youtu.be/dQw4w9WgXcQ').provider, 'youtube');
  assert.equal(parseVideoUrl('https://www.youtube.com/shorts/abc123xyz').provider, 'youtube');
  assert.equal(parseVideoUrl('https://vimeo.com/123456789').embedUrl, 'https://player.vimeo.com/video/123456789');
  assert.equal(parseVideoUrl('https://www.loom.com/share/abcd1234efgh').embedUrl, 'https://www.loom.com/embed/abcd1234efgh');
});

test('a plain https link is kept, http and junk are refused', () => {
  const plain = parseVideoUrl('https://intranet.example.com/guide.mp4');
  assert.equal(plain.provider, 'link');
  assert.equal(plain.embedUrl, null);
  assert.equal(parseVideoUrl('http://example.com/v').reason, 'insecure');
  assert.equal(parseVideoUrl('not a url at all').reason, 'malformed');
  assert.equal(parseVideoUrl('').reason, 'empty');
});

test('file validation runs type then codec then size', () => {
  assert.equal(validateVideoFile({ type: 'application/pdf', size: 10 }).reason, 'type');
  assert.equal(validateVideoFile({ type: 'video/x-msvideo', size: 10 }).reason, 'codec');
  const big = validateVideoFile({ type: 'video/mp4', size: MAX_VIDEO_BYTES + 1 });
  assert.equal(big.reason, 'size');
  assert.equal(big.maxMb, 200);
  assert.equal(validateVideoFile({ type: 'video/mp4', size: 5 * 1048576 }).ok, true);
});

test('an upload wins over a URL', async () => {
  const { api } = mk({ TUTORIAL_URL: 'https://youtu.be/abc123', TUTORIAL_FILE: { name: 'g.mp4', path: 'p', size: 1048576, type: 'video/mp4' } });
  assert.equal(api.source().kind, 'file');
  assert.equal((await api.view()).name, 'g.mp4');
});

test('view mints a fresh signed URL rather than storing one', async () => {
  const { api } = mk({ TUTORIAL_FILE: { name: 'g.mp4', path: 'ws/app/planner/g.mp4', size: 2097152, type: 'video/mp4' } });
  const v = await api.view();
  assert.equal(v.src, 'https://cdn.test/ws/app/planner/g.mp4?token=fresh');
  assert.equal(v.sizeMb, 2);
  assert.equal(v.embeddable, true);
});

test('no guide configured reports kind none', async () => {
  const { api } = mk();
  assert.equal(api.has(), false);
  assert.deepEqual(await api.view(), { kind: 'none', embeddable: false });
});

test('upload goes to the calendar module, saves, then deletes the old object', async () => {
  const { api, config, files, saved } = mk({ TUTORIAL_FILE: { name: 'old.mp4', path: 'ws/app/planner/old.mp4' } });
  const r = await api.upload({ name: 'new.mp4', type: 'video/mp4', size: 10 * 1048576 });
  assert.equal(r.ok, true);
  assert.deepEqual(files.uploads[0], [UPLOAD_MODULE, 'new.mp4']);
  assert.equal(config.TUTORIAL_FILE.name, 'new.mp4');
  assert.equal(saved[0].TUTORIAL_FILE.path, 'ws/app/planner/u-new.mp4');
  assert.deepEqual(files.removed, ['ws/app/planner/old.mp4']);
});

test('a failed delete does not fail the upload', async () => {
  const config = { TUTORIAL_FILE: { name: 'old.mp4', path: 'old' } };
  const api = createVideoGuide({ config: () => config, save: async () => {},
    files: { upload: async (m, f) => ({ name: f.name, type: f.type, size: f.size, path: 'new' }),
             remove: async () => { throw new Error('gone'); } } });
  assert.equal((await api.upload({ name: 'n.mp4', type: 'video/mp4', size: 10 })).ok, true);
  assert.equal(config.TUTORIAL_FILE.path, 'new');
});

test('a failed upload leaves the existing guide intact', async () => {
  const config = { TUTORIAL_FILE: { name: 'old.mp4', path: 'old' } };
  const api = createVideoGuide({ config: () => config, save: async () => {},
    files: { upload: async () => { throw new Error('network'); }, remove: async () => {} } });
  const r = await api.upload({ name: 'n.mp4', type: 'video/mp4', size: 10 });
  assert.equal(r.reason, 'upload');
  assert.equal(config.TUTORIAL_FILE.path, 'old');
});

test('setUrl validates and stores trimmed; clearing is allowed', async () => {
  const { api, config } = mk();
  assert.equal((await api.setUrl('http://x.com/v')).reason, 'insecure');
  assert.equal((await api.setUrl('  https://youtu.be/abc123  ')).ok, true);
  assert.equal(config.TUTORIAL_URL, 'https://youtu.be/abc123');
  assert.equal((await api.setUrl('')).ok, true);
  assert.equal(config.TUTORIAL_URL, '');
});

test('removeFile clears the setting and the object', async () => {
  const { api, config, files } = mk({ TUTORIAL_FILE: { name: 'g.mp4', path: 'p1' } });
  await api.removeFile();
  assert.equal(config.TUTORIAL_FILE, null);
  assert.deepEqual(files.removed, ['p1']);
});

test('a viewer without permission changes nothing', async () => {
  const { api, config, saved } = mk({ TUTORIAL_URL: 'https://youtu.be/keep' }, { canEdit: () => false });
  assert.deepEqual(await api.setUrl('https://youtu.be/hack'), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await api.upload({ type: 'video/mp4', size: 1, name: 'x.mp4' }), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await api.removeFile(), { ok: false, reason: 'forbidden' });
  assert.equal(config.TUTORIAL_URL, 'https://youtu.be/keep');
  assert.equal(saved.length, 0);
});
