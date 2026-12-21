---
name: integration-webhook-connector
description: Port outbound eventing — a BroadcastChannel bus that lets several dashboards on one origin hear each other's events for free while ignoring their own (no echo loop), a fire-and-forget webhook, and a list of connector targets each with its own URL, bearer key and event filter, with retries that back off on 5xx but never on a 4xx, abort timeouts, https enforcement, keys never rendered, and keys stripped from any snapshot. Use when sending events to other systems, adding webhooks, or syncing tabs of one app.
---

# Bus, webhook and connectors

Source: Company Work Dashboard v3.4-22 — `const BUS`, `fireWebhook()`,
`connAdd/Save/Toggle/Del()`, `CONFIG.CONNECTORS`. **Status: ported verbatim**, with
retries, timeouts and validation added.

## 1. Three routes, cheapest first

| Route | Reaches | Cost | Configuration |
|---|---|---|---|
| `createBus()` | **other dashboards on the same origin** | free, instant | none |
| `fireWebhook()` | one configured URL | one request | a URL |
| `dispatch()` | every subscribed connector | one request each | a list |

The bus is for *sibling apps*: a work dashboard, a recruitment dashboard and a booking
dashboard served from one origin hear each other with no server at all. It deliberately
ignores messages carrying its **own** app key — this app already knows what it just did,
and some platforms deliver a message back to its sender.

Keeping two tabs of the **same** app in step is a different problem, solved by the data
layer's realtime channel (`data-realtime-sync`).

## 2. API

| Member | Notes |
|---|---|
| `createBus({channel, appKey})` | `.emit` `.on` (returns unsubscribe) `.close` `.available` |
| `envelope(module, action, data)` | the stable payload every target parses |
| `add/update/toggle/remove(id)` / `rows()` | the connector list; keys never rendered |
| `validate(draft)` | `required` · `malformed` · `insecure` · unknown event |
| `targetsFor(type)` | enabled, and subscribed (empty filter = everything) |
| `fireWebhook(module, action, data)` | no retries — see §4.3 |
| `dispatch(type, module, action, data)` | fan-out; `{sent, failed, results}` |
| `test(id)` | one ping for the settings card |
| `sanitised()` | the list with keys blanked, for a snapshot |

## 3. Wiring

```js
const bus = createBus({ channel: CONFIG.BUS_CHANNEL, appKey: CONFIG.APP_KEY });
bus.on('task:stage', () => core.pull('tasks'));

const conn = createConnectors({ config: () => CONFIG, company: () => brand.company(),
  save: (p) => core.saveSettings(p), canEdit: isAdmin, audit: (e) => AUDIT.push(e) });

async function emit(type, module, action, data) {
  bus.emit(type, data);                                  // free
  conn.fireWebhook(module, action, data).catch(() => {}); // fire and forget
  const r = await conn.dispatch(type, module, action, data);
  if (r.failed.length) console.warn('connector delivery failed', r.failed);
}
```

## 4. Pitfalls already solved

1. **Echo loops.** A `BroadcastChannel` message can come back to its sender on some
   platforms; ignoring our own `appKey` stops an event bouncing forever — and is also the
   design: siblings, not self. Expecting it to sync two tabs of one app is the common
   misreading.
2. **Retrying a 4xx.** The target said no; retrying cannot help and may duplicate the
   event. Only 5xx and 429 are retried, with exponential backoff.
3. **A webhook failure blocking a save.** `fireWebhook` has no retries and is meant to be
   called without `await` — delivery must never be in the way of the user's write.
4. **A request with no timeout** hangs a tab until the OS gives up. Aborted at 8 s.
5. **`http://` targets.** A bearer key sent in clear text. Refused unless it is localhost.
6. **Rendering the stored key.** `rows()` reports `hasKey`, never the value.
7. **Keys in a backup.** `sanitised()` blanks them, matching what the source's `snapshot()`
   does for `GH_TOKEN`, `CF_API_TOKEN` and connector keys.
8. **A connector with no event filter** silently receiving nothing. Empty means
   *everything*, which is what people expect from a blank filter.
9. **One bad handler** on the bus killing the others — each runs in its own `try`.
10. **A missing `BroadcastChannel`** (older browser, Node) throwing at construction;
    `available` is false and `emit` is a no-op.

## 5. Reference

`reference/events.md` — the envelope, the event list, and the receiver's contract.

## 6. Test

```bash
npm test
```
