---
name: setting-video-guide
description: Port the "Video User Guide — URL or upload a video file (up to 200 MB)" setting — a provider-aware URL parser (YouTube/Vimeo/Loom to a privacy-preserving embed), a 200 MB Storage upload that deliberately bypasses the small record-attachment limit, upload-then-repoint-then-delete ordering so a failed save never loses the playing guide, and a fresh signed URL per view. Use when adding a help video, onboarding walkthrough or tutorial setting to a dashboard.
---

# Settings › Video user guide

Source: Company Work Dashboard v3.4-22 — `MAX_VIDEO`, `pickTutorialVideo()`,
`removeTutorialVideo()`, `tutFileRow()`, `CONFIG.TUTORIAL_URL` / `TUTORIAL_FILE`.
**Status: ported verbatim** for the limits and the upload module; the URL parser and the
embed mapping are added (the source only stored the link).

## 1. Two sources, one guide

| Source | Stored | Wins when |
|---|---|---|
| Upload | `TUTORIAL_FILE = {name, type, size, path}` | present — the more deliberate act |
| URL | `TUTORIAL_URL` | no upload |

The upload goes to object storage under the **`planner`** module. That is not arbitrary:
the guide card is shown on the Work Calendar and every role already holds `calendar:read`,
so the bucket's RLS check passes without inventing a new policy. The 3 MB
record-attachment limit does **not** apply — a video is a Storage object, bounded only by
the bucket's 200 MB ceiling.

## 2. API

| Member | Notes |
|---|---|
| `source()` | `{kind:'file'\|'url'\|'none', …}` |
| `view()` | async — resolves a **fresh** signed URL for an upload |
| `validate(file)` | `type` → `codec` → `size`, before any bytes are read |
| `parseUrl(url)` / `parseVideoUrl` | provider, id, `embedUrl`; rejects `http:` |
| `setUrl(url)` `upload(file)` `removeFile()` | writes; all gated by `canEdit` |
| `maxBytes` / `maxMb` | `200 MB` |

## 3. Wiring

```js
const guide = createVideoGuide({ config: () => CONFIG, files: core.files,
  save: (p) => core.saveSettings(p), canEdit: () => isAdmin() });

const v = await guide.view();
card.innerHTML = v.embeddable
  ? `<iframe src="${v.src}" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`
  : (v.kind === 'url' ? `<a href="${v.url}" target="_blank" rel="noopener noreferrer">${t('guide.open')}</a>` : '');

pickBtn.onclick = () => pickFile(async (file) => {
  const r = await guide.upload(file);
  if (!r.ok) return toast.danger(t('toast.video.' + r.reason, { n: r.mb, max: guide.maxMb }));
  toast.ok(t('toast.saved'));
});
```

## 4. Pitfalls already solved

1. **A signed URL cached in settings** expires (one hour) and the guide dies silently.
   `view()` mints one per call.
2. **Deleting the old object before the new one is saved** loses the guide if the settings
   write fails. Order: upload → save → delete.
3. **A failed delete must not fail the operation** — an orphaned object is a cleanup job,
   not a user-facing error.
4. **`http://` embeds** are blocked as mixed content and render as a dead black box;
   rejected as `insecure`.
5. **Reusing the 3 MB attachment limit** made a 40 MB walkthrough impossible. Different
   path, different limit.
6. **`youtube.com/watch?v=` in an `<iframe>`** does not play; it must be `/embed/`. The
   parser maps it, and to `youtube-nocookie.com` so the guide does not set ad cookies on a
   staff dashboard.
7. **Validating after the read.** A 200 MB file read into memory first can crash the tab.
8. **Uploading under a module staff cannot read** makes the guide 403 for exactly the
   people it is for.

## 5. Reference

`reference/storage.md` — limits, the bucket path, providers, and the cleanup job.

## 6. Test

```bash
npm test
```
