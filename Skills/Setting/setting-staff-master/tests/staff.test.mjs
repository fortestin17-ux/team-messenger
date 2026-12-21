import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStaffMaster, autoInitial } from '../scripts/index.js';

const EMP = [
  { code: 'ERIC', name: 'Eric', initial: 'C', team: 'Admin', active: true },
  { code: 'YS', name: 'YS', initial: 'T', team: 'Operations', active: true },
  { code: 'JH', name: 'Jeongha', initial: 'J', team: 'Sales', active: false },
];
const USERS = [
  { id: 'eric@co', uid: 'u1', role: 'admin', empCode: 'ERIC' },
  { id: 'ys@co', uid: 'u2', role: 'employee', empCode: 'YS' },
];
const mk = (over = {}, emp = EMP, users = USERS) => {
  const config = { EMPLOYEES: JSON.parse(JSON.stringify(emp)) };
  const saved = []; const audits = [];
  const api = createStaffMaster({ config: () => config, users: () => users,
    save: async (p) => saved.push(p), audit: (e) => audits.push(e),
    viewer: () => ({ uid: 'u9', empCode: 'ERIC' }), isAdmin: () => true, isManager: () => false, ...over });
  return { api, config, saved, audits, users };
};

test('lookups resolve by code, including for deactivated staff', () => {
  const { api } = mk();
  assert.equal(api.name('ERIC'), 'Eric');
  assert.equal(api.name('JH'), 'Jeongha');        // inactive, still resolves
  assert.equal(api.name('GONE'), 'GONE');
  assert.equal(api.initial('ERIC'), 'C');
  assert.deepEqual(api.active().map((e) => e.code), ['ERIC', 'YS']);
});

test('the account link is the account empCode, not the staff row', () => {
  const { api } = mk();
  assert.equal(api.accountOf('ERIC').id, 'eric@co');
  assert.equal(api.accountOf('JH'), null);
  assert.equal(api.mine().code, 'ERIC');
});

test('code validation: required, format, duplicate', () => {
  const { api } = mk();
  assert.equal(api.validate({ name: 'X' }).errors[0].code, 'required');
  assert.equal(api.validate({ code: 'a b', name: 'X' }).errors[0].code, 'format');
  assert.equal(api.validate({ code: 'ERIC', name: 'X' }, { isNew: true }).errors[0].code, 'duplicate');
  assert.equal(api.validate({ code: 'ERIC', name: 'X' }, { isNew: false }).ok, true);
  assert.equal(api.validate({ code: 'NEW', name: '' }).errors[0].code, 'required');
  assert.equal(api.validate({ code: 'NEW', name: 'X', initial: 'ABC' }).errors[0].code, 'tooLong');
});

test('the initial is derived from the name but never overwrites an explicit one', async () => {
  assert.equal(autoInitial('  minkyung'), 'M');
  assert.equal(autoInitial(''), '');
  const { api } = mk();
  await api.upsert({ code: 'MK', name: 'Minkyung' });
  assert.equal(api.get('MK').initial, 'M');
  await api.upsert({ code: 'MK2', name: 'Minkyung', initial: 'k2' });
  assert.equal(api.get('MK2').initial, 'K2');
});

test('upsert trims, upper-cases the code and preserves an existing signature', async () => {
  const { api, saved } = mk();
  await api.upsert({ code: 'ERIC', name: 'Eric', sign: 'data:image/png;base64,AAA' });
  await api.upsert({ code: '  eric  ', name: '  Eric K  ', team: 'Admin' });
  assert.equal(api.get('ERIC').name, 'Eric K');
  assert.equal(api.get('ERIC').sign, 'data:image/png;base64,AAA');
  assert.equal(saved.length, 2);
});

test('a manager sees only staff who are not above them', () => {
  const { api } = mk({ isAdmin: () => false, isManager: () => true });
  assert.deepEqual(api.rows().map((r) => r.code), ['YS', 'JH']);
  assert.equal(api.rows()[0].canReorder, false);
  assert.deepEqual(mk().api.rows().map((r) => r.code), ['ERIC', 'YS', 'JH']);
});

test('delete guards: never yourself, never the last admin', () => {
  const self = mk({ viewer: () => ({ uid: 'u1', empCode: 'ERIC' }) });
  assert.deepEqual(self.api.canDelete('ERIC').reason, 'self');
  const { api } = mk();
  assert.equal(api.canDelete('ERIC').reason, 'lastAdmin');
  assert.equal(api.canDelete('YS').ok, true);
  assert.equal(api.canDelete('JH').linked, null);
});

test('removal deletes the account first and aborts if that fails', async () => {
  const { api, config } = mk();
  const r1 = await api.remove('YS', { deleteAccount: async () => { throw new Error('auth down'); } });
  assert.equal(r1.reason, 'accountDelete');
  assert.ok(config.EMPLOYEES.some((e) => e.code === 'YS'));

  const deleted = [];
  const r2 = await api.remove('YS', { deleteAccount: async (a) => deleted.push(a.uid) });
  assert.deepEqual([r2.ok, r2.deletedAccount, deleted], [true, true, ['u2']]);
  assert.ok(!config.EMPLOYEES.some((e) => e.code === 'YS'));
});

test('a linked staff member cannot be removed without an account handler', async () => {
  const { api } = mk();
  assert.equal((await api.remove('YS')).reason, 'needAccountHandler');
});

test('unlinked staff are removed with no account call', async () => {
  const { api, config, audits } = mk();
  const r = await api.remove('JH');
  assert.deepEqual([r.ok, r.deletedAccount], [true, false]);
  assert.equal(config.EMPLOYEES.length, 2);
  assert.equal(audits.at(-1).targetId, 'emp:JH');
});

test('deactivating keeps the record and its history lookups', async () => {
  const { api } = mk();
  await api.setActive('YS', false);
  assert.equal(api.get('YS').active, false);
  assert.equal(api.name('YS'), 'YS');
  assert.ok(!api.active().some((e) => e.code === 'YS'));
  assert.equal((await api.setActive('NOPE', false)).reason, 'missing');
});

test('reorder is admin-only and bounded', async () => {
  const { api, config } = mk();
  assert.equal((await api.move(0, -1)).reason, 'range');
  assert.deepEqual((await api.move(0, 1)).order, ['YS', 'ERIC', 'JH']);
  assert.equal(config.EMPLOYEES[0].code, 'YS');
  const mgr = mk({ isAdmin: () => false, isManager: () => true });
  assert.deepEqual(await mgr.api.move(0, 1), { ok: false, reason: 'forbidden' });
});

test('signatures must be a data URL and can be cleared', async () => {
  const { api } = mk();
  assert.equal((await api.setSignature('ERIC', 'https://cdn/sig.png')).reason, 'format');
  await api.setSignature('ERIC', 'data:image/png;base64,AAA');
  assert.equal(api.rows()[0].hasSign, true);
  await api.setSignature('ERIC', '');
  assert.equal(api.rows()[0].hasSign, false);
});

test('audit1 reports both drift cases', () => {
  const users = [...USERS, { id: 'ghost@co', uid: 'u3', role: 'employee', empCode: 'NOPE' }];
  const { api } = mk({}, EMP, users);
  assert.deepEqual(api.audit1(), { orphanAccounts: ['ghost@co'], unlinkedStaff: ['JH'] });
});

test('a viewer with no role cannot write', async () => {
  const { api, saved } = mk({ isAdmin: () => false, isManager: () => false });
  assert.deepEqual(await api.upsert({ code: 'X', name: 'X' }), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await api.remove('JH'), { ok: false, reason: 'forbidden' });
  assert.equal(saved.length, 0);
});
