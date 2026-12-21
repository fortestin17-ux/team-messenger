/**
 * platform-i18n-engine — the translation runtime: dictionaries, interpolation,
 * lazily loaded language packs and the admin's string overrides layered on top.
 *
 * Source: Company Work Dashboard v3.4-22 — `const I18N`, `T()`, `i18nOverrides()`,
 * `applyI18nOverrides()`, `langPackToggle()` and the i18next bundle it drives.
 *
 * Two things make this worth porting rather than reaching for a library:
 *   · the override layer — an admin edits a string in Settings and every PC sees it,
 *     without a deploy and without the shipped dictionary being modified;
 *   · the fallback chain — a key missing in the viewed language must fall back by
 *     language, not render as its own key in the middle of a sentence.
 */

/** `{{name}}`, the shape the whole product's strings already use. */
const VAR_RE = /\{\{\s*([\w.]+)\s*\}\}/g;

export function interpolate(template, vars) {
  if (!vars) return String(template);
  return String(template).replace(VAR_RE, (whole, name) => {
    const v = name.split('.').reduce((o, k) => (o == null ? o : o[k]), vars);
    return v == null ? whole : String(v);
  });
}

/**
 * @param {object} opts
 * @param {object} opts.resources          `{ en: { 'nav.tasks': 'Task History' }, … }`
 * @param {string} [opts.lang='en']
 * @param {string} [opts.fallbackLang='en']
 * @param {string[]} [opts.fallbackOrder]  Tried after `fallbackLang`.
 * @param {()=>object} [opts.overrides]    `{ en: { key: text } }` — read live.
 * @param {(lang)=>Promise<object|void>} [opts.loadPack] Lazy pack fetch.
 * @param {(info)=>void} [opts.onMissing]  Called once per missing key per language.
 */
export function createI18n(opts = {}) {
  const resources = { ...(opts.resources || {}) };
  const fallbackLang = opts.fallbackLang || 'en';
  const fallbackOrder = opts.fallbackOrder || [];
  const getOverrides = opts.overrides || (() => ({}));
  const loadPack = opts.loadPack || null;
  const onMissing = opts.onMissing || (() => {});
  const missingSeen = new Set();
  const listeners = new Set();

  let lang = resources[opts.lang] ? opts.lang : fallbackLang;

  /** Override layer first, then the pack. The shipped dictionary is never mutated, so
   *  removing an override restores the original with no reload and no data loss. */
  function lookup(key, language) {
    const o = getOverrides() || {};
    const fromOverride = o[language] && o[language][key];
    if (typeof fromOverride === 'string' && fromOverride !== '') return fromOverride;
    const pack = resources[language];
    const v = pack && pack[key];
    return typeof v === 'string' ? v : undefined;
  }

  function resolve(key) {
    const chain = [lang, fallbackLang, ...fallbackOrder];
    for (const l of chain) {
      if (!l) continue;
      const hit = lookup(key, l);
      if (hit !== undefined) return { text: hit, from: l };
    }
    return { text: undefined, from: null };
  }

  function t(key, vars) {
    if (!key) return '';
    const { text, from } = resolve(key);
    if (text === undefined) {
      const mark = `${lang}:${key}`;
      if (!missingSeen.has(mark)) { missingSeen.add(mark); onMissing({ key, lang }); }
      // The key itself, never an empty string: a blank button is unreportable,
      // `tasks.act.start` in the UI tells you exactly which string to add.
      return key;
    }
    return interpolate(text, vars ?? (from !== lang ? { __fallbackFrom: from } : undefined));
  }

  const api = {
    get lang() { return lang; },
    get languages() { return Object.keys(resources); },
    has: (key, language) => lookup(key, language || lang) !== undefined,
    t,

    /** Plural helper for the few strings that need it: `key` / `key_plural`. */
    plural(key, n, vars) {
      const k = Math.abs(Number(n)) === 1 ? key : `${key}_plural`;
      return t(api.has(k) ? k : key, { n, ...(vars || {}) });
    },

    /** Add or replace a pack at runtime (a lazily fetched language file). */
    addPack(language, table, { merge = true } = {}) {
      resources[language] = merge ? { ...(resources[language] || {}), ...table } : { ...table };
      emit();
      return api;
    },

    async setLang(next) {
      if (next === lang) return lang;
      if (!resources[next] && loadPack) {
        const table = await loadPack(next);
        if (table) api.addPack(next, table, { merge: false });
      }
      if (!resources[next]) return lang;        // pack failed: keep the working language
      lang = next;
      emit();
      return lang;
    },

    /** Every key the UI can address, across packs and overrides — the Settings editor list. */
    keys() {
      const set = new Set();
      for (const table of Object.values(resources)) for (const k of Object.keys(table)) set.add(k);
      for (const table of Object.values(getOverrides() || {})) for (const k of Object.keys(table)) set.add(k);
      return [...set].sort();
    },

    /** Keys present in `fallbackLang` but missing from `language` — a coverage report. */
    missingIn(language) {
      const base = resources[fallbackLang] || {};
      return Object.keys(base).filter((k) => lookup(k, language) === undefined).sort();
    },

    /** Replace every `data-i18n` / `data-i18n-attr` node under `root`. */
    apply(root) {
      if (!root || !root.querySelectorAll) return 0;
      let n = 0;
      for (const el of root.querySelectorAll('[data-i18n]')) {
        el.textContent = t(el.getAttribute('data-i18n')); n += 1;
      }
      for (const el of root.querySelectorAll('[data-i18n-attr]')) {
        for (const pair of el.getAttribute('data-i18n-attr').split(',')) {
          const [attr, key] = pair.split(':').map((s) => s.trim());
          if (attr && key) { el.setAttribute(attr, t(key)); n += 1; }
        }
      }
      return n;
    },

    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
  };

  function emit() { for (const fn of listeners) { try { fn(lang); } catch { /* one bad listener */ } } }
  return api;
}
