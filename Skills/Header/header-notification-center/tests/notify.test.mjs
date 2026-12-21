import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNotificationCenter, DEFAULT_RULES, LEVELS } from '../scripts/index.js';

const NOW = Date.parse('2026-10-22T09:00:00Z');
const TODAY = '2026-10-22';
const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};
const dueAt = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T23:59:59` : s);

function ctx(over = {}) {
  return {
    now: NOW, today: TODAY, hour: 16,
    me: { id: 'u1', code: 'ERIC' }, isAdmin: false,
    tasks: [], planner: [], timetable: [], daily: [], assigns: [],
    config: {}, perfItems: [{ id: 'PI-quality', auto: '' }], slots: [],
    isMine: (t) => (t.assignees || []).includes('ERIC') || t.assignerCode === 'ERIC',
    unreadVisible: () => true, unreadCount: () => 0,
    empName: (c) => c, slotLabel: (k) => k, taskTitle: (t) => t.title, dueAt,
    t: (k, v) => (v ? `${k}:${JSON.stringify(v)}` : k),
    ...over,
  };
}
const make = (over, opts = {}) =>
  createNotificationCenter({ storage: store(), context: () => ctx(over), ...opts });

test('no signed-in user yields nothing', () => {
  assert.deepEqual(make({ me: null }).build(), []);
});

test('ranks danger > warn > brand > plain, then newest first', () => {
  const n = make({
    isAdmin: true,
    config: { ADMIN_NOTICE: { text: 'all hands', setAt: '2026-10-22T08:00:00Z' } },
    tasks: [
      { id: 'a', taskId: 'T-A', status: 'submitted', submittedAt: '2026-10-20T00:00:00Z', assignees: ['ERIC'], title: 'A' },
      { id: 'b', taskId: 'T-B', status: 'approved', approvedAt: '2026-10-21T00:00:00Z', scores: {}, title: 'B' },
    ],
  });
  assert.deepEqual(n.build().map((x) => x.lv), ['danger', 'warn', 'brand']);
});

test('the 36-hour window and the overdue split', () => {
  const t = (id, due) => ({ id, taskId: id, status: 'open', due, assignees: ['ERIC'], title: id });
  const n = make({
    tasks: [
      t('late', '2026-10-21T09:00'),            // yesterday -> danger
      t('soon', '2026-10-23T09:00'),            // +24h      -> warn
      t('far', '2026-10-25T09:00'),             // +72h      -> nothing
    ],
  });
  const got = Object.fromEntries(n.build().map((x) => [x.key.split(':')[1], x.lv]));
  assert.deepEqual(got, { late: 'danger', soon: 'warn' });
});

test('a clockless due is not overdue until the day ends', () => {
  const n = make({ tasks: [{ id: 'x', taskId: 'X', status: 'open', due: TODAY, assignees: ['ERIC'], title: 'X' }] });
  assert.equal(n.build()[0].lv, 'warn');
});

test('due keys rotate per day so the alert comes back tomorrow', () => {
  const t = [{ id: 'x', taskId: 'X', status: 'open', due: '2026-10-20T09:00', assignees: ['ERIC'], title: 'X' }];
  assert.equal(make({ tasks: t }).build()[0].key, 'od:x:2026-10-22');
  assert.equal(make({ tasks: t, today: '2026-10-23' }).build()[0].key, 'od:x:2026-10-23');
});

test('staff see only their own; admin sees everyone', () => {
  const tasks = [{ id: 'o', taskId: 'O', status: 'open', due: '2026-10-20T09:00', assignees: ['OTHER'], title: 'O' }];
  assert.equal(make({ tasks }).build().length, 0);
  assert.equal(make({ tasks, isAdmin: true }).build().length, 1);
});

test('unrated fires only for manual items that are still blank', () => {
  const base = { isAdmin: true, perfItems: [{ id: 'PI-quality', auto: '' }, { id: 'PI-ontime', auto: 'ontime' }] };
  const t = (scores) => [{ id: 'a', taskId: 'A', status: 'approved', approvedAt: '2026-10-21T00:00:00Z', scores, title: 'A' }];
  assert.equal(make({ ...base, tasks: t({}) }).build().length, 1);
  assert.equal(make({ ...base, tasks: t({ 'PI-quality': 7 }) }).build().length, 0);
});

test('comment key changes with the newest foreign comment', () => {
  const t = [{ id: 'a', taskId: 'A', status: 'approved', title: 'A',
    comments: [{ who: 'u2', whoName: 'Bo', text: 'hi', at: '2026-10-22T08:00:00Z' }] }];
  const n = make({ tasks: t, unreadCount: () => 1 });
  assert.equal(n.build()[0].key, 'cm:a:2026-10-22T08:00:00Z');
  t[0].comments.push({ who: 'u2', whoName: 'Bo', text: 'again', at: '2026-10-22T08:30:00Z' });
  assert.equal(make({ tasks: t, unreadCount: () => 2 }).build()[0].key, 'cm:a:2026-10-22T08:30:00Z');
});

test('missing daily report fires only after the slot hour', () => {
  const slots = [{ key: 'start', n: 1, label: 'Start', due: 10 }, { key: 'end', n: 3, label: 'End', due: 18 }];
  const keys = make({ slots, hour: 16 }).build().map((x) => x.key);
  assert.deepEqual(keys, ['dm:ERIC:2026-10-22:start']);
  assert.equal(make({ slots, hour: 19 }).build().length, 2);
  assert.equal(make({ slots, hour: 9 }).build().length, 0);
});

test('a filed report silences its slot', () => {
  const slots = [{ key: 'start', n: 1, label: 'Start', due: 10 }];
  const daily = [{ id: 'd1', empCode: 'ERIC', date: TODAY, slot: 'start', at: '2026-10-22T01:00:00Z' }];
  assert.equal(make({ slots, daily, hour: 16 }).build().length, 0);
});

test('today agenda is capped at four each', () => {
  const rows = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const n = make({
    isAdmin: true, hour: 8,
    timetable: rows(9, (i) => ({ id: `t${i}`, date: TODAY, hour: 9 + i, title: `TT${i}`, type: 'work' })),
    planner: rows(9, (i) => ({ id: `p${i}`, date: TODAY, checked: false, title: `P${i}`, category: 'Task' })),
  });
  const list = n.build();
  assert.equal(list.filter((x) => x.key.startsWith('tt:')).length, 4);
  assert.equal(list.filter((x) => x.key.startsWith('pl:')).length, 4);
});

test('an expired admin notice disappears by itself', () => {
  const live = { ADMIN_NOTICE: { text: 'x', setAt: '2026-10-22T08:00:00Z', expiresAt: '2026-10-23T00:00:00Z' } };
  const dead = { ADMIN_NOTICE: { text: 'x', setAt: '2026-10-20T08:00:00Z', expiresAt: '2026-10-21T00:00:00Z' } };
  assert.equal(make({ config: live }).build().length, 1);
  assert.equal(make({ config: dead }).build().length, 0);
});

test('read marks, badge cap and prune', () => {
  const s = store();
  const tasks = Array.from({ length: 120 }, (_, i) => ({
    id: `t${i}`, taskId: `T${i}`, status: 'open', due: '2026-10-20T09:00', assignees: ['ERIC'], title: 'x' }));
  let live = tasks;
  const n = createNotificationCenter({ storage: s, context: () => ctx({ tasks: live }) });
  assert.equal(n.unseen(), 120);
  assert.equal(n.badge(), '99+');
  n.markAllSeen();
  assert.equal(n.unseen(), 0);
  assert.equal(n.isSeen('od:t0:2026-10-22'), true);
  live = tasks.slice(0, 1);
  assert.equal(n.prune(), true);
  assert.equal(JSON.parse(s.map.get('app:ntSeen')) && Object.keys(JSON.parse(s.map.get('app:ntSeen'))).length, 1);
});

test('drop is refused without an explicit permission, and is reversible', () => {
  const s = store();
  const tasks = [{ id: 'a', taskId: 'A', status: 'open', due: '2026-10-20T09:00', assignees: ['ERIC'], title: 'A' }];
  const n = createNotificationCenter({ storage: s, context: () => ctx({ tasks }) });
  const key = n.build()[0].key;
  assert.equal(n.drop(key), false);
  assert.equal(n.build().length, 1);
  assert.equal(n.drop(key, { allowed: true }), true);
  assert.equal(n.build().length, 0);
  assert.deepEqual(n.droppedKeys(), [key]);
  n.restore(key);
  assert.equal(n.build().length, 1);
});

test('export snapshots the list before anything is dropped', () => {
  const tasks = [{ id: 'a', taskId: 'A', status: 'open', due: '2026-10-20T09:00', assignees: ['ERIC'], title: 'A' }];
  const parsed = JSON.parse(make({ tasks }).exportJson());
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].seen, false);
  assert.ok(parsed.at);
});

test('a throwing rule is skipped, not fatal', () => {
  const boom = () => { throw new Error('nope'); };
  const n = createNotificationCenter({
    storage: store(), rules: [boom, ...DEFAULT_RULES],
    context: () => ctx({ tasks: [{ id: 'a', taskId: 'A', status: 'open', due: '2026-10-20T09:00', assignees: ['ERIC'], title: 'A' }] }),
  });
  assert.equal(n.build().length, 1);
});

test('corrupted stored state does not take the header down', () => {
  const s = store();
  s.setItem('app:ntSeen', '{not json');
  const n = createNotificationCenter({ storage: s, context: () => ctx() });
  assert.deepEqual(n.build(), []);
  assert.deepEqual(LEVELS, ['danger', 'warn', 'brand', '']);
});
