# Adapter contract

```ts
interface AuthAdapter {
  signInWithPassword(email: string, password: string): Promise<Session>;
  signOut(opts: { scope: 'local' | 'global' }): Promise<void>;
  getSession(): Promise<Session | null>;
  onAuthStateChange(cb: (event: string, session: Session | null) => void): () => void;
}
```

`onAuthStateChange` returns its own unsubscribe — not the provider's subscription object.
Callers should not have to know the provider's shape to clean up.

## Supabase

```js
import { createClient } from '@supabase/supabase-js';
const sb = createClient(url, publishableKey);

const supabaseAuthAdapter = {
  signInWithPassword: async (email, password) => {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;                       // classifySignInError reads .status/.message
    return data.session;
  },
  signOut: async ({ scope }) => {
    const { error } = await sb.auth.signOut({ scope });
    if (error) throw error;
  },
  getSession: async () => (await sb.auth.getSession()).data.session,
  onAuthStateChange: (cb) => {
    const { data } = sb.auth.onAuthStateChange(cb);
    return () => data.subscription.unsubscribe();
  },
};
```

Throw the provider's error untouched: `classifySignInError` reads `.status` and `.message`,
and wrapping it first loses the status code that separates `429` from `400`.

## Session storage

The provider owns it. In this product the browser session lives in `localStorage` under
the Supabase client's own key and is refreshed by the client — the app never stores a
token itself, and no token appears in any settings or backup export.

Two consequences:

* Signing out with `scope: 'local'` clears this browser only.
* A session restored on load is **not** yet an authorisation: membership is resolved
  afterwards (`auth-company-routing`) and every row is re-checked by RLS.

## What happens after `ok: true`

1. Resolve which company this user belongs to — 0, 1 or several (`auth-company-routing`).
2. Load that workspace's settings and membership, which carries the role and grants.
3. Only then render a module (`auth-role-guard`, `shell-sidebar-nav`).

A session is "signed in". It is not "has access to this workspace"; those are different
questions, and keeping them apart is what lets one deployment serve several companies.
