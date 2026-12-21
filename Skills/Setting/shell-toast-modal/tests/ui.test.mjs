import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createToaster, createModals, TOAST_KINDS } from '../scripts/index.js';

const timers = () => {
  const q = new Map(); let id = 0;
  return {
    setTimer: (fn, ms) => { q.set(++id, { fn, ms }); return id; },
    clearTimer: (h) => q.delete(h),
    run: (h) => { const e = q.get(h); q.delete(h); e?.fn(); },
    runAll: () => { for (const [k, e] of [...q]) { q.delete(k); e.fn(); } },
    get size() { return q.size; },
    msOf: (h) => q.get(h)?.ms,
  };
};

test('severity drives the duration', () => {
  const T = timers(); const t = createToaster(T);
  const a = t.info('a'); const b = t.danger('b'); const c = t.warn('c'); const d = t.ok('d');
  assert.equal(T.msOf(a), 2600);
  assert.equal(T.msOf(b), 5200);
  assert.equal(T.msOf(c), 4000);
  assert.equal(T.msOf(d), 2600);
  assert.deepEqual(TOAST_KINDS, ['info', 'ok', 'warn', 'danger']);
});

test('a repeated message becomes a counter, not a stack', () => {
  const T = timers(); const t = createToaster(T);
  t.danger('Sync failed'); t.danger('Sync failed'); t.danger('Sync failed');
  assert.equal(t.list().length, 1);
  assert.equal(t.list()[0].count, 3);
});

test('different kinds of the same text are different toasts', () => {
  const T = timers(); const t = createToaster(T);
  t.ok('x'); t.warn('x');
  assert.equal(t.list().length, 2);
});

test('empty text is refused', () => {
  const t = createToaster(timers());
  assert.equal(t.ok(''), null);
  assert.equal(t.ok('   '), null);
  assert.equal(t.list().length, 0);
});

test('the stack is capped, oldest dropped', () => {
  const T = timers(); const t = createToaster({ ...T, max: 2 });
  t.ok('a'); t.ok('b'); t.ok('c');
  assert.deepEqual(t.list().map((x) => x.text), ['b', 'c']);
});

test('a toast clears itself and clear() releases every timer', () => {
  const T = timers(); const t = createToaster(T);
  const id = t.ok('a');
  T.run(id);
  assert.equal(t.list().length, 0);
  t.ok('b'); t.ok('c');
  t.clear();
  assert.equal(t.list().length, 0);
  assert.equal(T.size, 0);
});

test('render receives the live list without internal timers', () => {
  const seen = [];
  const t = createToaster({ ...timers(), render: (l) => seen.push(l) });
  t.ok('a');
  assert.equal(seen.at(-1)[0].text, 'a');
  assert.equal('timer' in seen.at(-1)[0], true);
  assert.equal(seen.at(-1)[0].timer, undefined);
});

test('modals stack and close top-first', () => {
  const m = createModals({ doc: null });
  const a = m.open('A'); m.open('B');
  assert.equal(m.depth, 2);
  m.close();
  assert.equal(m.top().content, 'A');
  m.close(a);
  assert.equal(m.isOpen, false);
});

test('onClose always runs, with the result', () => {
  const m = createModals({ doc: null });
  let got = 'unset';
  const id = m.open('x', { onClose: (r) => { got = r; } });
  m.close(id, 'saved');
  assert.equal(got, 'saved');
});

test('confirm resolves true on accept and false on dismiss', async () => {
  const m = createModals({ doc: null });
  const p1 = m.confirm({ title: 'a' });
  m.confirm.accept();
  assert.equal(await p1, true);

  const p2 = m.confirm({ title: 'b' });
  m.close();                      // Escape / scrim path
  assert.equal(await p2, false);
});

test('confirm with requireNote carries the note', async () => {
  const m = createModals({ doc: null });
  const p = m.confirm({ title: 'revise', requireNote: true });
  m.confirm.accept('please fix the thumbnail');
  assert.deepEqual(await p, { ok: true, note: 'please fix the thumbnail' });
});

test('Escape closes the top modal, unless it is undismissible', () => {
  const handlers = [];
  const doc = { activeElement: null, addEventListener: (_t, f) => handlers.push(f), removeEventListener: (_t, f) => handlers.splice(handlers.indexOf(f), 1) };
  const m = createModals({ doc });
  const off = m.bindEscape();
  m.open('A');
  m.open('B', { dismissible: false });
  handlers[0]({ key: 'Escape', preventDefault() {} });
  assert.equal(m.depth, 2);
  m.close();
  handlers[0]({ key: 'Escape', preventDefault() {} });
  assert.equal(m.depth, 0);
  off();
  assert.equal(handlers.length, 0);
});

test('focus is captured once and restored once', () => {
  let focused = 0;
  const btn = { focus: () => { focused += 1; } };
  const doc = { activeElement: btn, addEventListener() {}, removeEventListener() {} };
  const m = createModals({ doc });
  m.open('A'); doc.activeElement = { focus() {} };
  m.open('B');
  m.close();
  assert.equal(focused, 0);        // still one modal open
  m.close();
  assert.equal(focused, 1);
});
