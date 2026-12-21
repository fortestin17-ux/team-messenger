# System-Task skill library

58 self-contained skill packages, split out of the Company Work Dashboard v3.4-22.

Each folder is **both** a skill a VS Code + Claude session can load **and** a library you
can copy into another system: framework-free ESM under `scripts/`, with no dependencies,
no build step and no import of this repo.

```
<skill>/
  SKILL.md        frontmatter + port guide: what it does, the API, the pitfalls
  scripts/        the library — plain ESM, zero dependencies
  reference/      schema, limits, SQL, the detail SKILL.md links to
  tests/          node:test, runs with `npm test`
  package.json    exports ./scripts/index.js
  CHANGELOG.md
```

## Using one

```bash
cd skills/module-task-id && npm test          # 830 assertions across the library, all green
```

```js
import { createTaskIds } from './skills/module-task-id/scripts/index.js';
```

Nothing is installed and nothing is bundled: copy the folder, or import the file.

## How to read a SKILL.md

Every one follows the same shape, and the two sections worth reading first are:

* **§1** — the single decision the feature turns on, stated plainly.
* **Pitfalls already solved** — the bugs this code has met, kept as numbered facts. That
  section is the reason to port the code rather than rewrite it.

A *Status* line says whether the behaviour is `ported verbatim` from the dashboard,
`generalised`, or `new`. Constants, thresholds and tie-breaks are the source's; where the
kit deviates, the `reference/` file says so.

## The 58


### Header

What sits across the top of every screen.


