# Team Messenger

A unified inbox and operations console for customer messaging. Inquiries from Facebook Messenger, WhatsApp, LINE and manual entries arrive in one place, with SLA tracking, team assignment, reply templates and a dashboard.

**Stack:** Node.js 18+ · Express (single-file server, no database) · React 18 in-browser (Babel) single-page console · modular skill library (46 ES modules) · optional Supabase for accounts

## Run it now — no database needed

```bash
npm install
npm start          # http://localhost:3000
```

Open the URL and sign in with a demo account (password `admin1234`): `alex` (admin), `sam`, `jo` or `min` (staff). With no channel credentials the console shows sample inquiries, so every screen can be explored. The server keeps data in memory; set `STORE_FILE=./store.json` to persist it to a file.

## Features

- Unified inbox across channels with search, hide/restore and manual inquiry entry.
- Live updates over server-sent events; reply from the console to the original channel.
- SLA monitor with breach and near-breach counts, response-time stats and hourly charts.
- Team board with roles and per-person permissions (API management, replies, manager).
- Reply templates, connector and API-key centre, webhook endpoints.
- Skill library: sign-in (email, Google), roles, language switcher (11 languages), themes, brand and logo settings, notifications, backups, audit log, integrations.

## Configuration

Environment variables for `npm start`:

| Variable | Purpose |
|---|---|
| `PORT` | Server port (default 3000) |
| `DASHBOARD_TOKEN` | Bearer token the console uses for `/api/*`. **Change it** (default `change-me-token`) |
| `PUBLIC_BASE` | Public URL, used to show the webhook URL |
| `ALLOWED_ORIGINS` | Comma-separated CORS origins |
| `SLA_MINUTES` | First-response target (default 10) |
| `STORE_FILE` | Persist state to this JSON file |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Optional: enable Supabase account sign-in |
| `GRAPH_BASE` | Messenger Graph API base URL |

Channel credentials are entered in the console under Connectors.

## API

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Status (no auth) |
| GET/POST | `/webhook` | Channel event intake |
| GET | `/api/inquiries`, `/api/inquiries/:id` | List and read inquiries |
| POST | `/api/inquiries/:id/reply` | Send a reply |
| POST | `/api/inquiries/hide` | Hide several inquiries |
| POST | `/api/manual-inquiry` | Add an inquiry by hand |
| GET | `/api/stream` | Live event stream |
| GET | `/api/stats` | Dashboard statistics |
| GET/PUT/DELETE | `/api/channels[/:id]` | Channel credentials |
| GET/POST | `/api/connectors`, `/api/connectors/sync` | Connection status and sync |

Authenticate with `Authorization: Bearer <DASHBOARD_TOKEN>`.

## Tests

```bash
npm test             # server end-to-end tests against a mock Graph API
npm run test:skills  # skill library tests
```
