import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createRecordsRepository, createRecordCache, rowToDoc, batchByBytes,
  PAGE_SIZE, DELTA_OVERLAP_MS, IMPORT_BATCH_BYTES,
} from '../scripts/index.js';

const row = (id, o = {}) => ({ id, data: { title: `T ${id}`, ...(o.data || {}) }, rev: o.rev ?? 1,
  deleted: !!o.deleted, created_at: o.created_at || '2026-10-01T00:00:00Z',
  updated_at: o.updated_at || '2026-10-10T00:00:00Z' });

const mkDb = (rows = [], over = {}) => {
  const queries = []; const rpcs = [];
  return { queries, rpcs,
    select: async (q) => { queries.push(q);
      let out = rows.filter((r) => (q.deleted === false ? !r.deleted : true));
      if (q.since) out = out.filter((r) => r.updated_at > q.since);
      out = out.slice().sort((a, b) => (String(q.order).startsWith('updated_at.desc')
        ? b.updated_at.localeCompare(a.updated_at) : a.updated_at.localeCompare(b.updated_at)) || a.id.localeCompare(b.id));
      return out.slice(q.from, q.to + 1); },
    selectOne: async (q) => rows.find((r) => r.id === q.id) || null,
    rpc: async (name, params) => { rpcs.push({ name, params }); return over.rpc ? over.rpc(name, params) : 1; },
  };
};
const mk = (rows, over) => {
  const db = mkDb(rows, over);
  return { db, repo: createRecordsRepository({ scope: { workspaceId: 'w1', appKey: 'work' }, db, pageSize: over?.pageSize ?? PAGE_SIZE }) };
};

test('a row becomes a document with server metadata on top', () => {
  // timestamps are normalised to full ISO, so two sources cannot compare unequal
  assert.deepEqual(rowToDoc(row('a', { rev: 3 })),
    { title: 'T a', id: 'a', rev: 3, createdAt: '2026-10-01T00:00:00.000Z', updatedAt: '2026-10-10T00:00:00.000Z' });
  assert.equal(rowToDoc({ id: 'x', data: null, rev: 1, created_at: 'nope', updated_at: 'nope' }).createdAt, 'nope');
});

test('reads page to the end rather than stopping at the cap', async () => {
  const many = Array.from({ length: 25 }, (_, i) => row(`r${String(i).padStart(2, '0')}`));
  const h = mk(many, { pageSize: 10 });
  const docs = await h.repo.list('tasks');
  assert.equal(docs.length, 25);
  assert.equal(h.db.queries.length, 3);                 // 10 + 10 + 5
  assert.deepEqual([h.db.queries[0].from, h.db.queries[0].to], [0, 9]);
});

test('list hides tombstones; get reports them', async () => {
  const h = mk([row('a'), row('b', { deleted: true })]);
  assert.deepEqual((await h.repo.list('tasks')).map((d) => d.id), ['a']);
  assert.deepEqual(await h.repo.get('tasks', 'b'), { record: null, deleted: true });
  assert.deepEqual(await h.repo.get('tasks', 'zz'), { record: null, deleted: false });
  assert.equal((await h.repo.get('tasks', 'a')).record.id, 'a');
});

test('delta re-reads a window before the cursor so nothing is skipped', async () => {
  const h = mk([row('a', { updated_at: '2026-10-10T00:00:00Z' })]);
  await h.repo.delta('tasks', '2026-10-10T00:00:03Z');
  const since = h.db.queries[0].since;
  assert.equal(Date.parse('2026-10-10T00:00:03Z') - Date.parse(since), DELTA_OVERLAP_MS);
  assert.equal(since < '2026-10-10T00:00:03Z', true);
});

