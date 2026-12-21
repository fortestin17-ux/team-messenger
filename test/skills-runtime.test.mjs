/**
 * 46개 스킬이 런타임에서 실제로 동작하는지 — 스킬마다 최소 한 번은 진짜 호출을 검증합니다.
 * 실행: node --test test/skills-runtime.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSkillRuntime, attachOverrides, MODULES, createLocalDb } from '../skills-runtime.js';

const mem = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), _m: m }; };

const ACCOUNTS = {
  eric: { uid: 'eric', pw: 'admin1234', name: 'Eric Kang', role: 'admin', dept: '운영총괄', email: 'eric@example.com', initials: 'EK' },
  ys:   { uid: 'ys',   pw: 'admin1234', name: 'Yeonsoo Park', role: 'staff', dept: 'CS 1팀', email: 'ys@example.com', initials: 'YP' },
};

function make(who = 'eric', extra = {}) {
  let me = ACCOUNTS[who];
  const timers = [];
  const rt = attachOverrides(createSkillRuntime({
    storage: mem(), doc: null, win: null, noBroadcast: true, accounts: ACCOUNTS,
    origin: () => 'https://c-06-system-messenger.pages.dev',
    getSession: () => me, getCaps: () => ({ master: me && me.role === 'admin' }), getSlaMs: () => 10 * 60000,
    fetch: async () => { throw new TypeError('Failed to fetch'); },
    setTimer: (fn, ms) => { timers.push(fn); return timers.length; }, clearTimer: () => {},
    ...extra,
  }));
  rt._as = (w) => { me = ACCOUNTS[w]; };
  return rt;
}
const tick = () => new Promise((r) => setTimeout(r, 0));

test('46개 모듈이 전부 로드된다', () => {
  assert.equal(Object.keys(MODULES).length, 46);
  for (const [name, mod] of Object.entries(MODULES)) assert.ok(Object.keys(mod).length > 0, name);
});

test('auth: email-login · google-oauth · password-recovery · role-guard · company-routing', async () => {
  const rt = make();
  assert.equal((await rt.emailLogin.signIn('eric@example.com', 'admin1234')).ok, true);
  assert.equal((await rt.emailLogin.signIn('eric@example.com', 'bad')).reason, 'bad_credentials');
  assert.equal((await rt.google.start({ path: '/' })).ok, false);         // 공급자 미설정
  assert.equal((await rt.recovery.request('nobody@example.com')).ok, true);  // 존재 여부 비노출
  assert.equal(rt.guard.can('settings', 'update'), true);                  // admin
  rt._as('ys');
  assert.equal(rt.guard.can('messenger', 'read'), true);
  assert.equal(rt.guard.can('messenger', 'delete'), false);                // employee
  assert.equal(rt.guard.menuVisible('settings'), false);                    // adminOnly
  const d = await rt.company.decide('ys', '/');
  assert.equal(d.outcome, 'redirect'); assert.equal(d.path, '/c/messenger');
});

test('data: records-store · realtime-sync · pending-queue · demo-mode', async () => {
  const rt = make();
  await rt.saveInquiry({ id: 'q1', customer: 'Ann', subject: 'Pickup', status: 'new', createdAt: Date.now(), messages: [] });
  assert.equal(rt.cache.get('inquiries', 'q1').customer, 'Ann');
  assert.equal(rt.queue.length, 0);
  assert.ok(rt.sync.cursorOf('inquiries'));
  await rt.demo.enable({ expireHours: 0 });
  await rt.seedDemo();
  assert.equal(rt.inquiries().filter((q) => q.demo).length, 5);           // admin 은 데모를 본다
  rt._as('ys');
  assert.equal(rt.inquiries().filter((q) => q.demo).length, 0);           // 직원은 못 본다
  assert.equal(rt.inquiries().length, 1);
});

test('data: audit-log → setting-change-log, client-errors, file-storage, backup-restore', async () => {
  const rt = make();
  rt.event('messenger', 'reply', { id: 'q9', label: 'reply' });
  await rt.audit.flush();
  const page = rt.changeLog.page({}, { page: 0 });
  assert.ok(page.total >= 1);
  assert.ok(page.rows[0].summary && Array.isArray(page.rows[0].changes));
  const er = await rt.errors.report(new Error('boom'));
  assert.ok(er && (er.ok || er.reason !== undefined));
  const up = await rt.files.upload('settings', { name: 'a.txt', type: 'text/plain', size: 3, dataUrl: 'data:text/plain;base64,YWJj' });
  assert.equal(up.ok, true);
  assert.match((await rt.files.url(up.file.path)).url, /^data:/);
  const vid = await rt.video.upload({ name: 'guide.mp4', type: 'video/mp4', size: 10, dataUrl: 'data:video/mp4;base64,AAAA' });
  assert.equal(vid.ok !== false, true, JSON.stringify(vid));
  assert.equal(rt.video.source().kind, 'file');
  assert.match((await rt.video.view()).src || '', /^data:video/);
  await rt.saveInquiry({ id: 'q2', customer: 'Bo', subject: 'x', status: 'open', createdAt: Date.now(), messages: [] });
  const ex = rt.backup.export({});
  assert.ok(ex.text.includes('q2'));
  const plan = await rt.backup.plan(ex.text, { mode: 'merge' });
  assert.ok(plan.ok !== false, JSON.stringify(plan));
});

test('header: clock · search · language · notifications · theme', async () => {
  const rt = make();
  rt.clock.start();
  assert.ok(rt.clockView && /\d\d:\d\d/.test(rt.clockView.time));
  assert.equal(rt.tz.timeZone(), 'Asia/Seoul');
  await rt.saveInquiry({ id: 'q3', customer: 'Kenji Mori', subject: 'Alphard bags', status: 'new', createdAt: Date.now() - 20 * 60000, messages: [] });
  const hits = rt.search.flat('kenji');
  assert.equal(hits[0].id, 'q3');
  await rt.lang.set('en');
  assert.equal(rt.t('nav.messenger'), 'Unified Messenger');
  await rt.lang.set('ko');
  assert.equal(rt.t('nav.messenger'), '통합 메신저');
  const keys = rt.notify.build().map((n) => n.key);
  assert.ok(keys.includes('sla:q3') && keys.includes('new:q3'), keys.join(','));
  assert.equal(rt.notify.unseen(), keys.length);
  rt.notify.markAllSeen(); assert.equal(rt.notify.unseen(), 0);
  rt.theme.setPalette('warm'); assert.equal(rt.theme.palette, 'warm');
  rt.theme.setMode('light'); assert.equal(rt.theme.mode, 'light');
});

test('settings: notice · brand · timezone · font · overrides · menu · permissions', async () => {
  const rt = make();
  await rt.notice.publish('점검 공지', { expireHours: 1 });
  assert.equal(rt.notice.active().text, '점검 공지');
  assert.ok(rt.notify.build().some((n) => n.key.startsWith('an:')));
  await rt.brand.apply({ company: 'MESSENGER', system: 'Messenger Console', tagline: 'Ops' });
  assert.equal(rt.brand.view().system, 'Messenger Console');
  assert.equal((await rt.tz.apply({ timeZone: 'UTC', offsetMinutes: 30 })).ok, true);
  assert.equal(rt.tz.offsetMinutes(), 30);
  rt.font.preview('serif'); await rt.font.commit(); assert.equal(rt.font.key(), 'serif');
  rt.overrides.set(rt.lang.current, 'nav.messenger', '고객 메신저'); await rt.overrides.commit();
  assert.equal(rt.t('nav.messenger'), '고객 메신저');
  rt.menu.rename('messenger', 'Inbox'); rt.menu.move(1, -1); await rt.menu.commit();
  assert.equal(rt.nav.order()[0], 'messenger');
  rt.perms.set('employee', 'connectors', 'read', false); await rt.perms.commit();
  rt._as('ys');
  assert.equal(rt.guard.can('connectors', 'read'), false);
});

test('settings: staff · teams · perf · slots · demo · video · sound', async () => {
  const rt = make();
  assert.equal(rt.staff.rows().length, 2);
  assert.equal((await rt.teams.add('VIP Desk')).ok !== false, true);
  assert.ok(rt.teams.list().some((x) => x.value === 'VIP Desk'));
  assert.ok(rt.perf.items().length > 0);
  assert.ok(rt.slots.list().length >= 3);
  await rt.demo.enable({ expireHours: 3 }); assert.equal(rt.demo.on, true);
  assert.equal((await rt.video.setUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).ok !== false, true);
  assert.equal(rt.video.source().kind, 'url');
  assert.ok(rt.sound.triggers().includes('admin.notice') || rt.sound.TRIGGERS.includes('admin.notice'));
});

test('shell: layout · nav · toast/modal · dirty-guard · date-picker', async () => {
  const rt = make();
  rt.layout.setLayout('topnav'); assert.equal(rt.layout.layout, 'topnav');
  assert.ok(rt.nav.items('dashboard').length >= 5);
  rt.toaster.show('저장됨', 'ok'); rt.toaster.show('저장됨', 'ok');
  await tick();
  assert.equal(rt.toasts.length, 1); assert.equal(rt.toasts[0].count, 2);   // 중복은 카운터로
  rt.modals.open('x', { title: 'T' }); assert.equal(rt.modals.isOpen, true); rt.modals.close();
  let v = 1; rt.dirty.register('card', { read: () => v }); v = 2;
  assert.equal(rt.dirty.isDirty('card'), true);
  const p = rt.picker({ value: '2026-10-23' }); assert.ok(p.grid().length >= 28);
});

test('exports + integrations are wired (gated, configured, honest failures)', async () => {
  const rt = make();
  assert.equal(rt.printer.allowed(), true);
  const w = rt.word.build('<p>hi</p>', { title: 'Inquiries' });
  assert.ok(w.html.includes('hi'));
  assert.equal(await rt.gemini.has(), false);
  await rt.gemini.setKey('AIzaFAKEKEY1234567890');
  assert.equal(await rt.gemini.has(), true);
  assert.notEqual(rt.cfg.GEMINI_API_KEY, 'AIzaFAKEKEY1234567890');          // 저장값은 봉인됨
  const g = await rt.gemini.test(); assert.equal(g.ok, false);              // 네트워크 없음 → 정직한 실패
  assert.equal(rt.kv.configured().ok, false);
  assert.equal(rt.github.configured().ok, false);
  assert.ok(rt.drive.missing().length > 0);
  assert.equal(await rt.translate.has(), false);
  const add = await rt.hooks.add({ name: 'Ops', url: 'https://example.com/hook', events: [] });
  assert.ok(add.ok !== false, JSON.stringify(add));
  assert.equal(rt.hooks.rows().length, 1);
});

test('records adapter conflict detection', async () => {
  const db = createLocalDb(mem());
  const p = { p_workspace: 'w', p_app: 'a', p_module: 'm' };
  await db.rpc('record_upsert', { ...p, p_record: { id: '1', x: 1 } });
  const r = await db.rpc('record_upsert', { ...p, p_record: { id: '1', x: 2, rev: 9 } });
  assert.equal(r.status, 'conflict');
});
