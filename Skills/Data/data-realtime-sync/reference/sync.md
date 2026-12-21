# Sync

## Subscribe contract

```ts
subscribe({
  onChange(module: string): void,   // something changed in this module
  onReconnect(): void,              // the socket came back — assume everything was missed
  onError(error: Error): void,
}): () => void                      // unsubscribe
```

The payload is deliberately **not** passed: the module name is the whole message. A
subscriber that hands over the row invites a caller to use it.

Supabase sketch:

```js
const supabaseRealtime = (scope, h) => {
  const ch = sb.channel(`records:${scope.workspaceId}:${scope.appKey}`)
    .on('postgres_changes',
        { event: '*', schema: 'public', table: 'records', filter: `workspace_id=eq.${scope.workspaceId}` },
        (p) => h.onChange(p.new?.module || p.old?.module))
    .subscribe((status) => {
      if (status === 'SUBSCRIBED') h.onReconnect();
      if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') h.onError(new Error(status));
    });
  return () => sb.removeChannel(ch);
};
```

`SUBSCRIBED` fires on the first connect **and** on every reconnect, which is exactly the
"re-read everything" signal — the first read is the initial load, every later one is the
gap repair.

## Cursor

One `updated_at` per module, persisted:

```json
{ "tasks": "2026-10-22T09:00:00.000Z", "daily": "2026-10-21T18:00:00.000Z" }
```

Rules:

1. Move it **after** the delta is applied, never before.
2. Store it per **company** — `LSC('cursors')`, see `auth-company-routing`.
3. Reset it after a restore (`data-backup-restore`): restored rows can carry timestamps
   older than the cursor and would otherwise never be read.
4. Never hand-edit it forward. The overlap in `data-records-store` exists because
   timestamps are not perfectly ordered; skipping ahead loses rows silently.

## Modes

| `SYNC_MODE` | Realtime | Polling | Use |
|---|---|---|---|
| `realtime` | yes | yes, as a safety net | the default |
| `manual` | no | yes, at `POLL_INTERVAL_MS` | restricted networks, or debugging |

Polling runs in both. A socket reports itself open long after it has stopped delivering;
without a poll, the first sign is a user saying "it's stuck".

## Interaction with unsaved work

A sync can land while someone is typing. The rule the source follows: **do not repaint a
card that has unsaved changes** (`platform-dirty-guard`). Check `dirty.isDirty(id)` in your
`apply` handler and show "changed elsewhere" instead of overwriting the field.
