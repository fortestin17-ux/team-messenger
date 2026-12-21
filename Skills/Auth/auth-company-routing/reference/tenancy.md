# Tenancy

## Resolver contract

```ts
resolveWorkspace(userId, appKey, slug): Promise<Workspace | null>
listMyWorkspaces(userId): Promise<{ id, slug, name }[]>
```

`resolveWorkspace` returns a workspace **only** when the user has an *active* membership
of it for that app. A slug that exists but is not theirs returns `null` — indistinguishable,
from the client's side, from a slug that does not exist. That is the point.

In this product both are SQL functions behind RLS:

```sql
-- returns at most one row, and only for an active member
select w.* from public.workspaces w
join public.workspace_members m on m.workspace_id = w.id
where w.slug = p_slug and m.user_id = auth.uid() and m.active;
```

Because the check runs as `auth.uid()`, a forged client cannot widen it.

## Data model

Every table carries `workspace_id` and is covered by an RLS policy keyed on membership.
Two companies are two rows in `workspaces`; nothing else is duplicated — no schema per
tenant, no database per tenant.

| Scoped by | Examples |
|---|---|
| `workspace_id` | records, settings, secrets, members, audit, task scores, client errors |
| `workspace_id` + `app_key` + `module` | records' composite key, Storage object prefix |

Branding, permissions, teams, slots and rating items are all workspace settings, so each
company configures itself independently with no code change (`setting-brand`).

## Switching company — checklist

A full page load gives you all of this for free, which is why `switchTo()` does one:

1. Realtime subscriptions closed and re-opened on the new workspace.
2. Record cache, settings and membership reloaded.
3. Pending queue read from the **new** company's key, so unsent writes stay with their
   own company.
4. Branding re-applied; an unsaved logo draft dropped.
5. Notification read marks and task backups read from the new key.

Doing it client-side means doing all five by hand, and the first one that is missed is
silent.

## Testing isolation

The source project tests this at the SQL level with a second user and crossed slugs: read,
write and delete each company's rows as the other's member and assert a refusal. 31 such
assertions, plus 12 over real HTTP with real JWTs. Any port of this skill should carry the
same kind of suite — a client-side router cannot be the thing that keeps tenants apart.
