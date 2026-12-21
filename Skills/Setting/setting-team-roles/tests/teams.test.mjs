import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTeamRoles, TEAM_ROLES_DEFAULT, TEAM_LEGACY } from '../scripts/index.js';

const LABELS = { 'team.admin': '관리', 'team.sales': '세일즈팀', 'team.ops': '운영팀' };
const mk = (cfg = {}, staff = [], over = {}) => {
  const config = { TEAM_ROLES: undefined, ...cfg }; const saved = []; const audits = [];
  const api = createTeamRoles({ config: () => config, t: (k) => LABELS[k] || '',
    inUse: () => staff, save: async (p) => saved.push(p), audit: (e) => audits.push(e), ...over });
  return { api, config, saved, audits };
};

test('nothing is stored until the first edit', () => {
  const { api, config } = mk();
  assert.equal(api.seeded(), false);
  assert.equal(api.list().length, TEAM_ROLES_DEFAULT.length);
  assert.equal(config.TEAM_ROLES, undefined);
});

test('shipped entries follow the language, custom ones do not', () => {
  const { api } = mk();
  assert.equal(api.label('Admin'), '관리');
  assert.equal(api.label('Finance'), 'Finance');      // no translation shipped -> value
  const custom = mk({ TEAM_ROLES: [{ value: 'Night shift' }] });
  assert.equal(custom.api.label('Night shift'), 'Night shift');
});

test('legacy values resolve through the alias map', () => {
  const { api } = mk();
  assert.equal(api.label('경영'), '관리');
  assert.equal(api.label('영업'), '세일즈팀');
  assert.equal(TEAM_LEGACY['CS'], 'Customer Support');
  assert.equal(api.label('완전히 모르는 값'), '완전히 모르는 값');   // never blank
  assert.equal(api.label(''), '');
});

test('the first edit seeds the list in the current language and drops the keys', async () => {
  const { api, config } = mk();
  await api.add('Night shift');
  assert.equal(api.seeded(), true);
  assert.equal(config.TEAM_ROLES[0].value, '관리');
  assert.equal('key' in config.TEAM_ROLES[0], false);
  assert.equal(config.TEAM_ROLES.at(-1).value, 'Night shift');
});

test('add rejects empty and case-insensitive duplicates', async () => {
  const { api } = mk();
  assert.deepEqual(await api.add('   '), { ok: false, reason: 'empty' });
  await api.add('Night shift');
  assert.deepEqual(await api.add('NIGHT SHIFT'), { ok: false, reason: 'duplicate' });
});

test('a retired value stays selectable for the record that uses it', () => {
  const { api } = mk({ TEAM_ROLES: [{ value: 'Sales' }] });
  const opts = api.options('Operations');
  assert.deepEqual(opts.map((o) => o.value), ['Sales', 'Operations']);
  assert.equal(opts[1].retired, true);
  assert.equal(opts[1].selected, true);
});

test('options can carry a placeholder, selected when nothing is set', () => {
  const { api } = mk({ TEAM_ROLES: [{ value: 'Sales' }] });
  const opts = api.options('', { placeholder: 'Pick a team' });
  assert.deepEqual([opts[0].value, opts[0].selected], ['', true]);
});

test('rows report usage counts', () => {
  const staff = [{ team: 'Sales' }, { team: 'Sales' }, { team: 'Admin' }];
  const { api } = mk({ TEAM_ROLES: [{ value: 'Sales' }, { value: 'Admin' }, { value: 'Finance' }] }, staff);
  assert.deepEqual(api.rows().map((r) => [r.value, r.inUse]), [['Sales', 2], ['Admin', 1], ['Finance', 0]]);
  assert.equal(api.rows()[0].shipped, false);
});

test('removing a team in use is refused unless forced', async () => {
  const staff = [{ team: 'Sales' }, { team: 'Sales' }];
  const { api, config } = mk({ TEAM_ROLES: [{ value: 'Sales' }, { value: 'Admin' }] }, staff);
  assert.deepEqual(await api.remove(0), { ok: false, reason: 'inUse', count: 2, value: 'Sales' });
  assert.equal(config.TEAM_ROLES.length, 2);
  const r = await api.remove(0, { force: true });
  assert.deepEqual([r.ok, r.orphaned], [true, 2]);
  assert.deepEqual(config.TEAM_ROLES.map((e) => e.value), ['Admin']);
});

test('an unused team is removed without ceremony', async () => {
  const { api } = mk({ TEAM_ROLES: [{ value: 'Sales' }, { value: 'Ghost' }] }, []);
  assert.equal((await api.remove(1)).ok, true);
  assert.equal((await api.remove(9)).reason, 'range');
});

test('rename migrates the records that used the old value', async () => {
  const staff = [{ team: 'Sales' }, { team: 'Admin' }];
  const { api, config } = mk({ TEAM_ROLES: [{ value: 'Sales' }, { value: 'Admin' }] }, staff);
  const moved = [];
  const r = await api.rename(0, 'Revenue', {
    migrate: async (from, to) => { moved.push([from, to]); return 1; },
  });
  assert.deepEqual([r.ok, r.from, r.value, r.migrated], [true, 'Sales', 'Revenue', 1]);
  assert.deepEqual(moved, [['Sales', 'Revenue']]);
  assert.deepEqual(config.TEAM_ROLES.map((e) => e.value), ['Revenue', 'Admin']);
});

test('rename refuses empty and duplicates, and a no-op rename is free', async () => {
  const { api } = mk({ TEAM_ROLES: [{ value: 'Sales' }, { value: 'Admin' }] });
  assert.deepEqual(await api.rename(0, ' '), { ok: false, reason: 'empty' });
  assert.deepEqual(await api.rename(0, 'admin'), { ok: false, reason: 'duplicate' });
  assert.deepEqual(await api.rename(0, 'Sales'), { ok: true, value: 'Sales', migrated: 0 });
});

test('reorder and reset to defaults', async () => {
  const { api, config } = mk({ TEAM_ROLES: [{ value: 'A' }, { value: 'B' }] });
  assert.deepEqual((await api.move(0, 1)).order, ['B', 'A']);
  assert.equal((await api.move(0, -1)).reason, 'range');
  await api.resetToDefaults();
  assert.equal(config.TEAM_ROLES.length, TEAM_ROLES_DEFAULT.length);
  assert.equal(config.TEAM_ROLES[0].value, 'Admin');
});

test('a viewer without permission cannot write', async () => {
  const { api, saved } = mk({}, [], { canEdit: () => false });
  await assert.rejects(() => api.add('X'), /forbidden/);
  assert.equal(saved.length, 0);
});
