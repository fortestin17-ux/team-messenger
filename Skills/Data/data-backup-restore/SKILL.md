---
name: data-backup-restore
description: Port whole-workspace JSON export and restore — secrets blanked on the way out, demo rows excluded, a document format marker so a foreign file is refused rather than half-applied, a restore that is planned and confirmed before anything is written, records before settings, blanked secrets never written back over live ones, and an explicit list of what a snapshot does NOT contain (auth users, storage objects, audit trail, tombstones, scores). Use when adding export/import, a restore flow, or a migration between projects.
---

# Backup and restore

Source: Company Work Dashboard v3.4-22 — `snapshot()`, `exportAll()`, `importAll()`,
`resetAll()`, `records.importRows()`. **Status: ported verbatim**, with the inspect/plan
step and the secret-preservation rule added.

## 1. What a snapshot is NOT

A JSON file of records and settings **looks** like a backup. It does not contain:

| Missing | Where it actually lives | Consequence of assuming otherwise |
|---|---|---|
| Auth users | the auth system | nobody can sign in to the restored workspace |
| Storage objects | the bucket (`data-file-storage`) | every attachment path 404s |
| Audit trail | `audit_log` | the history of who did what is gone |
| Tombstones | deleted records | deletions resurrect on other clients' next sync |
| Task scores | `task_scores` (`module-performance-index`) | every approved task reads as unrated |

`NOT_INCLUDED` is in the document's `_meta` and in `plan()`, so the UI can say it out
loud. Call the feature "Export data", not "Backup", unless you also carry the five rows
above.

## 2. API

| Member | Notes |
|---|---|
| `snapshot({includeDemo})` | the document |
| `export({includeDemo})` | `{doc, text, bytes, fileName}` |
| `inspect(text)` | `{counts, modules, members, hasConfig, warnings}` or a reason |
| `plan(text, {mode})` | what a restore would do — **writes nothing** |
| `restore(text, {mode, confirmed, restoreConfig})` | needs `confirmed` |
| `sanitiseConfig(config)` | exported pure |

Modes: `merge` (upsert over what is there) · `replace` (delete everything first).
Reasons: `forbidden` · `malformed` · `shape` · `foreign` · `newerVersion` · `empty` ·
`unknownMode` · `needConfirm` · `resetFailed`.

## 3. Wiring

```js
const backup = createBackup({
  modules: STORE_KEYS, read: (m) => cache.read(m), config: () => CONFIG,
  members: () => AUTH.users, meta: () => ({ company: brand.company(), app: CONFIG.APP_KEY, version: APP_VERSION }),
  importRows: (m, rows) => records.importRows(m, rows),
  saveConfig: (p) => core.saveSettings(p), resetRecords: () => records.resetAll(),
  canExport: isAdmin, canImport: isAdmin, audit: (e) => AUDIT.push(e),
});

const p = backup.plan(text, { mode: 'replace' });
if (!p.ok) return toast.danger(t('backup.err.' + p.reason));
if (!await modals.confirm({ message: t('backup.confirm', { rows: p.rows, del: p.willDelete }), danger: true })) return;
const r = await backup.restore(text, { mode: 'replace', confirmed: true });
if (r.resetCursors) sync.resetCursors();              // see §4.5
```

## 4. Pitfalls already solved

1. **Secrets in the file.** `GH_TOKEN`, `CF_API_TOKEN`, `SECRET_TOKEN`, `API_KEY`, the AI
   keys and every connector key are blanked. A snapshot pushed to a git repo
   (`integration-github-backup`) otherwise publishes them.
2. **Demo rows in the export.** They restore over real data and look real
   (`setting-demo-mode`).
3. **Restoring blanked secrets over live ones.** The export cleared them to `''`; writing
   that back silently disconnects every integration. Empty secrets are **dropped** from
   the patch and connector keys are taken from the live list.
4. **Restoring without a plan.** `plan()` writes nothing and reports how many rows would
   be written and how many deleted, so the confirm can state it.
5. **Stale sync cursors.** Restored rows can carry `updated_at` older than the cursor and
   would never be pulled. `restore()` returns `resetCursors: true`
   (`data-realtime-sync`).
6. **Settings restored before records.** Half-restored records with new settings is a
   broken workspace; old settings over restored records still works. Records first.
7. **A foreign JSON file half-applied.** The format marker is checked; a newer version is
   refused rather than guessed at.
8. **A document from another company** restored by accident — a `differentCompany`
   warning, surfaced in the plan.
9. **One module failing** aborting the rest; each is reported separately.

## 5. Reference

`reference/document.md` — the format, the full-backup checklist, and migration.

## 6. Test

```bash
npm test
```
