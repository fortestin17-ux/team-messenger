import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n, interpolate } from '../scripts/index.js';

const EN = { 'nav.tasks': 'Task History', 'toast.saved': 'Saved', 'nt.daysLate': '{{n}} days late',
  'cmt.by': 'by {{user.name}}', 'items': '1 item', 'items_plural': '{{n}} items' };
const KO = { 'nav.tasks': '업무 내역' };
const mk = (over = {}) => createI18n({ resources: { en: EN, ko: KO }, lang: 'en', ...over });

test('interpolation, dotted paths and unknown placeholders', () => {
  assert.equal(interpolate('{{n}} days late', { n: 3 }), '3 days late');
  assert.equal(interpolate('by {{user.name}}', { user: { name: 'Eric' } }), 'by Eric');
  assert.equal(interpolate('{{w}} and {{w}}', { w: 'Task' }), 'Task and Task');
  assert.equal(interpolate('{{missing}}', { a: 1 }), '{{missing}}');
});

test('falls back by language, and only then to the key', () => {
  const i = mk({ lang: 'ko' });
  assert.equal(i.t('nav.tasks'), '업무 내역');
  assert.equal(i.t('toast.saved'), 'Saved');        // English fallback
  assert.equal(i.t('nope.nope'), 'nope.nope');      // visible, not blank
});

test('a missing key is reported once per language', () => {
  const seen = [];
  const i = mk({ onMissing: (x) => seen.push(`${x.lang}:${x.key}`) });
  i.t('ghost'); i.t('ghost'); i.t('ghost');
  assert.deepEqual(seen, ['en:ghost']);
});

test('an override wins over the pack and is removable', () => {
  let ov = { en: { 'nav.tasks': 'Jobs' } };
  const i = mk({ overrides: () => ov });
  assert.equal(i.t('nav.tasks'), 'Jobs');
  ov = {};
  assert.equal(i.t('nav.tasks'), 'Task History');   // shipped text restored, no reload
});

test('an empty override means "no override", it does not blank the label', () => {
  const i = mk({ overrides: () => ({ en: { 'nav.tasks': '' } }) });
  assert.equal(i.t('nav.tasks'), 'Task History');
});

test('an override can add a key the pack never had', () => {
  const i = mk({ overrides: () => ({ en: { 'custom.hello': 'Hi' } }) });
  assert.equal(i.t('custom.hello'), 'Hi');
  assert.ok(i.keys().includes('custom.hello'));
});

test('setLang loads a pack lazily and keeps the language if it fails', async () => {
  const i = mk({ loadPack: async (l) => (l === 'vi' ? { 'nav.tasks': 'Lịch sử công việc' } : null) });
  assert.equal(await i.setLang('vi'), 'vi');
  assert.equal(i.t('nav.tasks'), 'Lịch sử công việc');
  assert.equal(await i.setLang('ar'), 'vi');        // pack missing -> stay put
  assert.equal(i.t('nav.tasks'), 'Lịch sử công việc');
});

test('plural picks _plural and falls back when absent', () => {
  const i = mk();
  assert.equal(i.plural('items', 1), '1 item');
  assert.equal(i.plural('items', 5), '5 items');
  assert.equal(i.plural('toast.saved', 5), 'Saved');
});

test('missingIn reports the coverage gap', () => {
  assert.deepEqual(mk().missingIn('ko'), ['cmt.by', 'items', 'items_plural', 'nt.daysLate', 'toast.saved']);
  assert.deepEqual(mk().missingIn('en'), []);
});

test('addPack merges or replaces, and notifies', () => {
  const seen = [];
  const i = mk();
  const off = i.onChange((l) => seen.push(l));
  i.addPack('ko', { 'toast.saved': '저장됨' });
  assert.equal(i.has('nav.tasks', 'ko'), true);
  i.addPack('ko', { 'only': 'x' }, { merge: false });
  assert.equal(i.has('nav.tasks', 'ko'), false);
  off();
  i.addPack('ko', { a: 'b' });
  assert.equal(seen.length, 2);
});

test('a throwing listener does not block the others', () => {
  const i = mk(); let ok = 0;
  i.onChange(() => { throw new Error('x'); });
  i.onChange(() => { ok += 1; });
  i.addPack('ko', { z: '1' });
  assert.equal(ok, 1);
});

test('apply() replaces text and attributes under a root', () => {
  const made = (attrs) => ({ attrs, textContent: '',
    getAttribute: (k) => attrs[k], setAttribute: (k, v) => { attrs[k] = v; } });
  const a = made({ 'data-i18n': 'toast.saved' });
  const b = made({ 'data-i18n-attr': 'title:nav.tasks, placeholder:toast.saved' });
  const root = { querySelectorAll: (sel) => (sel === '[data-i18n]' ? [a] : [b]) };
  assert.equal(mk().apply(root), 3);
  assert.equal(a.textContent, 'Saved');
  assert.equal(b.attrs.title, 'Task History');
  assert.equal(b.attrs.placeholder, 'Saved');
});
