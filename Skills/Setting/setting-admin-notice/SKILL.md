---
name: setting-admin-notice
description: Port the single admin broadcast — one 280-character notice stored as a setting (no table, no fan-out job), shown red and first in every notification panel, with an optional expiry after which it simply stops being returned rather than being deleted, and an audit entry that keeps only the first 60 characters. Use when adding a system announcement, maintenance banner or admin broadcast to a dashboard.
---

# Settings › Admin notice

Source: Company Work Dashboard v3.4-22 — `saveAdminNotice()`, `clearAdminNotice()`,
`CONFIG.ADMIN_NOTICE`, and the first branch of `NOTIFY.build()`. **Status: ported verbatim.**

## 1. Why one notice, in a setting

A broadcast that can stack is a broadcast nobody reads. One slot forces the admin to
decide what matters, and makes "is there a notice?" a single boolean everywhere.

Storing it in the workspace settings rather than a table means it inherits the settings
sync: it reaches every signed-in PC within seconds, with no new table, no RLS policy, no
fan-out job and no cleanup. The cost — no history — is acceptable for something that is
read once and replaced.

## 2. Shape

```json
{ "text": "Server maintenance 22:00–23:00 tonight.",
  "setBy": "Eric", "setAt": "2026-10-22T09:00:00Z",
  "expiresAt": "2026-10-22T21:00:00Z" }
```

`expiresAt: null` means until an admin clears it. **Expiry hides, it does not delete** —
the editor still shows an expired notice so the admin can see what was last sent and
republish it with one click.

## 3. API

| Member | Notes |
|---|---|
| `active()` | `null` once expired — what readers use |
| `stored()` / `isExpired()` / `msLeft()` | what the editor uses |
| `toNotification(t)` | `{lv:'danger', key:'an:<setAt>', …}` for `header-notification-center` |
| `validate(text)` | `empty` / `long` (280) |
| `publish(text, {expireHours})` | admin only; `choices()` are `0,1,3,6,12,24,48,72,168` |
| `clear()` | admin only |
| `remaining(text)` / `maxLength` | the character counter |

## 4. Wiring

```js
const notice = createAdminNotice({ config: () => CONFIG, user: () => AUTH.current,
  isAdmin, now: Date.now, save: (p) => core.saveSettings(p), audit: (e) => AUDIT.push(e) });

// header-notification-center: replace the shipped adminNoticeRule with
const rule = (ctx, add) => { const n = notice.toNotification(ctx.t); if (n) add(n); };

publishBtn.onclick = async () => {
  const r = await notice.publish(box.value, { expireHours: +sel.value });
  if (!r.ok) return toast.warn(t('settings.notice.' + r.reason));
  toast.ok(t('settings.notice.saved'));
};
```

## 5. Pitfalls already solved

1. **Deleting on expiry** loses what was sent, so nobody can check or republish it.
   Expiry is a read-time comparison.
2. **The key must be `setAt`**, not a fixed string — otherwise a reader who dismissed
   the last notice never sees the next one.
3. **No length limit** turns a notification row into a wall of text; 280, trimmed.
4. **Whitespace-only text** publishes an empty red banner nobody can clear from the UI.
5. **The full text in the audit log** duplicates a message that already lives in settings;
   60 characters is enough to identify it.
6. **Comparing `expiresAt` with `<`** instead of `<=` leaves a notice visible for one more
   millisecond at the boundary — harmless, but it makes tests flaky. `>=` to hide.
7. **Rendering the text as HTML.** It is admin-authored, but it is still input: escape at
   the render site (`shell-toast-modal` / your renderer), not here.

## 6. Test

```bash
npm test
```
