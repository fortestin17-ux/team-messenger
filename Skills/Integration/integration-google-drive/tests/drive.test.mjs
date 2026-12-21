import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDrive, missingPieces, SCOPE, SCOPE_NOTE } from '../scripts/index.js';

const CFG = { GDRIVE_CLIENT_ID: 'cid.apps.googleusercontent.com', GDRIVE_FOLDER_ID: 'root1', GDRIVE_ON: true };
const gis = (behaviour) => ({
  initTokenClient: (o) => ({ requestAccessToken: () => behaviour(o) }),
});
const okGis = (expiresIn = 3600) => gis((o) => o.callback({ access_token: `tok-${o.prompt || 'silent'}`, expires_in: expiresIn }));
const mk = ({ config: cfg, fetch: fetchFn, gis: g, ...rest } = {}) => {
  const calls = []; let t = 1000;
  const config = { ...CFG, ...(cfg || {}) };
  const api = createDrive({
    config: () => config, loadGis: async () => {}, gis: () => (g === undefined ? okGis() : g),
    save: async (p) => Object.assign(config, p), now: () => t,
    fetch: async (url, init) => { calls.push({ url, init }); return (fetchFn ? fetchFn(url, init) : json(200, {})); },
    ...rest });
  return { api, config, calls, tick: (ms) => { t += ms; } };
};
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('the configuration check names exactly what is missing', () => {
  assert.deepEqual(missingPieces(CFG), []);
  assert.deepEqual(missingPieces({ ...CFG, GDRIVE_CLIENT_ID: '' }), ['clientId']);
  assert.deepEqual(missingPieces({ GDRIVE_ON: false }), ['clientId', 'folderId', 'disabled']);
  assert.equal(mk().api.configured(), true);
  assert.equal(SCOPE.endsWith('drive.file'), true);
  assert.equal(SCOPE_NOTE, 'drive.file');
});

test('a token is fetched once and reused until near expiry', async () => {
  const h = mk();
  const a = await h.api.token();
  assert.deepEqual([a.ok, a.cached], [true, false]);
  assert.equal((await h.api.token()).cached, true);
  h.tick(3600000);                                  // past expiry minus the margin
  assert.equal((await h.api.token()).cached, false);
});

test('the silent path never asks for consent; the interactive one does', async () => {
  const prompts = [];
  const h = mk({ gis: gis((o) => { prompts.push(o.prompt); o.callback({ access_token: 'x', expires_in: 3600 }); }) });
  await h.api.token({ interactive: false });
  h.api.forgetToken();
  await h.api.token({ interactive: true });
  assert.deepEqual(prompts, ['', 'consent']);
});

test('OAuth failures are mapped to actionable reasons', async () => {
  const cases = [['popup_closed_by_user', 'popupBlocked'], ['popup_failed_to_open', 'popupBlocked'],
    ['access_denied', 'denied'], ['invalid_client', 'badClientId'], ['weird', 'oauth']];
  for (const [code, reason] of cases) {
    const h = mk({ gis: gis((o) => o.callback({ error: code })) });
    assert.equal((await h.api.token()).reason, reason, code);
  }
  const viaErrorCb = mk({ gis: gis((o) => o.error_callback({ type: 'popup_failed_to_open' })) });
  assert.equal((await viaErrorCb.api.token()).reason, 'popupBlocked');
});

test('missing configuration and missing GIS are distinct', async () => {
  assert.equal((await mk({ config: { GDRIVE_CLIENT_ID: '' } }).api.token()).reason, 'noClientId');
  assert.equal((await mk({ config: { GDRIVE_ON: false } }).api.token()).reason, 'disabled');
  assert.equal((await mk({ gis: null }).api.token()).reason, 'gisUnavailable');
  const failed = mk({ loadGis: async () => { throw new Error('offline'); } });
  assert.equal((await failed.api.token()).reason, 'gisUnavailable');
});

test('a 401 drops the token so the next call re-asks', async () => {
  let first = true;
  const h = mk({ fetch: async () => (first ? ((first = false), json(401, {})) : json(200, { id: 'x' })) });
  const r = await h.api.call('/files/x');
  assert.deepEqual([r.ok, r.reason], [false, 'unauthorised']);
  assert.equal(h.api.hasToken(), false);
  assert.equal((await h.api.call('/files/x')).ok, true);
});

test('HTTP failures are classified', async () => {
  const cases = [[403, { error: { message: 'Rate Limit Exceeded' } }, 'rateLimited'],
    [403, { error: { message: 'Insufficient permission' } }, 'forbidden'],
    [404, {}, 'notFound'], [500, {}, 'http']];
  for (const [status, body, reason] of cases) {
    const h = mk({ fetch: async () => json(status, body) });
    assert.equal((await h.api.call('/files/x')).reason, reason, `${status}`);
  }
  const down = mk({ fetch: async () => { throw new Error('offline'); } });
  assert.equal((await down.api.call('/files/x')).reason, 'network');
});

