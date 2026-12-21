# Notice reference

## Fields

| Field | Type | Note |
|---|---|---|
| `text` | string ≤ 280 | Trimmed. Rendered as **text**, never as HTML. |
| `setBy` | string | Author's display name, for "who sent this". |
| `setAt` | UTC ISO | Identity. Drives the notification key and the sort. |
| `expiresAt` | UTC ISO or `null` | `null` = until cleared. |

## Expiry choices

`0, 1, 3, 6, 12, 24, 48, 72, 168` hours. `0` means no expiry; `168` is one week. An
out-of-list value falls back to `0` rather than being rejected — an admin typing something
unusual ends up with a notice they must clear, not with no notice at all.

## Interaction with the notification centre

`header-notification-center` sorts `danger → warn → brand → plain`, so a notice is always
first. Its key is `an:<setAt>`: once read, it stays read, and a new notice gets a new key
and re-notifies everyone.

The shipped `adminNoticeRule` in that package reads `ctx.config.ADMIN_NOTICE` directly.
When you use both skills, replace it with `notice.toNotification(ctx.t)` so the expiry
logic lives in one place.

## Sound

`notify-sound-alerts` has an `admin.notice` trigger. Wire it to fire when `active()?.setAt`
changes, not on every build — otherwise every background sync re-announces the same notice.

## What this is not

* **Not per-user.** Everyone in the workspace sees the same notice; there is no targeting.
* **Not a message log.** One slot, replaced in place.
* **Not cross-company.** It lives in one workspace's settings, so `/c/acme` and
  `/c/messenger` have independent notices (`auth-company-routing`).

If any of those are needed, this is the wrong shape — use a table with its own policies.
