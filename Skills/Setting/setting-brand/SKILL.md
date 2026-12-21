---
name: setting-brand
description: Port Settings › Brand — logo upload (4 MB ceiling, raster downscaled to 256 px, SVG kept as-is), company name, system name and tagline, with the rule that an empty stored value means "use the default" so one deployment serves several companies. Includes a draft/preview logo, a generated initial-badge fallback, favicon and document-title painting, and an audit entry that records that the logo changed rather than its bytes. Use when building white-label branding, a logo upload setting, or multi-tenant theming.
---

# Settings › Brand

Source: Company Work Dashboard v3.4-22 — `brandLogo/Company/System/Tagline()`,
`applyBrand()`, `pickBrandLogo()`, `saveBrand()`, `resetBrand()`.
**Status: ported verbatim**, including the 4 MB / 256 px limits and the audit shape.

## 1. The rule

**Empty stored value = use the default.** Not "show nothing".

| Setting | Empty falls back to |
|---|---|
| `BRAND_COMPANY` | the workspace's own name (`workspaces.name`) |
| `BRAND_SYSTEM` | the shipped, translated product name (`t('brand.name')`) |
| `BRAND_TAGLINE` | the shipped login tagline (`t('login.tag')`) |
| `BRAND_LOGO` | a generated badge: first alphanumeric of the company name |

So clearing a field *is* the reset, a brand-new company looks finished before anyone
visits Settings, and nothing in the shell is hard-coded to one customer. The dashboard
removed its own hard-coded name and logo for exactly this reason on 2026-10-14.

## 2. API

| Member | Notes |
|---|---|
| `company()` `system()` `tagline()` `logo()` | resolved; never empty |
| `hasCustomLogo()` | only a real upload — the favicon must not become a data badge |
| `view()` | `{company, system, tagline, logo, title, favicon, isDraft}` |
| `validateLogoFile(file)` | type + size, **before** reading the bytes |
| `setDraftLogo(url)` `removeLogo()` `discardDraft()` `draft` | preview that is not saved yet |
| `scaleTo(w, h, px?)` | downscale box for a raster image |
| `apply({company, system, tagline})` | writes, audits, clears the draft |
| `reset()` | clears all four |
| `readDraft()` / `baseline()` | for `platform-dirty-guard` |
| `paintBrand(view, doc?)` | writes the shell's nodes, title and favicon |
| `initialBadge(name)` | the generated fallback, exported on its own |

## 3. Wiring

```js
const brand = createBrand({
  config: () => CONFIG,
  workspaceName: () => core.info().workspace?.name,
  t: (k) => i18next.t(k),
  canEdit: () => isAdmin() || isManager(),
  save: (patch) => core.saveSettings(patch),
  audit: (e) => AUDIT.push(e),
});
paintBrand(brand.view());

pickBtn.onclick = () => pickFile(async (file) => {
  const v = brand.validateLogoFile(file);
  if (!v.ok) return toast.warn(v.message);
  brand.setDraftLogo(v.vector ? await readAsDataUrl(file) : await downscale(file, brand.scaleTo));
  paintBrand(brand.view());                        // live preview, nothing saved yet
});
saveBtn.onclick = async () => {
  const r = await brand.apply({ company: $('#b_company').value, system: $('#b_system').value, tagline: $('#b_tagline').value });
  if (r.ok) { paintBrand(r.view); toast.ok(t('toast.brandSaved')); }
};
```

Leaving the Brand tab must call `discardDraft()` — the source does, so an unsaved preview
never survives into another screen.

## 4. Storage

All four live in the workspace settings JSON, scoped by `workspace_id` + `app_key`, so two
companies on one deployment have independent branding with no schema change. The logo is a
data URL in that JSON today; `reference/logo.md` covers when to move it to object storage.

## 5. Pitfalls already solved

1. **Hard-coded brand in `index.html`** means the login screen flashes the wrong company
   before settings load. Ship a neutral shell and paint it.
2. **Validating after `FileReader`** makes a 20 MB upload hang the tab; validate the
   `File` first.
3. **SVG through a canvas** rasterises a vector logo and loses it. SVG bypasses the scaler.
4. **A data-URL logo in the audit log** writes megabytes per save. The entry records
   `'set'` / `''`.
5. **The favicon** must only be set from a real upload — a `data:image/svg+xml` badge as a
   favicon renders blank in several browsers.
6. **A draft surviving a tab change** shows a logo that was never saved.
7. **Untrimmed names** — `' '` is not empty, so the default never comes back. Every write
   is trimmed.
8. **`applyBrand` before config loads**: every node lookup is optional and the whole
   function is safe to call twice (boot calls it again).

## 6. Reference

`reference/logo.md` — size limits, formats, the downscale path, and when to use Storage.

## 7. Test

```bash
npm test
```