test('delta splits created, updated and deleted, and advances the cursor', async () => {
  const rows = [
    row('new', { created_at: '2026-10-20T00:00:00Z', updated_at: '2026-10-20T00:00:00Z' }),
    row('old', { created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-21T00:00:00Z' }),
    row('gone', { updated_at: '2026-10-22T00:00:00Z', deleted: true }),
  ];
  const h = mk(rows);
  const d = await h.repo.delta('tasks', '2026-10-19T00:00:00Z');
  assert.deepEqual(d.created.map((x) => x.id), ['new']);
  assert.deepEqual(d.updated.map((x) => x.id), ['old']);
  assert.deepEqual(d.deleted, ['gone']);
  assert.equal(d.cursor, '2026-10-22T00:00:00.000Z');
});

test('a first sync has no cursor and everything is created', async () => {
  const h = mk([row('a'), row('b')]);
  const d = await h.repo.delta('tasks', '');
  assert.equal(d.created.length, 2);
  assert.equal(d.updated.length, 0);
  assert.equal(h.db.queries[0].since, null);
});

test('an unparsable cursor is treated as no cursor, not as an error', async () => {
  const h = mk([row('a')]);
  const d = await h.repo.delta('tasks', 'not-a-date');
  assert.equal(h.db.queries[0].since, null);
  assert.equal(d.created.length, 1);
});

test('a cursor with nothing newer comes back unchanged', async () => {
  const h = mk([]);
  const d = await h.repo.delta('tasks', '2026-10-22T00:00:00Z');
  assert.deepEqual([d.created, d.updated, d.deleted, d.cursor], [[], [], [], '2026-10-22T00:00:00Z']);
});

test('upsert goes through the RPC and surfaces a conflict', async () => {
  const okRpc = mk([], { rpc: () => ({ status: 'ok', record: { id: 'a', title: 'T', rev: 2, createdAt: 'c', updatedAt: 'u' } }) });
  const r = await okRpc.repo.upsert('tasks', { id: 'a', title: 'T', rev: 1 });
  assert.deepEqual([r.status, r.record.rev, r.record.title], ['ok', 2, 'T']);
  assert.equal(okRpc.db.rpcs[0].name, 'record_upsert');
  assert.deepEqual(okRpc.db.rpcs[0].params.p_workspace, 'w1');

  const clash = mk([], { rpc: () => ({ status: 'conflict', record: { id: 'a', title: 'theirs', rev: 9, createdAt: 'c', updatedAt: 'u' } }) });
  const c = await clash.repo.upsert('tasks', { id: 'a', rev: 1 });
  assert.deepEqual([c.status, c.record.title, c.record.rev], ['conflict', 'theirs', 9]);
});

test('remove is a soft delete through the RPC', async () => {
  const h = mk([]);
  assert.deepEqual(await h.repo.remove('tasks', 'a'), { ok: true, id: 'a' });
  assert.deepEqual([h.db.rpcs[0].name, h.db.rpcs[0].params.p_id], ['record_delete', 'a']);
});

test('imports are batched by bytes, never splitting a row', () => {
  const rows = [{ id: 'a', blob: 'x'.repeat(100) }, { id: 'b', blob: 'y'.repeat(100) }, { id: 'c' }];
  const batches = batchByBytes(rows, 150);
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map((b) => b.map((r) => r.id)), [['a'], ['b', 'c']]);
  assert.deepEqual(batches.flat().map((r) => r.id), ['a', 'b', 'c']);
  assert.equal(batchByBytes([], 10).length, 0);
  const huge = batchByBytes([{ id: 'big', blob: 'z'.repeat(1000) }], 10);
  assert.equal(huge.length, 1);                        // one oversized row still goes alone
  assert.ok(IMPORT_BATCH_BYTES > 1e6);
});

test('import reports per-batch failures instead of failing as a block', async () => {
  let n = 0;
  const h = mk([], { rpc: (name, p) => { n += 1; if (n === 2) throw new Error('payload'); return p.p_rows.length; } });
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}`, blob: 'x'.repeat(100) }));
  const r = await h.repo.importRows('tasks', rows, { maxBytes: 250 });
  assert.equal(r.ok, false);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].batch, 1);
  assert.ok(r.imported > 0);
});

test('purge and reset are scoped RPCs', async () => {
  const h = mk([]);
  await h.repo.purgeDemo();
  await h.repo.resetAll();
  assert.deepEqual(h.db.rpcs.map((r) => r.name), ['records_purge_demo', 'records_reset']);
  assert.deepEqual(h.db.rpcs[0].params, { p_workspace: 'w1', p_app: 'work' });
});

test('the cache ignores a write older than what it holds', () => {
  const cache = createRecordCache();
  assert.equal(cache.put('tasks', { id: 'a', rev: 5, title: 'new' }), true);
  assert.equal(cache.put('tasks', { id: 'a', rev: 3, title: 'stale' }), false);
  assert.equal(cache.get('tasks', 'a').title, 'new');
  assert.equal(cache.put('tasks', { id: 'a', rev: 6, title: 'newer' }), true);
  assert.equal(cache.put('tasks', { rev: 9 }), false);     // no id
});

test('the cache applies a delta and reports what changed', () => {
  const cache = createRecordCache();
  cache.seed('tasks', [{ id: 'a', rev: 1 }, { id: 'b', rev: 1 }]);
  const n = cache.applyDelta('tasks', {
    created: [{ id: 'c', rev: 1 }], updated: [{ id: 'a', rev: 2 }], deleted: ['b', 'ghost'] });
  assert.equal(n, 3);                                      // c, a, b — 'ghost' was not held
  assert.deepEqual(cache.read('tasks').map((r) => r.id).sort(), ['a', 'c']);
  assert.equal(cache.get('tasks', 'a').rev, 2);
});

test('the cache is per module and reports its size', () => {
  const cache = createRecordCache();
  cache.seed('tasks', [{ id: 'a', rev: 1 }]);
  cache.seed('daily', [{ id: 'd1', rev: 1 }, { id: 'd2', rev: 1 }]);
  assert.deepEqual(cache.modules().sort(), ['daily', 'tasks']);
  assert.deepEqual([cache.size('tasks'), cache.size()], [1, 3]);
  cache.clear('tasks');
  assert.deepEqual([cache.size('tasks'), cache.size()], [0, 2]);
  cache.clear();
  assert.equal(cache.size(), 0);
});

test('seeding replaces rather than merging', () => {
  const cache = createRecordCache();
  cache.seed('tasks', [{ id: 'a', rev: 1 }]);
  cache.seed('tasks', [{ id: 'b', rev: 1 }]);
  assert.deepEqual(cache.read('tasks').map((r) => r.id), ['b']);
});
