import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNav, DEFAULT_MODULES, DATA_MODULES } from '../scripts/index.js';

const admin = { role: 'admin', grants: '*', active: true };
const manager = { role: 'manager', grants: { tasks: ['read'], perf: ['read'] }, active: true };
const staff = { role: 'employee', grants: { tasks: ['read', 'update'], daily: ['read'] }, active: true };
const mk = (user, config = {}, extra = {}) =>
  createNav({ user: () => user, config: () => config, t: (k) => k.replace('nav.', ''), ...extra });

test('admin sees every module, in registry order', () => {
  assert.deepEqual(mk(admin).order(), Object.keys(DEFAULT_MODULES));
  assert.equal(mk(admin).items().length, 7);
});

test('staff see only modules they can read, never settings', () => {
  assert.deepEqual(mk(staff).items().map((i) => i.key), ['daily', 'tasks']);
});

test('a manager keeps settings but not the modules they lack', () => {
  assert.deepEqual(mk(manager).items().map((i) => i.key), ['tasks', 'perf', 'settings']);
});

test('the master switch hides a module from everyone but an admin', () => {
  const cfg = { MENUS: { tasks: false } };
  assert.ok(mk(admin, cfg).items().some((i) => i.key === 'tasks'));
  assert.ok(!mk(staff, cfg).items().some((i) => i.key === 'tasks'));
});

test('saved order comes first, new modules follow', () => {
  const nav = mk(admin, { MENU_ORDER: ['perf', 'tasks'] });
  assert.deepEqual(nav.order().slice(0, 2), ['perf', 'tasks']);
  assert.deepEqual(nav.order().slice(2), ['calendar', 'timetable', 'daily', 'assign', 'settings']);
});

test('a deleted module left in the saved order is ignored', () => {
  assert.ok(!mk(admin, { MENU_ORDER: ['ghost', 'tasks'] }).order().includes('ghost'));
});

test('an admin rename wins, blank falls back', () => {
  assert.equal(mk(admin, { MENU_LABELS: { tasks: 'Jobs' } }).label('tasks'), 'Jobs');
  assert.equal(mk(admin, { MENU_LABELS: { tasks: '  ' } }).label('tasks'), 'tasks');
  assert.equal(mk(admin, { MENU_LABELS: { tasks: 'Jobs' } }).baseLabel('tasks'), 'tasks');
});

test('landing is the first visible module for this user', () => {
  assert.equal(mk(admin).landing(), 'calendar');
  assert.equal(mk(staff).landing(), 'daily');
  assert.equal(mk(null).landing(), null);
});

test('resolve guards routes instead of rendering a forbidden view', () => {
  const nav = mk(staff);
  assert.equal(nav.resolve('tasks'), 'tasks');
  assert.equal(nav.resolve('settings'), 'daily');
  assert.equal(nav.resolve('nope'), 'daily');
  assert.equal(nav.resolve(''), 'daily');
});

test('an inactive account sees nothing', () => {
  assert.deepEqual(mk({ ...staff, active: false }).items(), []);
});

test('badges are capped in the markup but not in the data', () => {
  const nav = mk(admin, {}, { badge: (k) => (k === 'tasks' ? 150 : 0) });
  assert.equal(nav.items().find((i) => i.key === 'tasks').badge, 150);
  assert.ok(nav.html({ current: 'tasks' }).includes('>99+<'));
});

test('html marks the current item and escapes a renamed label', () => {
  const h = mk(admin, { MENU_LABELS: { tasks: '<b>x</b>' } }).html({ current: 'tasks', onPick: 'go' });
  assert.ok(h.includes('aria-current="page"'));
  assert.ok(h.includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(h.includes("go('tasks')"));
});

test('dataModules and the version label', () => {
  assert.deepEqual(mk(admin).dataModules(), DATA_MODULES);
  assert.equal(createNav({ version: '3.4-22' }).versionLabel(), 'v3.4-22');
  assert.equal(createNav({ version: 'v3.4-22' }).versionLabel(), 'v3.4-22');
  assert.equal(createNav({}).versionLabel(), '');
});
