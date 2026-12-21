import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createFileStore, objectPath, parseObjectPath, classifyStorageError,
  BUCKET, MAX_ATTACHMENT_BYTES, SIGNED_URL_TTL_SECONDS,
} from '../scripts/index.js';

const SCOPE = { workspaceId: 'w1', appKey: 'work' };
const mk = (over = {}) => {
  const calls = [];
  const api = createFileStore({ scope: SCOPE, storage: {
    upload: async (...a) => { calls.push(['upload', ...a]); if (over.uploadError) throw over.uploadError; },
    copy: async (...a) => { calls.push(['copy', ...a]); if (over.copyError) throw over.copyError; },
    createSignedUrl: async (p, ttl, o) => { calls.push(['sign', p, ttl, o]); if (over.signError) throw over.signError; return `https://cdn/${p}?t=${ttl}`; },
    remove: async (p) => { calls.push(['remove', p]); if (over.removeError) throw over.removeError; },
  }, ...over });
  return { api, calls };
};
const file = (name, size = 1000, type = 'image/png') => ({ name, size, type });

test('the object path mirrors the record key and sanitises the name', () => {
  const p = objectPath(SCOPE, 'tasks', 'my photo (1).PNG', 'uuid1');
  assert.equal(p, 'w1/work/tasks/uuid1-my_photo__1_.PNG');
  assert.deepEqual(parseObjectPath(p), { ok: true, workspaceId: 'w1', appKey: 'work', module: 'tasks', file: 'uuid1-my_photo__1_.PNG' });
  assert.equal(parseObjectPath('nonsense').ok, false);
});

test('a very long name is tail-truncated, keeping the extension', () => {
  const p = objectPath(SCOPE, 'tasks', `${'a'.repeat(300)}.pdf`, 'u');
  assert.ok(p.endsWith('.pdf'));
  assert.ok(p.length < 200);
});

test('a path from another workspace is not ours', () => {
  const { api } = mk();
  assert.equal(api.inScope('w1/work/tasks/u-a.png'), true);
  assert.equal(api.inScope('w2/work/tasks/u-a.png'), false);
  assert.equal(api.inScope('w1/other/tasks/u-a.png'), false);
  assert.equal(api.inScope('junk'), false);
});

test('"bucket not found" is a deployment problem, not a file problem', () => {
  assert.equal(classifyStorageError({ message: 'Bucket not found' }), 'no_bucket');
  assert.equal(classifyStorageError({ message: 'The object exceeded the maximum allowed size' }), 'too_large');
  assert.equal(classifyStorageError({ statusCode: 409, message: 'The resource already exists' }), 'exists');
  assert.equal(classifyStorageError({ status: 403, message: 'row-level security' }), 'forbidden');
  assert.equal(classifyStorageError({ status: 401, message: 'jwt expired' }), 'unauthenticated');
  assert.equal(classifyStorageError(new TypeError('Failed to fetch')), 'network');
  assert.equal(classifyStorageError({ message: 'weird' }), 'unknown');
  assert.equal(mk().api.messageKey('no_bucket'), 'file.err.noBucket');
  assert.equal(mk().api.messageKey('???'), 'file.err.unknown');
});

test('validation rejects empty and oversized files', () => {
  const { api } = mk();
  assert.equal(api.validate(null).reason, 'empty');
  assert.equal(api.validate(file('a.png', 0)).reason, 'empty');
  const big = api.validate(file('a.png', MAX_ATTACHMENT_BYTES + 1));
  assert.deepEqual([big.reason, big.maxMb], ['too_large', 3]);
  assert.equal(api.validate(file('a.png', 1000)).ok, true);
});

test('upload never overwrites silently and returns the stored descriptor', async () => {
  const h = mk();
  const r = await h.api.upload('tasks', file('brief.pdf', 2048, 'application/pdf'));
  assert.equal(r.ok, true);
  assert.deepEqual([r.file.name, r.file.type, r.file.size], ['brief.pdf', 'application/pdf', 2048]);
  assert.match(r.file.path, /^w1\/work\/tasks\/.+-brief\.pdf$/);
  assert.equal(h.calls[0][3].upsert, false);
  assert.equal(h.calls[0][3].contentType, 'application/pdf');
});

