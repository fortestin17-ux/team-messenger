/**
 * setting-font — Settings › Font: one global font stack for the whole app.
 *
 * Source: Company Work Dashboard v3.4-22 — `FONT_STACKS`, `fontKey()`, `applyFont()`,
 * `setFont()`, `pickFont()`, `saveFont()` (app.js L10898-10945).
 *
 * One setting, one CSS variable. The default is byte-identical to the stack the app had
 * before the feature existed, so turning it on changes nothing until someone picks.
 */

/** The four shipped stacks, verbatim. Each keeps a CJK face in the chain — a stack that
 *  falls back to a Latin-only font renders Korean in a different, taller face mid-line. */
export const FONT_STACKS = {
  default: { label: 'Default', stack: '-apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans KR","Malgun Gothic",sans-serif' },
  rounded: { label: 'Rounded', stack: '"SF Pro Rounded",-apple-system,"Segoe UI Variable","Segoe UI","Noto Sans KR","Malgun Gothic",sans-serif' },
  serif:   { label: 'Serif',   stack: '"Noto Serif KR","Nanum Myeongjo",Georgia,"Times New Roman",serif' },
  compact: { label: 'Compact', stack: '"Malgun Gothic","Segoe UI",-apple-system,sans-serif' },
};

export const FONT_VAR = '--font-body';
/** Sample that exercises Latin, Hangul and digits at once — the three things that differ. */
export const FONT_SAMPLE = 'Ag 가 123';

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   Settings object holding `FONT`.
 * @param {object} [opts.stacks]       Override/extend FONT_STACKS.
 * @param {Element} [opts.root]        Carries the CSS variable. Default `<html>`.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit]
 */
export function createFontSetting(opts = {}) {
  const stacks = opts.stacks || FONT_STACKS;
  const config = opts.config || (() => ({}));
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);
  const root = opts.root || (typeof document !== 'undefined' ? document.documentElement : null);
  const cssVar = opts.cssVar || FONT_VAR;

  /** A removed or unknown key renders as Default rather than as no font at all. */
  const key = () => (stacks[config().FONT] ? config().FONT : 'default');
  let draft = null;

  const api = {
    key,
    get draft() { return draft; },
    current: () => (draft !== null && stacks[draft] ? draft : key()),
    stack: (k) => (stacks[k] || stacks.default).stack,
    options: () => Object.entries(stacks).map(([id, f]) => ({ id, label: f.label, stack: f.stack, sample: FONT_SAMPLE })),

    /** Write the variable. Safe before settings load — boot calls it again. */
    apply(k) {
      const id = k || api.current();
      try { root?.style?.setProperty(cssVar, api.stack(id)); } catch { /* not ready */ }
      return id;
    },
    /** Live preview: applied to the page, not saved. */
    preview(k) { if (!stacks[k]) return api.current(); draft = k; return api.apply(k); },
    discardDraft() { draft = null; return api.apply(); },

    async commit() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const cfg = config();
      const before = cfg.FONT || '';
      const after = draft !== null ? draft : key();
      await save({ FONT: after });
      cfg.FONT = after;
      draft = null;
      audit({ action: 'update', module: 'settings', targetId: 'font', before, after });
      api.apply();
      return { ok: true, font: after };
    },

    /** Ship every stack as static CSS so a preview is a class change, not a reflow of
     *  inline styles — and so the choice survives a CSP that blocks inline styles. */
    css() {
      return Object.entries(stacks)
        .map(([id, f]) => `:root[data-font="${id}"]{${cssVar}:${f.stack}}`)
        .join('\n');
    },
    bootScript() {
      return `(function(){try{var f=${JSON.stringify(Object.keys(stacks))};`
        + `var v=(JSON.parse(localStorage.getItem('app:settings')||'{}')||{}).FONT;`
        + `document.documentElement.setAttribute('data-font',f.indexOf(v)<0?'default':v);}catch(e){}})();`;
    },

    readDraft: () => ({ font: api.current() }),
    baseline: () => ({ font: key() }),
  };
  return api;
}
