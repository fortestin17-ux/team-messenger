---
name: data-realtime-sync
description: Port realtime sync done safely — treating realtime events as hints to re-read rather than as data, delta pulls that move the cursor only after the delta is applied, debounced coalescing of event bursts, a full re-read after any reconnect because missed events are invisible, exponential backoff while failing, polling as a safety net for a socket that is open but dead, and per-module retry. Use when wiring realtime subscriptions, a sync cursor, or background refresh in a dashboard.
---

# Realtime sync

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/realtime.ts`,
`records.delta()`, the sync mode in `core.ts`. **Status: ported verbatim.**

## 1. Realtime is a hint, not data

Events are dropped on a flaky connection, delivered twice, arrive out of order, and stop
arriving on a socket that is still "open". Treating an event's payload as the new state is
how a client ends up confidently wrong.

So an event does exactly one thing: **mark a module dirty**. The delta pull — idempotent,
ordered, overlapped (`data-records-store`) — is what actually updates anything.

That single rule removes every ordering bug at once, and it is why the same code path
serves realtime, polling and the manual "Sync all" button.

## 2. API

| Member | Notes |
|---|---|
| `start()` / `stop()` | subscribes, polls, cleans up |
| `state` | `{status, mode, failures, lastAt, pending, inFlight, cursors, error}` |
| `markDirty(module?)` | what an event does; no argument = everything |
| `syncAll()` / `flush()` | the manual button / drain the debounce now |
| `cursorOf(m)` / `resetCursors(m?)` | after a restore, or when a cursor is suspect |
| `onVisibility(hidden)` | stop polling in a hidden tab, catch up on return |

Status: `idle` · `live` · `polling` · `reconnecting` · `error`.

## 3. Wiring

```js
const sync = createSync({
  modules: DATA_MODULES, pull: (m, c) => records.delta(m, c),
  apply: (delta, m) => { cache.applyDelta(m, delta); render(); },
  subscribe: ({ onChange, onReconnect, onError }) => supabaseRealtime(scope, { onChange, onReconnect, onError }),
  config: () => CONFIG, storage: localStorage, storageKey: LSC('cursors'),   // per company
  onState: (s) => paintSyncPill(s),
});

sync.start();
document.addEventListener('visibilitychange', () => sync.onVisibility(document.hidden));
syncAllBtn.onclick = () => sync.syncAll();
```

## 4. Pitfalls already solved

1. **Using the event payload.** §1. Everything else here follows from not doing it.
2. **Moving the cursor before applying the delta.** A failure after that loses those rows
   permanently — they are behind the cursor and will never be read again.
3. **A reconnect treated as normal.** Events during the gap are *invisible*: there is no
   error and no gap marker. Any reconnect re-reads everything.
4. **An event burst becoming N pulls.** A bulk assignment fires one event per task;
   debounced to one pull.
5. **Overlapping pulls** apply deltas out of order. One drain at a time; a second request
   waits.
6. **Hammering a dead server** every 5 s. Backoff 1 → 2 → 5 → 10 → 30 s while failing.
7. **A silently dead socket.** Polling continues even in realtime mode, as the safety net.
8. **A hidden tab polling** for hours in the background — stopped, then caught up on
   return.
9. **One module's failure losing the others.** Per-module results; a failed module is put
   back in the dirty set and retried.
10. **A shared cursor key.** Company A's cursor would skip company B's history. Scope it
    (`auth-company-routing`).

## 5. Reference

`reference/sync.md` — the subscribe contract, the cursor, and the mode table.

## 6. Test

```bash
npm test
```
