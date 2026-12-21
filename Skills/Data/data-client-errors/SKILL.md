---
name: data-client-errors
description: Port best-effort browser error reporting — a hard cap per page load, deduplication by fingerprint so one fault in a render loop is one row, a noise filter for ResizeObserver/cross-origin/aborted-fetch, credentials and emails scrubbed before anything leaves the browser, reporting that only starts once the workspace is known, and a re-entrancy guard so the reporter cannot report its own failure. Use when adding client error reporting, crash logging or telemetry to a web app.
---

# Client error reporting

Source: Company Work Dashboard v3.4-22 — `src/lib/supabase/clientErrors.ts` and the
global handlers in `src/main.ts` (20 reports per load, installed **after** the workspace
resolves). **Status: ported verbatim**, with scrubbing, dedupe and the noise filter added.

## 1. "Best effort" is the specification

A reporter that can fail the app, flood the table, or write before it knows *where* to
write is worse than no reporter. So:

| Guard | Why |
|---|---|
| Never throws, never rejects | an error in the error handler takes the page down |
| Re-entrancy guard | a failed report that reports itself loops until the tab dies |
| Cap per page load (20) | one fault in a render loop is otherwise thousands of rows |
| Dedupe by fingerprint (60 s) | the same fault is one row with a count |
| Noise filter | `ResizeObserver loop`, `Script error.`, `AbortError` are not actionable |
| No scope → no report | before the workspace resolves there is nowhere correct to write |

## 2. Scrubbing

Stacks and messages carry URLs with tokens, and messages carry email addresses. Both are
replaced **before** the row is built:

```
"GET /api?token=abc123def failed for eric@co.com"
→ "GET /api?token=«redacted» failed for «email»"
```

Error reports are read by admins and exported; treat them like the audit log
(`data-audit-log` §2).

## 3. API

| Member | Notes |
|---|---|
| `report(error, extra)` | always resolves; reason when not sent |
| `install(target)` | `error` + `unhandledrejection`; returns its uninstall |
| `stats` | `{sent, suppressed, distinct, capped}` |
| `reset()` | on navigation in an SPA, if you want a fresh budget |
| `scrub` `fingerprint` `normalise` | exported pure |

Reasons: `ignored` · `noScope` · `capped` · `duplicate` · `writeFailed` · `reentrant`.

## 4. Pitfalls already solved

1. **The reporter reporting itself.** A failed write throws, the global handler catches
   it, reports it, which fails… The guard breaks the loop.
2. **Installing before the workspace is known.** Every early error is written to the wrong
   scope or rejected by RLS — the source installs the handlers *after* resolution, and
   `noScope` makes that safe even if you install early.
3. **No cap.** A render loop writes a row per frame.
4. **Counting duplicates as distinct.** The fingerprint is the message with numbers
   normalised plus the first stack frame, so one fault is one row.
5. **`Script error.`** from a cross-origin script carries no message, no file and no line.
   Reporting it produces rows nobody can act on.
6. **`AbortError`** from a cancelled fetch on navigation is normal, not a fault.
7. **Tokens in stacks** and emails in messages leaving the browser. §2.
8. **An unbounded stack** — 4 KB is plenty, and a 200 KB stack is a storage bill.
9. **A rejection with a non-Error reason** (a string, an object, `undefined`) crashing the
   handler — `normalise` covers all of them.

## 5. Reference

`reference/reporting.md` — the row, the table, and what to do with the data.

## 6. Test

```bash
npm test
```
