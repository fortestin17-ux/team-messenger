# Adapter

```ts
interface Db {
  select(q: { workspaceId, appKey, module, deleted?, since?, order, from, to }): Promise<Row[]>;
  selectOne(q: { workspaceId, appKey, module, id }): Promise<Row | null>;
  rpc(name: string, params: object): Promise<any>;
}
type Row = { id, data, rev, deleted, created_at, updated_at };
```

Three methods, so the store runs on Supabase, on a REST endpoint, or on an in-memory fake
in tests.

## Supabase

```js
const supabaseAdapter = {
  select: async ({ workspaceId, appKey, module, deleted, since, order, from, to }) => {
    let q = sb.from('records')
      .select('id, data, rev, created_at, updated_at, deleted')
      .eq('workspace_id', workspaceId).eq('app_key', appKey).eq('module', module);
    if (deleted === false) q = q.eq('deleted', false);
    if (since) q = q.gt('updated_at', since);
    for (const part of order.split(',')) {
      const [col, dir] = part.split('.');
      q = q.order(col, { ascending: dir !== 'desc' });
    }
    const { data, error } = await q.range(from, to);
    if (error) throw error;
    return data;
  },
  selectOne: async ({ workspaceId, appKey, module, id }) => {
    const { data, error } = await sb.from('records')
      .select('id, data, rev, created_at, updated_at, deleted')
      .eq('workspace_id', workspaceId).eq('app_key', appKey).eq('module', module).eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  rpc: async (name, params) => {
    const { data, error } = await sb.rpc(name, params);
    if (error) throw error;
    return data;
  },
};
```

## Table

```sql
create table public.records (
  workspace_id uuid not null,
  app_key      text not null,
  module       text not null,
  id           text not null,
  data         jsonb not null default '{}'::jsonb,
  rev          integer not null default 1,
  deleted      boolean not null default false,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid, updated_by uuid,
  primary key (workspace_id, app_key, module, id)
);
create index on public.records (workspace_id, app_key, module, updated_at);
```

Shape, not a drop-in. The composite primary key is what makes "the same id in two
companies" legal and is the reason company isolation is a `where` clause rather than a
convention.

The index on `updated_at` is what makes `delta` cheap; without it every sync is a table
scan of the module.

## RPCs

| RPC | Does |
|---|---|
| `record_upsert(workspace, app, module, record)` | assigns `rev = rev + 1` and `updated_at`; returns `{status, record}` with `status = 'conflict'` when the submitted `rev` is stale |
| `record_delete(workspace, app, module, id)` | sets `deleted = true`, bumps `updated_at` |
| `record_import(workspace, app, module, rows)` | bulk upsert; returns the count |
| `records_purge_demo(workspace, app)` | hard-deletes `data->>'demo' = 'true'` |
| `records_reset(workspace, app)` | hard-deletes everything in scope |

Writes go through RPCs so the server owns `rev` and the timestamps. A client-assigned
revision means two clients with skewed clocks overwrite each other and neither sees a
conflict.

## Tombstones

A deleted row stays, with `deleted = true`. It is how every other client learns the row is
gone. The cost is that tombstones accumulate — the source's own project carried 189
tombstones against 36 live records.

Prune them only when **every** client has a cursor past them. A tombstone deleted too
early resurrects the row on the next full sync from a stale client.
