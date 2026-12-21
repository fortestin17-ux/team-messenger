/**
 * setting-language-overrides — Settings › Language: an admin rewords any UI string,
 * per language, without a deploy.
 *
 * Source: Company Work Dashboard v3.4-22 — `i18nOverrides()`, `applyI18nOverrides()`,
 * `langKeys()`, `langDefault()`, `langSearch()`, `langCollect()`, `langEdit/EditOk()`,
 * `langAdd/AddOk()`, `langDel()`, `langResetAll()`, `langPackToggle()`.
 *
 * The invariant: an override that equals the shipped string, or is blank, is **deleted**,
 * not stored. So the stored object only ever contains genuine differences — which is what
 * makes "− restores the original" work, keeps the settings row small, and stops a
 * workspace freezing a string against future translation fixes.
 */

const clone = (o) => JSON.parse(JSON.stringify(o ?? {}));

/**
 * @param {object} opts
 * @param {()=>object} opts.config          Settings holding `I18N_OVERRIDES`.
 * @param {(lang,key)=>string|undefined} opts.shipped  The dictionary value, no override.
 * @param {()=>string[]} [opts.languages]
 * @param {()=>string[]} [opts.keys]        Every addressable key.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit]      Admin or manager in the source.
 */
export function createLanguageOverrides(opts = {}) {
  const config = opts.config || (() => ({}));
  const shipped = opts.shipped || (() => undefined);
  const languages = opts.languages || (() => []);
  const allKeys = opts.keys || (() => []);
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);

  const storedAll = () => {
    const o = config().I18N_OVERRIDES;
    return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
  };

  /** The working copy. Edits land here; `commit()` writes it. */
  let draft = clone(storedAll());

  /** THE rule: blank, or equal to the shipped string, means "no override". */
  function normalise(lang, key, value) {
    const v = String(value ?? '');
    const base = shipped(lang, key);
    return (v === '' || v === base) ? undefined : v;
  }

  const api = {
    languages, reset() { draft = clone(storedAll()); return api; },
    get draft() { return clone(draft); },

    shippedOf: (lang, key) => shipped(lang, key) ?? '',
    overrideOf: (lang, key) => (draft[lang] || {})[key],
    /** What the UI will actually show for this key, draft included. */
    effective(lang, key) {
      const o = api.overrideOf(lang, key);
      return o !== undefined ? o : (shipped(lang, key) ?? '');
    },
    isOverridden: (lang, key) => api.overrideOf(lang, key) !== undefined,

    /**
     * One editable row per key: the shipped value, the current value, whether it differs.
     * `query` matches the key **and** both texts, so you can find a string by reading it
     * on screen rather than by knowing its key.
     */
    rows(lang, { query = '', onlyOverridden = false } = {}) {
      const q = String(query).trim().toLowerCase();
      const keys = new Set([...allKeys(), ...Object.keys(draft[lang] || {})]);
      const out = [];
      for (const key of keys) {
        const base = shipped(lang, key) ?? '';
        const value = api.effective(lang, key);
        const overridden = api.isOverridden(lang, key);
        if (onlyOverridden && !overridden) continue;
        if (q && !(key.toLowerCase().includes(q) || base.toLowerCase().includes(q) || value.toLowerCase().includes(q))) continue;
        out.push({ key, shipped: base, value, overridden, custom: base === '' });
      }
      return out.sort((a, b) => a.key.localeCompare(b.key));
    },

    set(lang, key, value) {
      if (!key) return { ok: false, reason: 'needKey' };
      const v = normalise(lang, key, value);
      const map = { ...(draft[lang] || {}) };
      if (v === undefined) delete map[key]; else map[key] = v;
      draft = { ...draft, [lang]: map };
      return { ok: true, overridden: v !== undefined };
    },
    /** Collect a whole edited table in one go — what the source's `langCollect()` did. */
    setMany(lang, entries) {
      for (const [key, value] of Object.entries(entries || {})) api.set(lang, key, value);
      return api.count(lang);
    },
    /**
     * Add a key the shipped dictionary never had. It is stored even when blank — a key
     * with no shipped value has nothing to fall back to, so deleting it would delete the
     * row the admin just created.
     */
    add(lang, key, value = '') {
      const k = String(key || '').trim();
      if (!k) return { ok: false, reason: 'needKey' };
      if (shipped(lang, k) === undefined) {
        draft = { ...draft, [lang]: { ...(draft[lang] || {}), [k]: String(value ?? '') } };
        return { ok: true, custom: true };
      }
      return { ...api.set(lang, k, value), custom: false };
    },
    remove(lang, key) { return api.set(lang, key, ''); },
    /** Clear one language, or every language. */
    clear(lang) {
      if (lang) draft = { ...draft, [lang]: {} };
      else draft = {};
      return api.count(lang);
    },

    count: (lang) => (lang ? Object.keys(draft[lang] || {}).length
      : Object.values(draft).reduce((a, m) => a + Object.keys(m || {}).length, 0)),

    /** Drop empty language buckets so the stored object stays small and diffable. */
    prune() {
      const out = {};
      for (const [lang, map] of Object.entries(draft)) {
        if (map && Object.keys(map).length) out[lang] = map;
      }
      draft = out;
      return draft;
    },

    async commit() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      api.prune();
      const before = api.count();
      const patch = { I18N_OVERRIDES: clone(draft) };
      await save(patch);
      config().I18N_OVERRIDES = patch.I18N_OVERRIDES;
      audit({ action: 'update', module: 'settings', targetId: 'i18n-overrides',
        after: `${before} override(s) across ${Object.keys(draft).length} language(s)` });
      return { ok: true, patch };
    },

    /** Round-trip as JSON, for support and for moving overrides between workspaces. */
    exportJson: () => JSON.stringify(api.prune(), null, 2),
    importJson(text, { replace = false } = {}) {
      let parsed;
      try { parsed = JSON.parse(text); } catch { return { ok: false, reason: 'malformed' }; }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { ok: false, reason: 'shape' };
      const base = replace ? {} : clone(draft);
      let n = 0;
      for (const [lang, map] of Object.entries(parsed)) {
        if (!map || typeof map !== 'object') continue;
        base[lang] = base[lang] || {};
        for (const [key, value] of Object.entries(map)) {
          if (typeof value !== 'string') continue;
          base[lang][key] = value; n += 1;
        }
      }
      draft = base;
      // Re-normalise, so an imported value identical to the shipped text does not stick.
      for (const [lang, map] of Object.entries(clone(draft))) {
        for (const [key, value] of Object.entries(map)) if (shipped(lang, key) !== undefined) api.set(lang, key, value);
      }
      return { ok: true, imported: n, count: api.count() };
    },

    readDraft: () => clone(api.prune()),
    baseline: () => clone(storedAll()),
  };
  return api;
}
