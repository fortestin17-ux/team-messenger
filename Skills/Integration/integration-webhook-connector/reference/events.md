# Events

## Envelope

```json
{ "company": "Company", "app": "work", "appId": "",
  "module": "tasks", "action": "stage",
  "event": "task:stage",
  "data": { "taskId": "60928_2343 XA", "to": "approved" },
  "at": "2026-10-22T09:00:00Z" }
```

`event` is added by `dispatch`; `fireWebhook` sends the envelope without it, which is what
the source's single webhook has always sent. Keep both shapes stable — receivers parse
them.

## Types

| Type | Fired when |
|---|---|
| `task:new` | a task is created |
| `task:stage` | a stage transition (`module-task-stages`) |
| `task:comment` | a comment is added (`module-task-comments`) |
| `planner:new` | a calendar entry is created |
| `daily:save` | a daily report is filed |
| `assign:approved` | a draft becomes tasks (`module-task-assign`) |
| `config:updated` | settings changed — tells other tabs to re-read |
| `bus` | anything else, including the connector test ping |

A connector with an **empty** `events` list receives all of them.

## The bus is cross-app, not cross-tab

```
app "work"      --emit-->  channel  -->  app "recruit"   heard
app "work"      --emit-->  channel  -->  app "work"      ignored
```

The filter is `app === appKey`. Two dashboards on one origin share a channel name and hear
each other; a second tab of the same dashboard does not, because it would be hearing
itself. For that, subscribe to the data layer's realtime changes.

## Receiver contract

```
POST <connector.url>
Authorization: Bearer <connector.key>      (when a key is set)
Content-Type: application/json
→ 2xx  accepted
→ 4xx  rejected — NOT retried
→ 5xx / 429  retried twice, 200 ms then 400 ms
```

Receivers should be **idempotent**: a retried 5xx can deliver the same event twice. Key on
`app + module + data.id + at`.

## What must never be in `data`

* Attachment bytes — send the path, or a signed URL the receiver can fetch.
* Scores — they are admin-gated (`module-performance-index`); a webhook bypasses RLS.
* Anything from `workspace_secrets`.

A webhook leaves the security boundary. Decide per event what a third party may see, and
send that rather than the whole record.

## Storage

Connectors live in `CONFIG.CONNECTORS` — the shared settings row, which means the
**bearer key is readable by anyone who can read settings**. For a key that matters, put the
delivery behind a server function and keep the key there (the same conclusion as
`integration-gemini-ai` §2).

`sanitised()` blanks every key, and the snapshot builder must use it: a backup pushed to a
git repo otherwise carries every connector key in plain text.
