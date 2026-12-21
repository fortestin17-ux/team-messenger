import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDailySlots, SLOT_DEFAULTS, SLOT_ICONS, SLOT_CLASSES } from '../scripts/index.js';

const L = { 'slots.start.label': 'Work start', 'slots.lunch.label': 'Before lunch', 'slots.end.label': 'Work end',
  'slots.start.hint': 'Plan', 'slots.lunch.hint': 'Progress', 'slots.end.hint': 'Done' };
const mk = (cfg = {}, reports = [], over = {}) => {
  const config = { DAILY_SLOTS: undefined, ...cfg }; const saved = [];
  const api = createDailySlots({ config: () => config, t: (k) => L[k] || '',
    reports: () => reports, save: async (p) => saved.push(p), ...over });
  return { api, config, saved };
};

test('reading never writes the config', () => {
  const { api, config, saved } = mk();
  assert.equal(api.list().length, 3);
  assert.deepEqual(api.order(), ['start', 'lunch', 'end']);
  assert.equal(api.def('lunch').label, 'Before lunch');
  assert.equal(config.DAILY_SLOTS, undefined);
  assert.equal(saved.length, 0);
  assert.equal(api.seeded(), false);
});

test('def fills every default and derives position, class and number', () => {
  const { api } = mk({ DAILY_SLOTS: [{ key: 'a', label: 'A' }, { key: 'b', label: 'B' }] });
  const b = api.def('b');
  assert.deepEqual([b.n, b.icon, b.cls, b.due], [2, '📝', SLOT_CLASSES[1], 18]);
  assert.equal(api.def('nope'), undefined);
});

test('renaming the label costs nothing because reports store the key', async () => {
  const reports = [{ slot: 'lunch' }, { slot: 'lunch' }];
  const { api, config } = mk({}, reports);
  await api.upsert({ key: 'lunch', label: 'After lunch' });
  assert.equal(api.label('lunch'), 'After lunch');
  assert.equal(config.DAILY_SLOTS.find((s) => s.key === 'lunch').key, 'lunch');
  assert.equal(api.usage().lunch, 2);                 // untouched
});

test('a deleted slot still renders its filed reports', () => {
  const { api } = mk({ DAILY_SLOTS: [{ key: 'start', label: 'Work start' }] });
  assert.equal(api.label('lunch'), 'lunch');
  assert.equal(api.labelOrKey('lunch'), 'lunch');
  assert.equal(api.labelOrKey(''), '');
});

test('key validation', () => {
  const { api } = mk();
  assert.equal(api.validate({ label: 'x' }).errors[0].code, 'required');
  assert.equal(api.validate({ key: 'Bad Key', label: 'x' }).errors[0].code, 'format');
  assert.equal(api.validate({ key: 'start', label: 'x' }, { isNew: true }).errors[0].code, 'duplicate');
  assert.equal(api.validate({ key: 'ok', label: '' }).errors[0].code, 'required');
  assert.equal(api.validate({ key: 'ok', label: 'x', due: 24 }).errors[0].code, 'hour');
  assert.equal(api.validate({ key: 'ok', label: 'x', due: 0 }).ok, true);
});

test('adding a slot seeds first and assigns an icon and class by position', async () => {
  const { api, config } = mk();
  const r = await api.upsert({ key: 'handover', label: 'Shift handover', due: 22 });
  assert.equal(r.created, true);
  assert.equal(config.DAILY_SLOTS.length, 4);
  assert.equal(api.def('handover').n, 4);
  assert.equal(api.def('handover').icon, SLOT_ICONS[3]);
  assert.equal(api.def('handover').due, 22);
});

test('due 0 is a real hour and due null means no reminder', async () => {
  const { api } = mk();
  await api.upsert({ key: 'midnight', label: 'Midnight', due: 0 });
  await api.upsert({ key: 'optional', label: 'Optional', due: '' });
  assert.equal(api.def('midnight').due, 0);
  assert.equal(api.def('optional').due, null);
  assert.deepEqual(api.missing([], 0).map((s) => s.key), ['midnight']);
  assert.ok(!api.missing([], 23).some((s) => s.key === 'optional'));
});

test('missing() reports only what is owed at this hour', () => {
  const { api } = mk();
  assert.deepEqual(api.missing([], 9).map((s) => s.key), []);
  assert.deepEqual(api.missing([], 11).map((s) => s.key), ['start']);
  assert.deepEqual(api.missing(['start'], 19).map((s) => s.key), ['lunch', 'end']);
  assert.deepEqual(api.missing(['start', 'lunch', 'end'], 23), []);
});

test('rows carry usage and whether the slot is shipped', () => {
  const { api } = mk({}, [{ slot: 'start' }, { slot: 'start' }, { slot: 'lunch' }]);
  assert.deepEqual(api.rows().map((r) => [r.key, r.inUse, r.shipped]),
    [['start', 2, true], ['lunch', 1, true], ['end', 0, true]]);
  assert.deepEqual(SLOT_DEFAULTS.map((d) => d.key), ['start', 'lunch', 'end']);
});

test('deleting a slot with filed reports is refused unless forced', async () => {
  const { api, config } = mk({}, [{ slot: 'lunch' }, { slot: 'lunch' }]);
  assert.deepEqual(await api.remove('lunch'), { ok: false, reason: 'inUse', count: 2, keys: ['lunch'] });
  const r = await api.remove('lunch', { force: true });
  assert.deepEqual([r.ok, r.filed], [true, 2]);
  assert.deepEqual(config.DAILY_SLOTS.map((s) => s.key), ['start', 'end']);
});

test('deleting every slot is refused', async () => {
  const { api } = mk();
  assert.deepEqual(await api.remove(['start', 'lunch', 'end']), { ok: false, reason: 'lastOne' });
  assert.equal((await api.remove([])).reason, 'empty');
  assert.equal((await api.remove(['start', 'lunch', 'end'], { force: true })).ok, true);
});

test('bulk delete removes several at once', async () => {
  const { api, config } = mk();
  await api.remove(['start', 'lunch']);
  assert.deepEqual(config.DAILY_SLOTS.map((s) => s.key), ['end']);
});

test('reorder renumbers, restoreDefaults keeps custom slots', async () => {
  const { api, config } = mk();
  await api.upsert({ key: 'handover', label: 'Handover' });
  await api.remove('start');
  assert.deepEqual((await api.move(0, 1)).order, ['end', 'lunch', 'handover']);
  assert.equal(api.def('lunch').n, 2);
  assert.equal((await api.move(0, -1)).reason, 'range');
  const r = await api.restoreDefaults();
  assert.ok(r.order.includes('start') && r.order.includes('handover'));
  assert.equal(config.DAILY_SLOTS.length, 4);
});

test('a viewer without permission cannot write', async () => {
  const { api, saved } = mk({}, [], { canEdit: () => false });
  await assert.rejects(() => api.upsert({ key: 'x', label: 'X' }), /forbidden/);
  assert.equal(saved.length, 0);
});
