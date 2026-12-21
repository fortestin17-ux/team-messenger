/**
 * header-language-switcher — the flag strip in the dashboard header.
 *
 * Extracted from Company Work Dashboard v3.4-22 (`public/legacy/app.js`, const I18N).
 * Framework-free: it owns the *decisions* (which languages, which is current, what
 * persists, what the glyph is) and hands you strings. You own the DOM.
 */
import { FLAG_SVG } from './flags.js';

export { FLAG_SVG };

/** Display order in the header strip — the source's I18N.order, unchanged. */
export const LANG_ORDER = ['en', 'zh', 'ar', 'vi', 'yue', 'pa', 'el', 'it', 'hi', 'tl', 'ko'];

/** Endonyms. A language picker that names languages in English is unusable for the
 *  people who need it, so every label is written in its own language. */
export const LANG_LABELS = {
  en: 'English (AU)', zh: '简体中文', ar: 'العربية', vi: 'Tiếng Việt', yue: '粵語',
  pa: 'ਪੰਜਾਬੀ', el: 'Ελληνικά', it: 'Italiano', hi: 'हिन्दी', tl: 'Tagalog', ko: '한국어',
};

/** English names, handed to a translation model so it writes the right variant. */
export const LANG_NAMES = {
  en: 'English (Australian)', zh: 'Mandarin Chinese (Simplified)', ar: 'Arabic',
  vi: 'Vietnamese', yue: 'Cantonese (Traditional Chinese)', pa: 'Punjabi (Gurmukhi)',
  el: 'Greek', it: 'Italian', hi: 'Hindi', tl: 'Tagalog', ko: 'Korean',
};

/** BCP-47 tags for Intl.DateTimeFormat / toLocaleString. `yue` and `pa` have no
 *  bare tag that browsers resolve, hence the explicit region. */
export const LANG_LOCALES = {
  en: 'en-AU', ko: 'ko-KR', vi: 'vi-VN', zh: 'zh-CN', yue: 'zh-Hant-HK', ar: 'ar',
  pa: 'pa-IN', el: 'el-GR', it: 'it-IT', hi: 'hi-IN', tl: 'fil-PH',
};

/** Right-to-left scripts. Arabic is the only one in the shipped set, but the check
 *  is a set so adding Hebrew/Farsi later does not need a code change. */
export const RTL_LANGS = new Set(['ar']);

const memoryStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => void map.set(k, String(v)),
  };
};

/**
 * @param {object} [opts]
 * @param {string[]} [opts.langs]        Subset/order of LANG_ORDER to show.
 * @param {string}   [opts.fallback]     Language used when nothing is stored. Default `'en'`.
 * @param {Storage}  [opts.storage]      localStorage-like. Defaults to an in-memory map.
 * @param {string}   [opts.storageKey]   Default `'app:lang'`.
 * @param {(lang:string)=>void|Promise<void>} [opts.apply]  Hand-off to your i18n runtime.
 * @param {(lang:string)=>void} [opts.onChange]             Re-render hook.
 * @param {string[]} [opts.preferred]    Browser preferences; defaults to navigator.languages.
 */
export function createLanguageSwitcher(opts = {}) {
  const langs = (opts.langs && opts.langs.length ? opts.langs : LANG_ORDER).filter((l) => LANG_ORDER.includes(l));
  const fallback = langs.includes(opts.fallback) ? opts.fallback : langs[0] || 'en';
  const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  const key = opts.storageKey || 'app:lang';
  const apply = opts.apply || (() => {});
  const onChange = opts.onChange || (() => {});

  let current = read();

  function read() {
    let saved = null;
    try { saved = storage.getItem(key); } catch { saved = null; }
    if (langs.includes(saved)) return saved;
    return detect();
  }

  /** First browser preference whose *base* tag we ship — `en-GB` matches `en`. */
  function detect() {
    const prefs = opts.preferred
      || (typeof navigator !== 'undefined' && navigator.languages)
      || (typeof navigator !== 'undefined' && navigator.language ? [navigator.language] : []);
    for (const raw of prefs || []) {
      const base = String(raw).toLowerCase().split('-')[0];
      // Checked before the base-tag match: zh-HK / zh-Hant / zh-TW are Cantonese in this
      // product, and `zh` alone would otherwise swallow them into Mandarin.
      if (base === 'zh' && /hant|hk|mo|tw/i.test(String(raw)) && langs.includes('yue')) return 'yue';
      if (langs.includes(base)) return base;
    }
    return fallback;
  }

  return {
    get current() { return current; },
    list: () => langs.slice(),
    label: (l) => LANG_LABELS[l] || l,
    name: (l) => LANG_NAMES[l] || l,
    locale: (l) => LANG_LOCALES[l || current] || 'en-AU',
    dir: (l) => (RTL_LANGS.has(l || current) ? 'rtl' : 'ltr'),
    flag: (l) => FLAG_SVG[l] || '',

    /** Switch language: persist, apply, notify. Unknown codes are ignored. */
    async set(lang) {
      if (!langs.includes(lang) || lang === current) return current;
      current = lang;
      try { storage.setItem(key, lang); } catch { /* private mode */ }
      await apply(lang);
      onChange(lang);
      return current;
    },

    /** Cycle to the next flag — the keyboard shortcut path. */
    next() { return this.set(langs[(langs.indexOf(current) + 1) % langs.length]); },

    /**
     * Header markup. `onPick` is the name of a global function taking the code,
     * so this works in a string-rendered UI as well as a framework one.
     */
    html({ onPick = 'setLang', className = 'lang-strip' } = {}) {
      return `<div class="${className}" role="group" aria-label="Language">`
        + langs.map((l) => `<button type="button" class="lang-flag${l === current ? ' on' : ''}"`
          + ` lang="${l}" dir="${RTL_LANGS.has(l) ? 'rtl' : 'ltr'}"`
          + ` aria-pressed="${l === current}" title="${escapeAttr(LANG_LABELS[l] || l)}"`
          + ` onclick="${onPick}('${l}')">${FLAG_SVG[l] || ''}</button>`).join('')
        + '</div>';
    },
  };
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
