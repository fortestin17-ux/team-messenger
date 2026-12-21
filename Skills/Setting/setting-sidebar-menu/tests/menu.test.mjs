import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSidebarMenuEditor } from '../scripts/index.js';

const MODULES = {
  calendar: { icon: '🗓', label: 'Work Calendar' },
  tasks: { icon: '📋', label: 'Task History' },
  perf: { icon: '📈', label: 'Performance Index' },
  settings: { icon: '⚙️', label: 'Settings', adminOnly: true },
};
const mk = (cfg = {}, over = {}) => {
  const config = { MENU_ORDER: [], MENU_LABELS: {}, MENUS: {}, ...cfg };
  const saved = []; const audits = [];
  const api = createSidebarMenuEditor({ modules: MODULES, config: () => config,
    baseLabel: (k) => MODULES[k].label, save: async (p) => saved.push(p),
    audit: (e) => audits.push(e), ...over });
  return { api, config, saved, audits };
};

test('the draft starts from the saved order, new modules appended', () => {
  const { api } = mk({ MENU_ORDER: ['perf', 'tasks'] });
  assert.deepEqual(api.rows().map((r) => r.key), ['perf', 'tasks', 'calendar', 'settings']);
});

test('a removed module in the saved order is dropped', () => {
  const { api } = mk({ MENU_ORDER: ['ghost', 'tasks'] });
  assert.ok(!api.rows().some((r) => r.key === 'ghost'));
});

test('arrows swap neighbours and stop at the ends', () => {
  const { api } = mk();
  assert.equal(api.move(0, -1), false);
  assert.equal(api.move(3, 1), false);
  assert.equal(api.move(0, 1), true);
  assert.deepEqual(api.rows().map((r) => r.key), ['tasks', 'calendar', 'perf', 'settings']);
  assert.equal(api.rows()[0].canMoveUp, false);
  assert.equal(api.rows()[3].canMoveDown, false);
});

test('moveTo relocates for drag and drop', () => {
  const { api } = mk();
  assert.equal(api.moveTo('settings', 0), true);
  assert.deepEqual(api.rows().map((r) => r.key), ['settings', 'calendar', 'tasks', 'perf']);
  assert.equal(api.moveTo('nope', 0), false);
  assert.equal(api.moveTo('tasks', 99), false);
});

test('an admin-only module cannot be hidden', () => {
  const { api } = mk();
  assert.deepEqual(api.toggle('settings'), { ok: false, reason: 'adminOnly' });
  assert.deepEqual(api.setVisible('settings', false), { ok: false, reason: 'adminOnly' });
  assert.equal(api.rows().find((r) => r.key === 'settings').visible, true);
  assert.equal(api.rows().find((r) => r.key === 'settings').adminOnly, true);
});

test('toggling a normal module flips the draft only', () => {
  const { api, config } = mk();
  assert.deepEqual(api.toggle('perf'), { ok: true, on: false });
  assert.equal(api.rows().find((r) => r.key === 'perf').visible, false);
  assert.equal(config.MENUS.perf, undefined);
});

test('rename stores a real change and clears blank or identical', () => {
  const { api } = mk();
  api.rename('tasks', '  Jobs  ');
  assert.equal(api.rows().find((r) => r.key === 'tasks').label, 'Jobs');
  assert.equal(api.rows().find((r) => r.key === 'tasks').renamed, true);
  api.rename('tasks', '   ');
  assert.equal(api.rows().find((r) => r.key === 'tasks').renamed, false);
  api.rename('tasks', 'Task History');
  assert.equal(api.draft.labels.tasks, undefined);
});

test('commit writes all three keys as one patch and audits the order', async () => {
  const { api, config, saved, audits } = mk();
  api.move(0, 1); api.toggle('perf'); api.rename('tasks', 'Jobs');
  const r = await api.commit();
  assert.equal(r.ok, true);
  assert.deepEqual(config.MENU_ORDER, ['tasks', 'calendar', 'perf', 'settings']);
  assert.deepEqual(config.MENU_LABELS, { tasks: 'Jobs' });
  assert.equal(config.MENUS.perf, false);
  assert.equal(saved.length, 1);
  assert.equal(audits[0].after, 'tasks,calendar,perf,settings');
});

test('commit never writes a MENUS flag for an admin-only module', async () => {
  const { api, config } = mk();
  await api.commit();
  assert.equal('settings' in config.MENUS, false);
  assert.equal(config.MENUS.tasks, true);
});

test('reset discards the draft, resetToDefaults clears everything', async () => {
  const { api } = mk({ MENU_ORDER: ['perf', 'tasks', 'calendar', 'settings'], MENU_LABELS: { tasks: 'Jobs' } });
  api.move(0, 1);
  api.reset();
  assert.deepEqual(api.rows().map((r) => r.key), ['perf', 'tasks', 'calendar', 'settings']);
  assert.equal(api.rows().find((r) => r.key === 'tasks').label, 'Jobs');
  api.resetToDefaults();
  assert.deepEqual(api.rows().map((r) => r.key), Object.keys(MODULES));
  assert.equal(api.rows().every((r) => r.visible), true);
  assert.equal(api.rows().find((r) => r.key === 'tasks').renamed, false);
});

test('a non-admin cannot commit', async () => {
  const { api, config, saved } = mk({ MENU_ORDER: ['tasks'] }, { canEdit: () => false });
  api.move(0, 1);
  assert.deepEqual(await api.commit(), { ok: false, reason: 'forbidden' });
  assert.deepEqual(config.MENU_ORDER, ['tasks']);
  assert.equal(saved.length, 0);
});

test('the draft is a copy — mutating it cannot corrupt the editor', () => {
  const { api } = mk();
  const d = api.draft;
  d.order.length = 0;
  d.labels.tasks = 'Hacked';
  assert.equal(api.rows().length, 4);
  assert.equal(api.rows().find((r) => r.key === 'tasks').renamed, false);
});
