import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createLanguageSwitcher, LANG_ORDER, LANG_LABELS, LANG_NAMES, LANG_LOCALES, FLAG_SVG,
} from '../scripts/index.js';

const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};

test('every shipped language is complete', () => {
  for (const l of LANG_ORDER) {
    assert.ok(LANG_LABELS[l], `missing label for ${l}`);
    assert.ok(LANG_NAMES[l], `missing English name for ${l}`);
    assert.ok(LANG_LOCALES[l], `missing BCP-47 tag for ${l}`);
    assert.ok(FLAG_SVG[l] && FLAG_SVG[l].startsWith('<svg'), `missing flag for ${l}`);
  }
  assert.equal(LANG_ORDER.length, 11);
});

test('detects from browser preferences, base tag match', () => {
  const sw = createLanguageSwitcher({ storage: fakeStorage(), preferred: ['vi-VN', 'en-US'] });
  assert.equal(sw.current, 'vi');
});

test('traditional-script Chinese resolves to Cantonese, not Mandarin', () => {
  assert.equal(createLanguageSwitcher({ storage: fakeStorage(), preferred: ['zh-Hant-HK'] }).current, 'yue');
  assert.equal(createLanguageSwitcher({ storage: fakeStorage(), preferred: ['zh-CN'] }).current, 'zh');
});

test('falls back when no preference ships', () => {
  assert.equal(createLanguageSwitcher({ storage: fakeStorage(), preferred: ['sv-SE'] }).current, 'en');
});

test('a stored choice wins over detection, junk does not', () => {
  const s = fakeStorage();
  s.setItem('app:lang', 'ko');
  assert.equal(createLanguageSwitcher({ storage: s, preferred: ['vi'] }).current, 'ko');
  s.setItem('app:lang', 'klingon');
  assert.equal(createLanguageSwitcher({ storage: s, preferred: ['vi'] }).current, 'vi');
});

test('set persists, awaits apply, then notifies', async () => {
  const s = fakeStorage();
  const order = [];
  const sw = createLanguageSwitcher({
    storage: s,
    preferred: ['en'],
    apply: async () => { await new Promise((r) => setTimeout(r, 5)); order.push('apply'); },
    onChange: () => order.push('change'),
  });
  await sw.set('ar');
  assert.equal(sw.current, 'ar');
  assert.equal(s.map.get('app:lang'), 'ar');
  assert.deepEqual(order, ['apply', 'change']);
});

test('unknown codes and no-ops do not fire apply', async () => {
  let calls = 0;
  const sw = createLanguageSwitcher({ storage: fakeStorage(), preferred: ['en'], apply: () => { calls += 1; } });
  await sw.set('xx');
  await sw.set('en');
  assert.equal(calls, 0);
});

test('Arabic is right-to-left, the rest are not', () => {
  const sw = createLanguageSwitcher({ storage: fakeStorage(), preferred: ['en'] });
  assert.equal(sw.dir('ar'), 'rtl');
  assert.equal(sw.dir('he'), 'ltr');
  assert.equal(sw.dir('ko'), 'ltr');
});

test('next() cycles through the configured subset only', async () => {
  const sw = createLanguageSwitcher({ langs: ['en', 'ko', 'vi'], storage: fakeStorage(), preferred: ['en'] });
  assert.equal(await sw.next(), 'ko');
  assert.equal(await sw.next(), 'vi');
  assert.equal(await sw.next(), 'en');
});

test('html marks the active flag and escapes the title', () => {
  const sw = createLanguageSwitcher({ langs: ['en', 'ko'], storage: fakeStorage(), preferred: ['ko'] });
  const h = sw.html({ onPick: 'pick' });
  assert.match(h, /lang-flag on" lang="ko"/);
  assert.match(h, /aria-pressed="false"[^>]*lang="en"|lang="en"[^>]*aria-pressed="false"/);
  assert.match(h, /onclick="pick\('en'\)"/);
  assert.ok(!h.includes('"">'));
});
