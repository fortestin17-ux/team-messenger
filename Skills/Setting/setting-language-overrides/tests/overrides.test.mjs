import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLanguageOverrides } from '../scripts/index.js';

const SHIPPED = {
  en: { 'nav.tasks': 'Task History', 'common.save': 'Save' },
  ko: { 'nav.tasks': '업무 내역', 'common.save': '저장' },
};
const mk = (cfg = {}, over = {}) => {
  const config = { I18N_OVERRIDES: {}, ...cfg }; const saved = []; const audits = [];
  const api = createLanguageOverrides({
    config: () => config, shipped: (l, k) => SHIPPED[l]?.[k],
    languages: () => Object.keys(SHIPPED), keys: () => Object.keys(SHIPPED.en),
    save: async (p) => saved.push(p), audit: (e) => audits.push(e), ...over });
  return { api, config, saved, audits };
};

test('a real change is stored', () => {
  const { api } = mk();
  api.set('en', 'nav.tasks', 'Jobs');
  assert.equal(api.effective('en', 'nav.tasks'), 'Jobs');
  assert.equal(api.isOverridden('en', 'nav.tasks'), true);
});

test('blank or identical is deleted, not stored', () => {
  const { api } = mk({ I18N_OVERRIDES: { en: { 'nav.tasks': 'Jobs' } } });
  api.set('en', 'nav.tasks', '');
  assert.equal(api.isOverridden('en', 'nav.tasks'), false);
  assert.equal(api.effective('en', 'nav.tasks'), 'Task History');
  api.set('en', 'nav.tasks', 'Task History');
  assert.equal(api.isOverridden('en', 'nav.tasks'), false);
  assert.equal(api.count(), 0);
});

test('a custom key survives being blank, because it has no fallback', () => {
  const { api } = mk();
  assert.deepEqual(api.add('en', '  custom.footer  ', ''), { ok: true, custom: true });
  assert.equal(api.isOverridden('en', 'custom.footer'), true);
  assert.equal(api.effective('en', 'custom.footer'), '');
  assert.deepEqual(api.add('en', ''), { ok: false, reason: 'needKey' });
});

test('adding an existing key normalises like a set', () => {
  const { api } = mk();
  assert.deepEqual(api.add('en', 'nav.tasks', 'Task History'), { ok: true, overridden: false, custom: false });
  assert.equal(api.count(), 0);
});

test('rows carry shipped, value and the overridden flag', () => {
  const { api } = mk({ I18N_OVERRIDES: { en: { 'nav.tasks': 'Jobs' } } });
  const rows = api.rows('en');
  assert.deepEqual(rows.map((r) => r.key), ['common.save', 'nav.tasks']);
  const t = rows.find((r) => r.key === 'nav.tasks');
  assert.deepEqual([t.shipped, t.value, t.overridden, t.custom], ['Task History', 'Jobs', true, false]);
});

test('search matches the key and both texts', () => {
  const { api } = mk({ I18N_OVERRIDES: { en: { 'nav.tasks': 'Jobs' } } });
  assert.deepEqual(api.rows('en', { query: 'nav.' }).map((r) => r.key), ['nav.tasks']);
  assert.deepEqual(api.rows('en', { query: 'task history' }).map((r) => r.key), ['nav.tasks']);
  assert.deepEqual(api.rows('en', { query: 'jobs' }).map((r) => r.key), ['nav.tasks']);
  assert.deepEqual(api.rows('en', { query: 'zzz' }), []);
  assert.deepEqual(api.rows('en', { onlyOverridden: true }).map((r) => r.key), ['nav.tasks']);
});

test('a custom key appears in the rows for its language only', () => {
  const { api } = mk();
  api.add('ko', 'custom.only', '한국어 전용');
  assert.ok(api.rows('ko').some((r) => r.key === 'custom.only' && r.custom));
  assert.ok(!api.rows('en').some((r) => r.key === 'custom.only'));
});

test('setMany collects an edited table', () => {
  const { api } = mk();
  api.setMany('en', { 'nav.tasks': 'Jobs', 'common.save': 'Save' });
  assert.equal(api.count('en'), 1);
});

test('clear empties one language or all of them', () => {
  const { api } = mk({ I18N_OVERRIDES: { en: { a: '1' }, ko: { b: '2' } } });
  api.clear('en');
  assert.equal(api.count('en'), 0);
  assert.equal(api.count(), 1);
  api.clear();
  assert.equal(api.count(), 0);
});

test('commit prunes empty buckets, writes once and audits a count only', async () => {
  const { api, config, saved, audits } = mk();
  api.set('en', 'nav.tasks', 'Jobs');
  api.set('ko', 'nav.tasks', '업무 내역');     // identical -> dropped, bucket pruned
  const r = await api.commit();
  assert.equal(r.ok, true);
  assert.deepEqual(config.I18N_OVERRIDES, { en: { 'nav.tasks': 'Jobs' } });
  assert.equal(saved.length, 1);
  assert.match(audits[0].after, /^1 override\(s\)/);
  assert.ok(!JSON.stringify(audits[0]).includes('Jobs'));
});

test('a non-admin cannot commit', async () => {
  const { api, config, saved } = mk({}, { canEdit: () => false });
  api.set('en', 'nav.tasks', 'Jobs');
  assert.deepEqual(await api.commit(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(config.I18N_OVERRIDES, {});
  assert.equal(saved.length, 0);
});

test('export/import round-trips and re-normalises on the way in', () => {
  const { api } = mk();
  api.set('en', 'nav.tasks', 'Jobs');
  const json = api.exportJson();
  assert.deepEqual(JSON.parse(json), { en: { 'nav.tasks': 'Jobs' } });

  const fresh = mk().api;
  const r = fresh.importJson(JSON.stringify({ en: { 'nav.tasks': 'Jobs', 'common.save': 'Save' } }));
  assert.equal(r.ok, true);
  assert.equal(fresh.count(), 1);                      // 'Save' matched shipped -> dropped
  assert.equal(fresh.effective('en', 'nav.tasks'), 'Jobs');
});

test('import rejects malformed input and skips non-string values', () => {
  const { api } = mk();
  assert.deepEqual(api.importJson('{not json'), { ok: false, reason: 'malformed' });
  assert.deepEqual(api.importJson('[1,2]'), { ok: false, reason: 'shape' });
  api.importJson(JSON.stringify({ en: { a: 1, b: ['x'], c: 'ok' } }));
  assert.equal(api.count('en'), 1);
  assert.equal(api.effective('en', 'c'), 'ok');
});

test('the draft is a copy and reset restores the saved state', () => {
  const { api } = mk({ I18N_OVERRIDES: { en: { 'nav.tasks': 'Saved' } } });
  const d = api.draft;
  d.en['nav.tasks'] = 'Hacked';
  assert.equal(api.effective('en', 'nav.tasks'), 'Saved');
  api.set('en', 'nav.tasks', 'Edited');
  api.reset();
  assert.equal(api.effective('en', 'nav.tasks'), 'Saved');
});
