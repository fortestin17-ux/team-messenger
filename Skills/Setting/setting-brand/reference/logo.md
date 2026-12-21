# Logo handling

## Limits

| Constant | Value | Why |
|---|---|---|
| `LOGO_MAX_MB` | 4 | Original upload ceiling. Raised from 512 KB on 2026-10-05. |
| `LOGO_TARGET_PX` | 256 | Longest edge after downscale. The largest the shell draws is 52 px; 256 covers 2× and 3× displays. |

## Format path

| Input | Path | Stored |
|---|---|---|
| `image/svg+xml` | straight through | the SVG text as a data URL |
| `image/png`, `image/webp`, … | `<img>` → canvas at `scaleTo()` → `toDataURL('image/png')` | PNG data URL |
| `image/jpeg` | same, re-encoded as JPEG at quality 0.92 | JPEG data URL |
| anything else | rejected by `validateLogoFile` | — |

Never rasterise the SVG: it is usually the smallest *and* the sharpest option, and it is
the one a customer's designer hands over.

Canvas rasterisation can throw (a tainted canvas, a hostile SVG); the source falls back to
storing the original bytes rather than failing the upload. Keep that fallback.

## Where the bytes live

Today: a data URL inside `workspace_settings.data`, with everything else.

| | Data URL in settings | Object in Storage |
|---|---|---|
| Reads | free, already in the settings payload | one signed URL per load |
| Size | counts against every settings sync | independent |
| Offline | works | needs a fresh signed URL |
| Backup | included in the settings export | needs the bucket too |

A 256 px PNG is typically 10–40 KB, which is acceptable inside a settings row that syncs
on change. Move to Storage (`data-file-storage`) when you raise the target past ~512 px,
or when you add per-company assets beyond the one logo — and remember that
`data-backup-restore` must then cover the bucket, not only the tables.

## REPORT_LOGO

A separate setting overrides the logo on printed reports (`export-pdf-print`): print needs
a high-contrast mark on white, which a light-on-dark app logo is not. It defaults to empty,
meaning "use the brand logo".

## Multi-company

Branding is per workspace: `workspace_id` + `app_key` scope the settings row, so
`/c/acme` and `/c/messenger` differ with no schema change and no per-company build.
Two things must happen on a company switch (`auth-company-routing`): re-run `paintBrand`
with the new settings, and drop any unsaved draft — a preview belongs to the company it
was uploaded for.