test('test() checks the folder exists AND is a folder', async () => {
  const good = mk({ fetch: async () => json(200, { id: 'root1', name: 'Work files', mimeType: 'application/vnd.google-apps.folder' }) });
  const r = await good.api.test();
  assert.deepEqual([r.ok, r.folder], [true, 'Work files']);
  assert.equal(good.config.GDRIVE_HEALTH.ok, true);

  const file = mk({ fetch: async () => json(200, { id: 'root1', name: 'Brief.pdf', mimeType: 'application/pdf' }) });
  assert.equal((await file.api.test()).reason, 'notAFolder');

  const unset = mk({ config: { GDRIVE_FOLDER_ID: '' } });
  assert.deepEqual((await unset.api.test()).missing, ['folderId']);
});

test('a task folder is found when it exists, created when it does not', async () => {
  const found = mk({ fetch: async () => json(200, { files: [{ id: 'f1', name: 'T-1' }] }) });
  assert.deepEqual(await found.api.folderForTask('T-1'), { ok: true, id: 'f1', created: false });

  const made = mk({ fetch: async (url, init) => (init?.method === 'POST' ? json(200, { id: 'f2' }) : json(200, { files: [] })) });
  const r = await made.api.folderForTask('T-2');
  assert.deepEqual([r.ok, r.id, r.created], [true, 'f2', true]);
  const body = JSON.parse(made.calls[1].init.body);
  assert.deepEqual([body.name, body.parents, body.mimeType], ['T-2', ['root1'], 'application/vnd.google-apps.folder']);
});

test('create:false reports a missing folder instead of making one', async () => {
  const h = mk({ fetch: async () => json(200, { files: [] }) });
  assert.equal((await h.api.folderForTask('T-3', { create: false })).reason, 'notFound');
  assert.equal(h.calls.length, 1);
});

test('an apostrophe in the name cannot break the query', async () => {
  const h = mk({ fetch: async () => json(200, { files: [] }) });
  await h.api.folderForTask("O'Brien task", { create: false });
  assert.ok(decodeURIComponent(h.calls[0].url).includes("name='O\\'Brien task'"));
});

test('a missing task id or folder id is refused', async () => {
  assert.equal((await mk().api.folderForTask('  ')).reason, 'noTaskId');
  assert.equal((await mk({ config: { GDRIVE_FOLDER_ID: '' } }).api.folderForTask('T')).reason, 'noFolderId');
});

test('upload is one multipart request carrying metadata and bytes', async () => {
  const h = mk({ fetch: async () => json(200, { id: 'u1', name: 'brief.pdf', webViewLink: 'https://drive/x', size: '120' }) });
  const r = await h.api.upload({ name: 'brief.pdf', type: 'application/pdf', body: 'PDFBYTES' }, { folderId: 'f1' });
  assert.deepEqual(r.file, { id: 'u1', name: 'brief.pdf', link: 'https://drive/x', size: 120 });
  assert.equal(h.calls.length, 1);
  assert.match(h.calls[0].url, /uploadType=multipart/);
  assert.match(h.calls[0].init.headers['Content-Type'], /^multipart\/related; boundary=/);
  assert.ok(h.calls[0].init.body.includes('"parents":["f1"]'));
  assert.ok(h.calls[0].init.body.includes('PDFBYTES'));
});

test('upload refuses without a file or a folder, and reports a 401', async () => {
  assert.equal((await mk().api.upload(null)).reason, 'noFile');
  assert.equal((await mk({ config: { GDRIVE_FOLDER_ID: '' } }).api.upload({ name: 'a' })).reason, 'noFolderId');
  const h = mk({ fetch: async () => json(401, {}) });
  assert.equal((await h.api.upload({ name: 'a' })).reason, 'unauthorised');
  assert.equal(h.api.hasToken(), false);
});

test('listing a folder returns its files', async () => {
  const h = mk({ fetch: async () => json(200, { files: [{ id: 'a', name: 'brief.pdf' }] }) });
  const r = await h.api.listFolder('f1');
  assert.deepEqual(r.files.map((f) => f.name), ['brief.pdf']);
  assert.ok(decodeURIComponent(h.calls[0].url).includes("'f1' in parents and trashed=false"));
});

test('counterparties depend on who is uploading', () => {
  const api = mk().api;
  const task = { assignerCode: 'ERIC', assignees: ['YS', 'JH'] };
  assert.deepEqual(api.counterparts(task, { isOps: true }), ['YS', 'JH']);
  assert.deepEqual(api.counterparts(task, { me: 'YS', isOps: false }), ['ERIC']);
  assert.deepEqual(api.counterparts(task, { me: 'ERIC', isOps: false }), []);   // never yourself
  assert.deepEqual(api.counterparts(null, {}), []);
});
