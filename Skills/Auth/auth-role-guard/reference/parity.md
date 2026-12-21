# Parity

Three implementations of one rule:

| Where | What | Consequence if it drifts |
|---|---|---|
| `can()` here | hides and disables UI | buttons that 403, or actions wrongly hidden |
| `setting-permissions` matrix | what an admin can grant | a grant that cannot be expressed |
| `private.can()` in SQL, used by RLS | the actual control | a hole, or a lockout |

## The SQL side

```sql
create or replace function private.can(p_workspace uuid, p_module text, p_action text)
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.workspace_members m
    where m.workspace_id = p_workspace
      and m.user_id = auth.uid()
      and m.active
      and (
        m.role = 'admin'
        or m.grants::text = '"*"'
        or (m.role = 'manager'  and jsonb_array_length(coalesce(m.grants->p_module,'[]'::jsonb)) > 0)
        or (p_action = 'read'   and jsonb_array_length(coalesce(m.grants->p_module,'[]'::jsonb)) > 0)
        or  m.grants->p_module ? p_action
      ));
$$;
```

Shape, not a drop-in: take the real one from your migrations. What matters is that the
four branches match the four rows of the table in SKILL.md §1, in the same order.

## Changing the rule

1. Change the SQL and ship the migration.
2. Change `can()` here.
3. Check `setting-permissions` can still express every state the SQL allows.
4. Re-stamp accounts (`matrix.commit()`), or signed-in sessions keep old grants.

Doing 2 without 1 produces a UI that offers actions the server refuses — the loudest
failure, and the safest. Doing 1 without 2 hides access people now have, which is quieter
and worse: nobody reports a button they never saw.

## Testing

Client tests (this package) cover the decision table. They are not enough: the source's
project tests isolation at the SQL level with real JWTs — read, write and delete across
workspace boundaries, 31 assertions, plus 12 over HTTP. Port that style of test with the
rule, not just the function.
