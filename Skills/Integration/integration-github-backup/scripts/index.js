/**
 * integration-github-backup — push and pull a JSON snapshot to one file in a GitHub repo.
 *
 * Source: Company Work Dashboard v3.4-22 — `const GITHUB` (app.js L4007): `ok()`,
 * `api()`, `test()`, `pull()`, `push()`, and `snapshot()`.
 *
 * A repo as a backup target buys three things for one PUT: version history, a diff per
 * sync, and restore from any point — for free, with no infrastructure. What it does not
 * buy is covered honestly in SKILL.md §2.
 */

export const API = 'https://api.github.com';
export const API_VERSION = '2022-11-28';
/** GitHub's Contents API refuses files above this; a snapshot can reach it. */
export const MAX_CONTENT_BYTES = 100 * 1024 * 1024;
const WARN_BYTES = 40 * 1024 * 1024;

/** UTF-8 safe base64, both directions — a Korean task title breaks the naive version. */
export const toBase64 = (text) => btoa(unescape(encodeURIComponent(String(text))));
export const fromBase64 = (b64) => decodeURIComponent(escape(atob(String(b64).replace(/\s+/g, ''))));

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   `GH_OWNER`, `GH_REPO`, `GH_BRANCH`, `GH_PATH`, `GH_TOKEN`
 * @param {typeof fetch} [opts.fetch]
 * @param {()=>object} [opts.snapshot] Builds the document to store — see `data-backup-restore`.
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canUse]  Admin only: the token is a workspace secret.
 */
export function createGithubBackup(opts = {}) {
  const config = opts.config || (() => ({}));
  const doFetch = opts.fetch || ((...a) => fetch(...a));
  const snapshotOf = opts.snapshot || (() => ({}));
  const audit = opts.audit || (() => {});
  const canUse = opts.canUse || (() => false);

  const cfg = () => {
    const c = config();
    return { owner: String(c.GH_OWNER || '').trim(), repo: String(c.GH_REPO || '').trim(),
      branch: String(c.GH_BRANCH || '').trim() || 'main',
      path: String(c.GH_PATH || '').trim(), token: String(c.GH_TOKEN || '').trim() };
  };

  async function call(path, init = {}) {
    const { token } = cfg();
    let res;
    try {
      res = await doFetch(API + path, { ...init, headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': API_VERSION,
        ...(init.headers || {}) } });
    } catch (error) { return { ok: false, reason: 'network', error }; }
    const body = await safeJson(res);
    if (res.ok) return { ok: true, body, status: res.status };
    return { ok: false, status: res.status, reason: classify(res.status, body), message: body?.message || `HTTP ${res.status}`, body };
  }

  const api = {
    configured() {
      const c = cfg();
      const missing = ['owner', 'repo', 'path', 'token'].filter((k) => !c[k]);
      return { ok: missing.length === 0, missing };
    },

    /** Does the token reach the repo? Returns what it found, for the settings card. */
    async test() {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { owner, repo } = cfg();
      const r = await call(`/repos/${enc(owner)}/${enc(repo)}`);
      if (!r.ok) return r;
      return { ok: true, repo: r.body.full_name, defaultBranch: r.body.default_branch,
        private: !!r.body.private,
        /** A public repo holding a workspace snapshot is a data leak, not a backup. */
        warning: r.body.private ? null : 'publicRepo' };
    },

    async pull() {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { owner, repo, path, branch } = cfg();
      const r = await call(`/repos/${enc(owner)}/${enc(repo)}/contents/${enc(path)}?ref=${enc(branch)}`);
      if (!r.ok) return r.status === 404 ? { ok: false, reason: 'notFound' } : r;
      // Above ~1 MB the Contents API returns metadata with an empty `content`.
      if (!r.body.content) return { ok: false, reason: 'tooLargeToRead', size: r.body.size, sha: r.body.sha };
      let data;
      try { data = JSON.parse(fromBase64(r.body.content)); }
      catch (error) { return { ok: false, reason: 'badJson', error, sha: r.body.sha }; }
      return { ok: true, data, sha: r.body.sha, size: r.body.size };
    },

    /**
     * Push the snapshot. The current `sha` is fetched first: without it GitHub rejects an
     * update, and with a stale one it rejects it as a conflict — which is the correct
     * outcome, not something to retry blindly.
     */
    async push({ message, sha: knownSha } = {}) {
      if (!canUse()) return { ok: false, reason: 'forbidden' };
      const c = api.configured();
      if (!c.ok) return { ok: false, reason: 'incomplete', missing: c.missing };
      const { owner, repo, path, branch } = cfg();

      let sha = knownSha ?? null;
      if (sha === null) {
        const head = await api.pull();
        if (head.ok) sha = head.sha;
        else if (head.reason === 'tooLargeToRead') sha = head.sha;     // still updatable
        else if (head.reason !== 'notFound' && head.reason !== 'badJson') return head;
        else if (head.reason === 'badJson') sha = head.sha;            // overwrite a corrupt file
      }

      const doc = snapshotOf();
      const text = JSON.stringify(doc, null, 2);
      const bytes = new TextEncoder().encode(text).length;
      if (bytes > MAX_CONTENT_BYTES) return { ok: false, reason: 'tooLarge', bytes, max: MAX_CONTENT_BYTES };

      const body = { message: message || `Dashboard sync ${new Date().toISOString()}`,
        content: toBase64(text), branch };
      if (sha) body.sha = sha;

      const r = await call(`/repos/${enc(owner)}/${enc(repo)}/contents/${enc(path)}`,
        { method: 'PUT', body: JSON.stringify(body) });
      if (!r.ok) return r.status === 409 || r.status === 422 ? { ok: false, reason: 'conflict', message: r.message } : r;
      audit({ action: 'update', module: 'settings', targetId: 'github-backup',
        after: `pushed ${bytes} bytes to ${owner}/${repo}:${path}` });
      return { ok: true, bytes, sha: r.body?.content?.sha || null,
        commit: r.body?.commit?.sha || null, warning: bytes > WARN_BYTES ? 'large' : null };
    },

    /** Link to the file's history — the reason to use a repo at all. */
    historyUrl() {
      const { owner, repo, branch, path } = cfg();
      return owner && repo && path ? `https://github.com/${owner}/${repo}/commits/${branch}/${path}` : '';
    },
  };

  return api;
}

function classify(status, body) {
  if (status === 401) return 'badToken';
  if (status === 403) return /rate limit/i.test(body?.message || '') ? 'rateLimited' : 'forbiddenByGithub';
  if (status === 404) return 'notFound';
  if (status === 409 || status === 422) return 'conflict';
  return 'http';
}
const enc = (s) => encodeURIComponent(s).replace(/%2F/g, '/');
async function safeJson(res) { try { return await res.json(); } catch { return null; } }