test('a file with no type still gets one', async () => {
  const h = mk();
  const r = await h.api.upload('tasks', { name: 'x', size: 10, type: '' });
  assert.equal(r.file.type, 'application/octet-stream');
});

test('an upload failure is classified, not thrown', async () => {
  const h = mk({ uploadError: { message: 'Bucket not found' } });
  const r = await h.api.upload('tasks', file('a.png'));
  assert.deepEqual([r.ok, r.reason, r.name], [false, 'no_bucket', 'a.png']);
});

test('a multi-upload reports per file and caps the count', async () => {
  let n = 0;
  const h = mk({ uploadError: undefined });
  const api = createFileStore({ scope: SCOPE, maxFiles: 2, storage: {
    upload: async (p, f) => { n += 1; if (f.name === 'bad.png') throw { message: 'Bucket not found' }; },
    copy: async () => {}, createSignedUrl: async () => 'u', remove: async () => {} } });
  const r = await api.uploadMany('tasks', [file('a.png'), file('bad.png'), file('c.png')]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.files.map((f) => f.name), ['a.png']);
  assert.deepEqual(r.failures.map((f) => [f.name, f.reason]), [['bad.png', 'no_bucket'], ['c.png', 'too_many']]);
  assert.equal(n, 2);                               // the third was never attempted
  assert.equal(h.calls.length, 0);
});

test('copy gives a fresh path so one delete cannot destroy every record', async () => {
  const h = mk();
  const source = { path: 'w1/work/tasks/u1-ref.pdf', name: 'ref.pdf', type: 'application/pdf', size: 99 };
  const a = await h.api.copy('tasks', source);
  const b = await h.api.copy('tasks', source);
  assert.notEqual(a.file.path, source.path);
  assert.notEqual(a.file.path, b.file.path);
  assert.deepEqual([a.file.name, a.file.size], ['ref.pdf', 99]);
  assert.equal(h.calls[0][1], source.path);
  assert.equal((await h.api.copy('tasks', {})).reason, 'empty');
});

test('a signed URL is minted per call, with a TTL', async () => {
  const h = mk();
  const r = await h.api.url('w1/work/tasks/u-a.png');
  assert.equal(r.expiresInSeconds, SIGNED_URL_TTL_SECONDS);
  assert.match(r.url, /^https:\/\/cdn\//);
  await h.api.url('w1/work/tasks/u-a.png');
  assert.equal(h.calls.filter((c) => c[0] === 'sign').length, 2);    // never cached
  assert.equal((await h.api.url('')).reason, 'empty');
});

test('downloadName is passed so a cross-origin download works', async () => {
  const h = mk();
  await h.api.url('w1/work/tasks/u-a.png', { downloadName: 'photo.png' });
  assert.deepEqual(h.calls[0][3], { download: 'photo.png' });
  await h.api.url('w1/work/tasks/u-a.png');
  assert.equal(h.calls[1][3], undefined);
});

test('a signing failure is classified', async () => {
  const h = mk({ signError: { status: 404, message: 'Object not found' } });
  assert.equal((await h.api.url('p')).reason, 'not_found');
});

test('delete is best effort and never throws', async () => {
  const ok = mk();
  assert.deepEqual(await ok.api.remove('p1'), { ok: true, path: 'p1' });
  const bad = mk({ removeError: { status: 404, message: 'not found' } });
  const r = await bad.api.remove('p1');
  assert.deepEqual([r.ok, r.reason], [false, 'not_found']);
  assert.deepEqual(await bad.api.remove(''), { ok: false, reason: 'empty' });
});

test('removeMany reports partial failure', async () => {
  const api = createFileStore({ scope: SCOPE, storage: {
    upload: async () => {}, copy: async () => {}, createSignedUrl: async () => 'u',
    remove: async (paths) => { if (paths[0] === 'bad') throw { status: 404, message: 'not found' }; } } });
  const r = await api.removeMany(['a', 'bad', 'c']);
  assert.deepEqual([r.ok, r.removed, r.failures.length], [false, 2, 1]);
  assert.deepEqual(await api.removeMany([]), { ok: true, removed: 0 });
});

test('audit finds missing references and orphaned objects', () => {
  const { api } = mk();
  const r = api.audit(['p1', 'p2', ''], ['p1', 'p3']);
  assert.deepEqual(r, { missing: ['p2'], orphans: ['p3'] });
  assert.equal(BUCKET, 'work-files');
});
