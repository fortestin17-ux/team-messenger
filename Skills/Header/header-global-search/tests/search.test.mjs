import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGlobalSearch, bindSearchHotkey, scoreRecord, DEFAULT_WEIGHTS } from '../scripts/index.js';

const tasks = [
  { id: 'a', taskId: '60928_2343 XA', title: 'Thumbnail redesign', body: 'new cover art', cat: 'Task' },
  { id: 'b', taskId: '61001_0900 YB', title: 'Price consultation', body: 'thumbnail guidelines attached', cat: 'Routine' },
  { id: 'c', taskId: '61002_1000 ZC', title: 'Monthly settlement', body: 'nothing here', cat: 'Admin' },
];
const daily = [{ id: 'd1', empCode: 'ERIC', date: '2026-10-22', content: 'worked on thumbnails' }];

const mk = (over = {}) => createGlobalSearch({
  sources: () => [
    { module: 'tasks', rows: tasks, map: (t) => ({ id: t.id, title: t.title, go: { task: t.id },
      fields: { id: t.taskId, title: t.title, body: t.body, category: t.cat } }) },
    { module: 'daily', rows: daily, map: (r) => ({ id: r.id, title: r.date, go: { daily: r.id },
      fields: { code: r.empCode, title: r.date, body: r.content } }) },
  ],
  ...over,
});

test('title match outranks a body match', () => {
  const hits = mk().flat('thumbnail');
  assert.deepEqual(hits.map((h) => h.id), ['a', 'b', 'd1']);
});

test('id beats everything', () => {
  assert.equal(mk().flat('61001')[0].id, 'b');
});

test('an id is found with its punctuation stripped or split', () => {
  assert.equal(mk().flat('60928_2343xa')[0].id, 'a');   // the space left out
  assert.equal(mk().flat('609282343 XA')[0].id, 'a');   // the underscore left out
  assert.equal(mk().flat('60928 xa')[0].id, 'a');       // typed as two words
});

test('two words are an AND across fields', () => {
  assert.deepEqual(mk().flat('thumbnail redesign').map((h) => h.id), ['a']);
  assert.deepEqual(mk().flat('thumbnail settlement'), []);
});

test('results are grouped per module and empty groups are dropped', () => {
  const g = mk().search('thumbnail');
  assert.deepEqual(g.map((x) => x.module), ['tasks', 'daily']);
  assert.equal(g[0].total, 2);
  assert.equal(mk().search('settlement').length, 1);
});

test('perModule caps the list but total reports the truth', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ id: `t${i}`, taskId: `T${i}`, title: 'alpha item', body: '', cat: '' }));
  const s = createGlobalSearch({
    perModule: 3,
    sources: () => [{ module: 'tasks', rows: many, map: (t) => ({ id: t.id, title: t.title, fields: { id: t.taskId, title: t.title } }) }],
  });
  const g = s.search('alpha')[0];
  assert.equal(g.items.length, 3);
  assert.equal(g.total, 20);
});

test('empty and too-short queries return nothing', () => {
  assert.deepEqual(mk().search(''), []);
  assert.deepEqual(mk().search('   '), []);
  assert.deepEqual(mk({ minLength: 3 }).search('th'), []);
});

test('filter() keeps the source behaviour for one module', () => {
  const s = mk();
  const map = (t) => ({ fields: { id: t.taskId, title: t.title, body: t.body } });
  assert.equal(s.filter(tasks, 'thumbnail', map).length, 2);
  assert.equal(s.filter(tasks, '', map).length, 3);
});

test('highlight escapes before marking', () => {
  const out = mk().highlight('<img src=x onerror=alert(1)> thumb', 'thumb');
  assert.ok(out.startsWith('&lt;img'));
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('<mark>thumb</mark>'));
});

test('highlight is literal, not a regex injection', () => {
  assert.equal(mk().highlight('a.b', 'a.b'), '<mark>a.b</mark>');
  assert.equal(mk().highlight('axb', 'a.b'), 'axb');
});

test('scoreRecord ranks exact over prefix over contains', () => {
  const t = ['task'];
  const exact = scoreRecord({ title: 'task' }, t);
  const prefix = scoreRecord({ title: 'tasks of the day' }, t);
  const contains = scoreRecord({ title: 'my task list' }, t);
  assert.ok(exact > prefix && prefix > contains && contains > 0);
  assert.equal(exact, DEFAULT_WEIGHTS.title * 3);
  assert.equal(scoreRecord({ title: 'nothing' }, t), 0);
});

test('unknown fields fall back to the body weight', () => {
  assert.equal(scoreRecord({ somethingElse: 'task' }, ['task']), DEFAULT_WEIGHTS.body * 3);
});

test('hotkey focuses, respects typing, modifiers and sign-in, and unbinds', () => {
  let focused = 0;
  const box = { focus: () => { focused += 1; }, select: () => {} };
  const handlers = [];
  const doc = {
    activeElement: { tagName: 'BODY', isContentEditable: false },
    addEventListener: (_t, fn) => handlers.push(fn),
    removeEventListener: (_t, fn) => handlers.splice(handlers.indexOf(fn), 1),
  };
  let signedIn = true;
  const unbind = bindSearchHotkey({ input: box, doc, isSignedIn: () => signedIn });
  const fire = (e) => handlers.forEach((h) => h({ preventDefault() {}, ...e }));

  fire({ key: '/' });
  assert.equal(focused, 1);
  fire({ key: '/', metaKey: true });
  assert.equal(focused, 1);
  doc.activeElement = { tagName: 'TEXTAREA' };
  fire({ key: '/' });
  assert.equal(focused, 1);
  doc.activeElement = { tagName: 'DIV', isContentEditable: true };
  fire({ key: '/' });
  assert.equal(focused, 1);
  doc.activeElement = { tagName: 'BODY' };
  signedIn = false;
  fire({ key: '/' });
  assert.equal(focused, 1);
  signedIn = true;
  fire({ key: '/' });
  assert.equal(focused, 2);
  unbind();
  assert.equal(handlers.length, 0);
});

test('Escape is forwarded when a handler is given', () => {
  const handlers = [];
  const doc = { activeElement: { tagName: 'BODY' }, addEventListener: (_t, f) => handlers.push(f), removeEventListener: () => {} };
  let closed = 0;
  bindSearchHotkey({ input: {}, doc, onEscape: () => { closed += 1; } });
  handlers[0]({ key: 'Escape', preventDefault() {} });
  assert.equal(closed, 1);
});