| Skill | What it covers |
|---|---|
| [`header-clock`](header-clock/) | Port the dashboard header clock — one app-wide clock built from a configured IANA time zone plus a ±720-minute offset, boundary-aligned ticking (no… |
| [`header-global-search`](header-global-search/) | Port the header search box — one scorer shared by every module (exact > prefix > contains, weighted by field), AND semantics across words, per-module… |
| [`header-language-switcher`](header-language-switcher/) | Port the dashboard header's flag language switcher — 11 locales (en/zh/ar/vi/yue/pa/el/it/hi/tl/ko) drawn as inline SVG flags, endonym labels, RTL… |
| [`header-notification-center`](header-notification-center/) | Port the header bell — notifications that are DERIVED from live data instead of stored in a table, with stable per-item keys, per-viewer read marks,… |
| [`header-theme-mode`](header-theme-mode/) | Port the header's day/night switch and the "customer picks their background colour (3 options)" palette setting — a data-theme + data-palette pair on… |


### Shell

The frame the modules render inside.


| Skill | What it covers |
|---|---|
| [`shell-layout-switch`](shell-layout-switch/) | Port the "switch side bar <-> top bar" control and everything tangled with it — a persisted layout mode on html[data-layout], a persisted desktop… |
| [`shell-sidebar-nav`](shell-sidebar-nav/) | Port the module registry that drives the sidebar, the permission matrix and the router at once — ordering that puts the admin's saved arrangement… |
| [`shell-toast-modal`](shell-toast-modal/) | Port the dashboard's toast, modal and confirm primitives — toasts that dedupe a repeated message into a counter instead of stacking, severity-based… |


### Platform

Cross-cutting runtime pieces every feature uses.


| Skill | What it covers |
|---|---|
| [`platform-date-time-picker`](platform-date-time-picker/) | Port the self-drawn deadline picker that replaces `<input type="datetime-local">` — month and weekday names in the app's chosen language (not the… |
| [`platform-dirty-guard`](platform-dirty-guard/) | Port the "unsaved changes" guard for a screen made of many independent cards — per-card dirty state against a committed baseline, an aggregate count… |
| [`platform-i18n-engine`](platform-i18n-engine/) | Port the translation runtime — `{{var}}` interpolation, a language fallback chain that never prints a raw key mid-sentence, lazily loaded language… |


### Settings

One folder per Settings card. All of them write workspace settings.


| Skill | What it covers |
|---|---|
| [`setting-admin-notice`](setting-admin-notice/) | Port the single admin broadcast — one 280-character notice stored as a setting (no table, no fan-out job), shown red and first in every notification… |
| [`setting-brand`](setting-brand/) | Port Settings › Brand — logo upload (4 MB ceiling, raster downscaled to 256 px, SVG kept as-is), company name, system name and tagline, with the rule… |
| [`setting-change-log`](setting-change-log/) | Port Settings › Change history — the audit-trail viewer with before/after field diffs, filters by action, module, actor and date range, free-text… |
| [`setting-daily-slots`](setting-daily-slots/) | Port Settings › Daily report items — the boxes staff fill in each day, with a stable key and an editable label so renaming costs no migration, a due… |
| [`setting-demo-mode`](setting-demo-mode/) | Port demo/sample-data mode — a visibility gate so demo rows reach administrators only (staff always see live data), an expiry DERIVED from stored… |
| [`setting-font`](setting-font/) | Port Settings › Font — one stored key driving one CSS variable for the whole app, four shipped stacks (Default / Rounded / Serif / Compact) that each… |
| [`setting-language-overrides`](setting-language-overrides/) | Port Settings › Language — an admin rewords any UI string per language, stored as a layer over the shipped dictionary so the original is never lost,… |
| [`setting-perf-items`](setting-perf-items/) | Port Settings › Rating items — a task scoring scheme defined as configuration rather than code, where each item carries a maximum and an auto rule… |
| [`setting-permissions`](setting-permissions/) | Port Settings › Permissions — a role × module × action grant matrix (read/create/update/delete) with per-role rows rather than per-account overrides,… |
| [`setting-sidebar-menu`](setting-sidebar-menu/) | Port Settings › Sidebar control — reorder modules with up/down arrows, rename them, hide them, all on a draft that is written as one patch of… |
| [`setting-staff-master`](setting-staff-master/) | Port Settings › Staff master — the people list every other module refers to by code, kept deliberately separate from login accounts and linked only… |
| [`setting-team-roles`](setting-team-roles/) | Port the editable team list behind a Staff master's Team dropdown — a fixed enum customers can change, that seeds itself on first edit, keeps legacy… |
| [`setting-timezone`](setting-timezone/) | Port Settings › Time zone — a short allow-list of IANA zones plus a ±720-minute nudge, validated rather than silently clamped, with the short label… |
| [`setting-video-guide`](setting-video-guide/) | Port the "Video User Guide — URL or upload a video file (up to 200 MB)" setting — a provider-aware URL parser (YouTube/Vimeo/Loom to a… |


### Auth and tenancy

Getting in, and which company you are in once you are.


| Skill | What it covers |
|---|---|
| [`auth-company-routing`](auth-company-routing/) | Port multi-company (multi-tenant) routing on one deployment and one domain — the company chosen by the URL path /c/{slug}, with the slug treated as a… |
| [`auth-email-login`](auth-email-login/) | Port email + password sign-in — the four-way failure classification (bad_credentials / rate_limited / network / unknown) that decides what the user… |
| [`auth-google-oauth`](auth-google-oauth/) | Port "Sign in with Google" — building an exact redirect URL from the live origin (the usual cure for redirect_uri_mismatch), reading the returned… |
| [`auth-password-recovery`](auth-password-recovery/) | Port the forgot-password flow — a request step whose answer is identical whether or not the account exists, reading the recovery fragment before the… |
| [`auth-role-guard`](auth-role-guard/) | Port the runtime permission check — can(user, module, action) with the manager rule (any grant on a module means full CRUD inside it), a display role… |


### Feature modules

The seven sidebar modules, split by the decisions inside them.


| Skill | What it covers |
|---|---|
| [`module-daily-report`](module-daily-report/) | Port the daily report — fixed boxes (start / lunch / end) filed per person per day, keyed by a deterministic id so saving is an upsert and a retried… |
| [`module-ideas-box`](module-ideas-box/) | Port the idea box — a low-friction place to drop a thought with optional links and files before it is a task, as its own record type but borrowing… |
| [`module-monthly-report`](module-monthly-report/) | Port the printable monthly performance report — tasks grouped by the month they were approved (not by deadline), per-task scores totalled, signature… |
| [`module-performance-index`](module-performance-index/) | Port the performance index — per-person statistics over a window (submitted, approved, on-time rate, overdue, average turnaround, points from the… |
| [`module-task-assign`](module-task-assign/) | Port batch task assignment — a draft that is edited, reordered, auto-spread over working days and validated before anyone is notified, approved into… |
| [`module-task-backup`](module-task-backup/) | Port named task backup sets — snapshots parked in the browser before clearing a board, with one snapshot per Task ID (re-adding replaces rather than… |
| [`module-task-comments`](module-task-comments/) | Port task comments with per-viewer unread badges — read state kept in the viewer's own browser as the newest-seen timestamp rather than a read_by… |
| [`module-task-history`](module-task-history/) | Port the task list — the autoScore ordering that blends importance, priority, deadline proximity and stage into one number so the top of the list is… |
| [`module-task-id`](module-task-id/) | Port the human-readable Task ID — YMMDD_HHMM plus the two people's initials, generated from the app clock, made collision-free by walking forward a… |
| [`module-task-stages`](module-task-stages/) | Port the six-stage task workflow — ready/doing/done/review/approved plus hold, with staff able to do exactly two transitions on their own task,… |
| [`module-timetable`](module-timetable/) | Port the day x hour timetable — one entry per hour slot rather than free intervals (no overlap maths, no collision layout), a configurable visible… |
| [`module-work-calendar`](module-work-calendar/) | Port the monthly work calendar — one normalised event shape shared by planner entries and tasks drawn on their deadlines, a fixed 6x7 Monday-start… |


### Integrations

Outbound: AI, translation, Drive, GitHub, Cloudflare, webhooks.


| Skill | What it covers |
|---|---|
| [`integration-cloud-translate`](integration-cloud-translate/) | Port on-demand translation of content (task titles, comments, categories) — the original stored with the language it was written in, viewing in that… |
| [`integration-cloudflare-kv`](integration-cloudflare-kv/) | Port snapshot storage in Cloudflare KV — token verification that catches an expired-but-valid token, put/get/delete on one key with the 25 MiB limit… |
| [`integration-gemini-ai`](integration-gemini-ai/) | Port an admin-entered AI API key with AES-256-GCM sealing at rest (PBKDF2-derived key, plaintext values from before sealing still readable), masked… |
| [`integration-github-backup`](integration-github-backup/) | Port snapshot backup to a file in a GitHub repository — UTF-8 safe base64, the sha fetch that makes an update possible and a stale sha a real… |
| [`integration-google-drive`](integration-google-drive/) | Port per-task Google Drive file exchange — a GIS token client with a non-interactive path that reuses a live token (and an interactive one only… |
| [`integration-webhook-connector`](integration-webhook-connector/) | Port outbound eventing — a BroadcastChannel bus that lets several dashboards on one origin hear each other's events for free while ignoring their own… |


### Data layer

Storage, sync, files, audit — what every module sits on.


| Skill | What it covers |
|---|---|
| [`data-audit-log`](data-audit-log/) | Port the append-only audit trail writer — entries that can never fail the write they describe, secrets redacted and bulk values summarised before… |
| [`data-backup-restore`](data-backup-restore/) | Port whole-workspace JSON export and restore — secrets blanked on the way out, demo rows excluded, a document format marker so a foreign file is… |
| [`data-client-errors`](data-client-errors/) | Port best-effort browser error reporting — a hard cap per page load, deduplication by fingerprint so one fault in a render loop is one row, a noise… |
| [`data-file-storage`](data-file-storage/) | Port private-bucket file storage — object paths that mirror the record key so one RLS policy covers both, signed URLs minted on demand and never… |
| [`data-pending-queue`](data-pending-queue/) | Port the offline write queue — writes kept in browser storage when the server cannot be reached, retried only on network failures (a conflict or… |
| [`data-realtime-sync`](data-realtime-sync/) | Port realtime sync done safely — treating realtime events as hints to re-read rather than as data, delta pulls that move the cursor only after the… |
| [`data-records-store`](data-records-store/) | Port the one-table JSONB record store — every module's documents in one table keyed by workspace/app/module/id, reads that page to the end, delta… |


### Export

Getting work out of the system.


| Skill | What it covers |
|---|---|
| [`export-pdf-print`](export-pdf-print/) | Port print-to-PDF without a PDF library — the browser's own renderer (which gets Korean, Vietnamese and Arabic right, unlike a 300 KB client-side… |
| [`export-word-doc`](export-word-doc/) | Port a downloadable Word document built from HTML — the Office namespaces and w:WordDocument block Word needs to open it as a document rather than a… |


### Notification sound


| Skill | What it covers |
|---|---|
| [`notify-sound-alerts`](notify-sound-alerts/) | Port per-trigger notification sounds and a relevance-gated spoken alert — WebAudio chimes with four presets, a settings model where an absent key… |


## Where they came from

`catalog.json` maps every skill to the source it was extracted from — the function names
and line numbers in `public/legacy/app.js`, `src/lib/supabase/**` or
`supabase/migrations/**`. `BUILD_PROMPT.md` is the specification all 58 were generated
from, and the prompt to reuse when adding a 59th.

## How they fit together

```
auth-company-routing ─ which company           data-records-store ─ the one JSONB table
auth-email-login     ─ who                     data-realtime-sync ─ keeping it current
auth-role-guard      ─ what they may do        data-pending-queue ─ writes that failed
        │                                      data-file-storage  ─ attachments
        ▼                                              │
shell-sidebar-nav ─ which modules ──────► module-* ────┤
        │                                              ▼
platform-i18n-engine, header-*, setting-*      data-audit-log, export-*
```

A module skill reads from the data layer, asks `auth-role-guard` before acting, writes an
entry to `data-audit-log`, and takes its configuration from a `setting-*` skill. Each one
names its companions under *Related* or in its wiring example.

## Verification

Every package's tests run on Node ≥ 20 with no dependencies:

```bash
for d in skills/*/; do (cd "$d" && npm test) || echo "FAILED: $d"; done
```

