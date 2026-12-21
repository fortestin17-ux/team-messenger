import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRoleGuard, can, isMasterOf, roleKeyOf, isOpsAdmin, ROLES, ACTIONS } from '../scripts/index.js';

const MODULES = { tasks: {}, daily: {}, perf: {}, settings: { adminOnly: true } };
const admin = { role: 'admin', grants: '*', active: true };
const manager = { role: 'manager', grants: { tasks: ['read'] }, active: true };
const staff = { role: 'employee', grants: { tasks: ['read', 'update'], daily: ['read'] }, active: true };
const taskBoss = { role: 'employee', grants: { tasks: ['read', 'create', 'update', 'delete'] }, active: true };
const mk = (user, config = {}) => {
  const audits = [];
  const api = createRoleGuard({ user: () => user, modules: MODULES, config: () => config, audit: (e) => audits.push(e) });
  return { api, audits };
};

test('inactive and missing users can do nothing', () => {
  assert.equal(can(null, 'tasks', 'read'), false);
  assert.equal(can({ ...admin, active: false }, 'tasks', 'read'), false);
  assert.deepEqual(ROLES, ['admin', 'manager', 'employee']);
  assert.deepEqual(ACTIONS, ['read', 'create', 'update', 'delete']);
});

test('admin and the wildcard pass everything', () => {
  for (const a of ACTIONS) assert.equal(can(admin, 'anything', a), true);
  assert.equal(can({ role: 'employee', grants: '*', active: true }, 'x', 'delete'), true);
});

test('a manager with any grant has full CRUD in that module and nothing elsewhere', () => {
  for (const a of ACTIONS) assert.equal(can(manager, 'tasks', a), true);
  assert.equal(can(manager, 'daily', 'read'), false);
});

test('an employee needs the exact write action', () => {
  assert.equal(can(staff, 'tasks', 'read'), true);
  assert.equal(can(staff, 'tasks', 'update'), true);
  assert.equal(can(staff, 'tasks', 'delete'), false);
  assert.equal(can(staff, 'daily', 'read'), true);
  assert.equal(can(staff, 'perf', 'read'), false);
});

test('the displayed role differs from the account role when staff hold full CRUD', () => {
  assert.equal(roleKeyOf(staff, 'tasks'), 'employee');
  assert.equal(roleKeyOf(taskBoss, 'tasks'), 'manager');
  assert.equal(roleKeyOf(taskBoss, 'daily'), 'employee');
  assert.equal(roleKeyOf(admin, 'tasks'), 'admin');
  assert.equal(roleKeyOf(null, 'tasks'), '');
  assert.equal(isMasterOf(taskBoss, 'tasks'), true);
  assert.equal(isMasterOf(staff, 'tasks'), false);
});

test('isModuleAdmin follows the grant, where isOpsAdmin would miss it', () => {
  assert.equal(isOpsAdmin(taskBoss), false);
  assert.equal(mk(taskBoss).api.isModuleAdmin('tasks'), true);
  assert.equal(mk(taskBoss).api.isModuleAdmin('daily'), false);
  assert.equal(mk(manager).api.isModuleAdmin('daily'), true);
});

test('export and attachment visibility are ops decisions, not module grants', () => {
  assert.equal(mk(taskBoss).api.exportAllowed(), false);
  assert.equal(mk(taskBoss).api.attachmentsVisible(), false);
  assert.equal(mk(manager).api.exportAllowed(), true);
  assert.equal(mk(admin).api.attachmentsVisible(), true);
});

test('menuVisible applies the three steps in order', () => {
  assert.equal(mk(staff).api.menuVisible('tasks'), true);
  assert.equal(mk(staff).api.menuVisible('perf'), false);
  assert.equal(mk(staff).api.menuVisible('settings'), false);
  assert.equal(mk(manager).api.menuVisible('settings'), true);
  assert.equal(mk(admin).api.menuVisible('settings'), true);
  assert.equal(mk(staff, { MENUS: { tasks: false } }).api.menuVisible('tasks'), false);
  assert.equal(mk(admin, { MENUS: { tasks: false } }).api.menuVisible('tasks'), true);
  assert.equal(mk(staff).api.menuVisible('ghost'), false);
});

test('require passes, refuses and audits the refusal', () => {
  const ok = mk(staff);
  assert.deepEqual(ok.api.require('tasks', 'update'), { ok: true });
  assert.equal(ok.audits.length, 0);

  const no = mk(staff);
  const r = no.api.require('tasks', 'delete', { targetId: 't-1' });
  assert.deepEqual([r.ok, r.reason], [false, 'forbidden']);
  assert.deepEqual([no.audits[0].action, no.audits[0].module, no.audits[0].targetId, no.audits[0].label],
    ['denied', 'tasks', 't-1', 'delete']);
});

test('applyTo disables rather than removes, and explains', () => {
  const made = (perm) => {
    const attrs = {}; const classes = new Set();
    return { attrs, classes, getAttribute: (k) => (k === 'data-perm' ? perm : attrs[k]),
      setAttribute: (k, v) => { attrs[k] = v; }, classList: { add: (c) => classes.add(c) } };
  };
  const del = made('tasks:delete'); const upd = made('tasks:update'); const read = made('daily');
  const root = { querySelectorAll: () => [del, upd, read] };
  const n = mk(staff).api.applyTo(root, { title: 'Nope' });
  assert.equal(n, 1);
  assert.equal(del.attrs.disabled, 'disabled');
  assert.equal(del.attrs['aria-disabled'], 'true');
  assert.equal(del.attrs.title, 'Nope');
  assert.ok(del.classes.has('no-perm'));
  assert.equal(upd.attrs.disabled, undefined);
  assert.equal(read.attrs.disabled, undefined);     // bare module means :read
  assert.equal(mk(staff).api.applyTo(null), 0);
});

test('summary reports everything, for support', () => {
  const s = mk(taskBoss).api.summary(['tasks', 'daily']);
  assert.deepEqual([s.role, s.active, s.wildcard], ['employee', true, false]);
  assert.deepEqual(s.modules.tasks.actions, ACTIONS);
  assert.deepEqual([s.modules.tasks.master, s.modules.tasks.displayRole], [true, 'manager']);
  assert.deepEqual(s.modules.daily.actions, []);
  assert.equal(s.modules.daily.visible, false);
});
