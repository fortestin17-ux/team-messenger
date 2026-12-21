import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createCompanyRouter, companySlugFromPath, companyPath, companyUrl, readSlug,
  scopedKey, SELECT_COMPANY_PATH, COMPANY_SCOPED_KEYS, SHARED_KEYS,
} from '../scripts/index.js';

const LUVIA = { id: 'w1', slug: 'acme', name: 'Acme Co' };
const MESSENGER = { id: 'w2', slug: 'messenger', name: 'Messenger' };
const mk = (memberships = {}, companies = []) => createCompanyRouter({
  resolveWorkspace: async (uid, app, slug) => (memberships[`${uid}:${slug}`] || null),
  listMyWorkspaces: async () => companies,
});

test('the path parser accepts only valid slugs', () => {
  assert.equal(companySlugFromPath('/c/acme'), 'acme');
  assert.equal(companySlugFromPath('/c/Messengertour'), 'acme');      // case normalised
  assert.equal(companySlugFromPath('/c/messenger/tasks'), 'messenger');    // deeper path
  assert.equal(companySlugFromPath('/'), null);
  assert.equal(companySlugFromPath(SELECT_COMPANY_PATH), null);
  assert.equal(companySlugFromPath('/c/'), null);
  assert.equal(companySlugFromPath('/c/a'), null);                     // too short
  assert.equal(companySlugFromPath('/c/..'), null);
  assert.equal(companySlugFromPath('/c/x/../y'), null);                // only the first segment
  assert.equal(companySlugFromPath('/c/%E0%A4%A'), null);              // malformed escape
  assert.equal(companySlugFromPath('/c/UPPER_CASE!'), null);
});

test('path and url builders refuse junk', () => {
  assert.equal(companyPath('messenger'), '/c/messenger');
  assert.equal(companyPath('../etc'), '/');
  assert.equal(companyUrl('messenger', 'https://app.test'), 'https://app.test/c/messenger');
  assert.equal(readSlug(' MESSENGER '), 'messenger');
});

test('a valid slug the user belongs to is ready', async () => {
  const r = await mk({ 'u1:acme': LUVIA }).decide('u1', '/c/acme');
  assert.deepEqual([r.outcome, r.slug, r.canonical], ['ready', 'acme', '/c/acme']);
});

test("another company's slug does not leak — it redirects to your own", async () => {
  const r = await mk({ 'u1:acme': LUVIA }, [LUVIA]).decide('u1', '/c/messenger');
  assert.deepEqual([r.outcome, r.path], ['redirect', '/c/acme']);
  assert.equal(r.workspace, undefined);
});

test('no membership at all means no workspace', async () => {
  assert.deepEqual((await mk({}, []).decide('u9', '/c/messenger')).reason, 'no_workspace');
  assert.equal((await mk({}, []).decide('u9', '/')).outcome, 'none');
});

test('one company elsewhere redirects; one company already there and refused does not loop', async () => {
  assert.equal((await mk({}, [LUVIA]).decide('u1', '/')).outcome, 'redirect');
  const stuck = await mk({}, [LUVIA]).decide('u1', '/c/acme');
  assert.deepEqual([stuck.outcome, stuck.reason], ['none', 'no_workspace']);
});

test('several companies land on the chooser', async () => {
  const r = await mk({}, [LUVIA, MESSENGER]).decide('u1', '/');
  assert.deepEqual([r.outcome, r.path], ['choose', SELECT_COMPANY_PATH]);
  assert.equal(r.companies.length, 2);
});

test('a member of several who names one of them goes straight in', async () => {
  const r = await mk({ 'u1:messenger': MESSENGER }, [LUVIA, MESSENGER]).decide('u1', '/c/messenger');
  assert.equal(r.outcome, 'ready');
  assert.equal(r.workspace.id, 'w2');
});

test('the chooser offers real links', () => {
  const links = mk().chooserLinks([LUVIA, MESSENGER], 'https://app.test');
  assert.deepEqual(links[0], { slug: 'acme', name: 'Acme Co', path: '/c/acme', url: 'https://app.test/c/acme' });
  assert.equal(links[1].path, '/c/messenger');
});

test('canonicalise lower-cases without reloading, and no-ops when already canonical', () => {
  const calls = [];
  const history = { state: { a: 1 }, replaceState: (s, t, u) => calls.push(u) };
  const r = mk().canonicalise({ pathname: '/c/Messengertour', search: '?q=1', hash: '#tasks' }, history);
  assert.equal(r, '/c/acme');
  assert.deepEqual(calls, ['/c/acme?q=1#tasks']);
  assert.equal(mk().canonicalise({ pathname: '/c/acme' }, history), null);
  assert.equal(mk().canonicalise({ pathname: '/' }, history), null);
});

test('switching company is a real navigation, not a client-side route', () => {
  const assigned = [];
  const r = mk().switchTo('messenger', { assign: (p) => assigned.push(p) });
  assert.deepEqual([r.ok, r.path, r.reload], [true, '/c/messenger', true]);
  assert.deepEqual(assigned, ['/c/messenger']);
  assert.deepEqual(mk().switchTo('../x', {}), { ok: false, reason: 'badSlug' });
});

test('company-scoped keys carry the workspace id; shared ones are listed apart', () => {
  assert.equal(scopedKey('APP:work:pending', 'w1'), 'APP:work:pending:w1');
  assert.equal(scopedKey('APP:work:pending', null), 'APP:work:pending:none');
  for (const k of ['pending', 'cmtSeen', 'ntSeen', 'ntDropped', 'taskBackups']) {
    assert.ok(COMPANY_SCOPED_KEYS.includes(k), `${k} must be scoped`);
  }
  for (const k of ['theme', 'lang', 'layoutMode']) {
    assert.ok(SHARED_KEYS.includes(k), `${k} must stay shared`);
    assert.ok(!COMPANY_SCOPED_KEYS.includes(k));
  }
});
