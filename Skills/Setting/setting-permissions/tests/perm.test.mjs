import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPermissionMatrix, can, ACTIONS, PERM_ROLES } from '../scripts/index.js';

const MODULES = ['tasks', 'daily', 'perf'];
const mk = (cfg = {}, userList = [], over = {}) => {
  const config = { ROLE_GRANTS: undefined, ...cfg };
  const users = userList; const saved = []; const savedUsers = []; const audits = [];
  const api = createPermissionMatrix({ modules: MODULES, config: () => config, users: () => users,
    save: async (p) => saved.push(p), saveUsers: async (u) => savedUsers.push(u),
    audit: (e) => audits.push(e), ...over });
  return { api, config, users, saved, savedUsers, audits };
};

test('can(): admin and the wildcard pass everything', () => {
  assert.equal(can({ role: 'admin', active: true }, 'tasks', 'delete'), true);
  assert.equal(can({ role: 'employee', grants: '*', active: true }, 'tasks', 'delete'), true);
  assert.equal(can({ role: 'admin', active: false }, 'tasks', 'read'), false);
  assert.equal(can(null, 'tasks', 'read'), false);
});

test('can(): a manager who can open a module gets full CRUD inside it', () => {
  const m = { role: 'manager', grants: { tasks: ['read'] }, active: true };
  assert.equal(can(m, 'tasks', 'delete'), true);
  assert.equal(can(m, 'daily', 'read'), false);
});

test('can(): an employee needs the exact action', () => {
  const e = { role: 'employee', grants: { tasks: ['read', 'update'] }, active: true };
  assert.equal(can(e, 'tasks', 'read'), true);
  assert.equal(can(e, 'tasks', 'update'), true);
  assert.equal(can(e, 'tasks', 'delete'), false);
});

test('with no saved row, grants are derived from what every member already has', () => {
  const users = [
    { role: 'employee', active: true, grants: { tasks: ['read', 'update'], daily: ['read'] } },
    { role: 'employee', active: true, grants: { tasks: ['read'], daily: ['read'] } },
  ];
  const { api } = mk({}, users);
  assert.deepEqual(api.draft.employee, { tasks: ['read'], daily: ['read'] });   // intersection
});

test('a role with no members derives to nothing, not to everything', () => {
  const { api } = mk({}, []);
  assert.deepEqual(api.draft.manager, {});
  assert.equal(api.rows('manager').every((r) => r.result === 'hidden'), true);
});

test('a saved row wins over the derivation', () => {
  const { api } = mk({ ROLE_GRANTS: { employee: { perf: ['read'] } } },
    [{ role: 'employee', active: true, grants: { tasks: ['read'] } }]);
  assert.deepEqual(api.draft.employee, { perf: ['read'] });
});

test('any write implies read; unticking read clears the row', () => {
  const { api } = mk();
  api.set('employee', 'tasks', 'delete', true);
  assert.deepEqual(api.draft.employee.tasks, ['read', 'delete']);
  api.set('employee', 'tasks', 'read', false);
  assert.equal(api.draft.employee.tasks, undefined);
});

test('actions are stored in canonical order', () => {
  const { api } = mk();
  api.set('manager', 'tasks', 'delete', true);
  api.set('manager', 'tasks', 'create', true);
  assert.deepEqual(api.draft.manager.tasks, ['read', 'create', 'delete']);
  assert.deepEqual(ACTIONS, ['read', 'create', 'update', 'delete']);
});

test('the result column distinguishes master, reader and hidden', () => {
  const { api } = mk();
  api.setModule('manager', 'tasks', true);
  api.set('manager', 'daily', 'read', true);
  const by = Object.fromEntries(api.rows('manager').map((r) => [r.module, r.result]));
  assert.deepEqual(by, { tasks: 'master', daily: 'reader', perf: 'hidden' });
});

test('setAll grants and clears a whole role', () => {
  const { api } = mk();
  api.setAll('employee', true);
  assert.equal(api.rows('employee').every((r) => r.result === 'master'), true);
  api.setAll('employee', false);
  assert.deepEqual(api.draft.employee, {});
});

test('unknown roles, modules and actions are refused', () => {
  const { api } = mk();
  assert.deepEqual(api.set('admin', 'tasks', 'read', true), { ok: false, reason: 'unknown' });
  assert.deepEqual(api.set('employee', 'ghost', 'read', true), { ok: false, reason: 'unknown' });
  assert.deepEqual(api.set('employee', 'tasks', 'approve', true), { ok: false, reason: 'unknown' });
  assert.deepEqual(PERM_ROLES, ['manager', 'employee']);
});

test('applyTo forces admin to the wildcard and is a no-op when unchanged', () => {
  const { api } = mk();
  const admin = { role: 'admin', grants: {} };
  assert.equal(api.applyTo(admin), true);
  assert.equal(admin.grants, '*');
  assert.equal(api.applyTo(admin), false);

  api.set('employee', 'tasks', 'read', true);
  const u = { role: 'employee', grants: { tasks: ['read'] } };
  assert.equal(api.applyTo(u), false);                 // already matches
  api.set('employee', 'tasks', 'update', true);
  assert.equal(api.applyTo(u), true);
  assert.deepEqual(u.grants, { tasks: ['read', 'update'] });
  assert.ok(u.updatedAt);
});

test('commit saves the matrix and re-stamps only the accounts that changed', async () => {
  const users = [
    { role: 'employee', active: true, grants: {} },
    { role: 'employee', active: true, grants: { tasks: ['read'] } },
    { role: 'admin', grants: '*' },
  ];
  const h = mk({ ROLE_GRANTS: { employee: {}, manager: {} } }, users);
  h.api.set('employee', 'tasks', 'read', true);
  const r = await h.api.commit();
  assert.equal(r.ok, true);
  assert.equal(r.updated, 1);
  assert.deepEqual(h.config.ROLE_GRANTS.employee, { tasks: ['read'] });
  assert.equal(h.savedUsers[0].length, 1);
  assert.match(h.audits[0].after, /employee:tasks=r/);
});

test('a non-admin cannot commit', async () => {
  const h = mk({ ROLE_GRANTS: { employee: {} } }, [], { canEdit: () => false });
  h.api.set('employee', 'tasks', 'read', true);
  assert.deepEqual(await h.api.commit(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(h.config.ROLE_GRANTS.employee, {});
  assert.equal(h.saved.length, 0);
});

test('reset discards the draft and the draft is a copy', () => {
  const h = mk({ ROLE_GRANTS: { employee: { tasks: ['read'] }, manager: {} } });
  h.api.setAll('employee', true);
  h.api.reset();
  assert.deepEqual(h.api.draft.employee, { tasks: ['read'] });
  const d = h.api.draft;
  d.employee.tasks = ['read', 'delete'];
  assert.deepEqual(h.api.draft.employee.tasks, ['read']);
});
