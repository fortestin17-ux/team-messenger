/**
 * header-theme-mode — day / night mode plus selectable background palettes.
 *
 * Source: Company Work Dashboard v3.4-22 (`public/legacy/app.js` UI.theme, and the
 * `html[data-theme]` boot line that runs before first paint).
 *
 * The dashboard ships light/dark. The spec also asks for "customer can choose their
 * background color (3 options)", so this kit generalises the same mechanism into a
 * palette list: a theme is an id, a base mode and a set of CSS custom properties.
 */

/** Three backgrounds per mode, as the spec asks. `neutral` reproduces the shipped look. */
export const PALETTES = {
  neutral: { label: 'Neutral',
    light: { '--bg': '#f4f5f7', '--card': '#ffffff', '--line': '#e3e6ea', '--ink': '#1d2127', '--sub': '#6b7280' },
    dark:  { '--bg': '#13161b', '--card': '#1b1f26', '--line': '#2a3038', '--ink': '#e8eaed', '--sub': '#9aa2ad' } },
  warm: { label: 'Warm',
    light: { '--bg': '#faf6f0', '--card': '#fffdfa', '--line': '#ece2d6', '--ink': '#241e18', '--sub': '#7a6a5a' },
    dark:  { '--bg': '#1a1613', '--card': '#231d19', '--line': '#352c26', '--ink': '#f0e8e0', '--sub': '#a99789' } },
  cool: { label: 'Cool',
    light: { '--bg': '#f1f5fa', '--card': '#ffffff', '--line': '#dde6f0', '--ink': '#16202b', '--sub': '#5f7285' },
    dark:  { '--bg': '#0f151c', '--card': '#172029', '--line': '#243140', '--ink': '#e4ecf4', '--sub': '#8fa3b6' } },
};

export const MODES = ['light', 'dark'];

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) };
};

/**
 * @param {object} [opts]
 * @param {Element} [opts.root]          Element carrying the attributes. Default `<html>`.
 * @param {Storage} [opts.storage]
 * @param {string}  [opts.modeKey]       Default `'app:theme'`.
 * @param {string}  [opts.paletteKey]    Default `'app:palette'`.
 * @param {object}  [opts.palettes]      Override/extend PALETTES.
 * @param {string}  [opts.defaultMode]   `'light' | 'dark' | 'system'`. Default `'light'`
 *                                       — matches the source, which boots light when
 *                                       nothing is stored rather than following the OS.
 * @param {MediaQueryList} [opts.media]  Injectable `prefers-color-scheme: dark` query.
 * @param {(state)=>void} [opts.onChange]
 */
export function createThemeMode(opts = {}) {
  const palettes = opts.palettes || PALETTES;
  const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  const modeKey = opts.modeKey || 'app:theme';
  const paletteKey = opts.paletteKey || 'app:palette';
  const root = opts.root || (typeof document !== 'undefined' ? document.documentElement : null);
  const onChange = opts.onChange || (() => {});
  const media = opts.media
    || (typeof matchMedia !== 'undefined' ? matchMedia('(prefers-color-scheme: dark)') : null);

  let mode = get(modeKey, MODES, opts.defaultMode === 'system' ? systemMode() : (opts.defaultMode || 'light'));
  let palette = get(paletteKey, Object.keys(palettes), 'neutral');

  function get(key, allowed, fallback) {
    let v = null;
    try { v = storage.getItem(key); } catch { v = null; }
    return allowed.includes(v) ? v : fallback;
  }
  function systemMode() { return media && media.matches ? 'dark' : 'light'; }

  /** Writes `data-theme` / `data-palette` and the palette's custom properties. */
  function paint() {
    if (!root) return;
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-palette', palette);
    const vars = (palettes[palette] || palettes.neutral)[mode] || {};
    if (root.style && root.style.setProperty) {
      for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
    }
    // Lets the browser paint native controls, scrollbars and form widgets to match.
    if (root.style && root.style.setProperty) root.style.setProperty('color-scheme', mode);
  }

  function save(key, value) { try { storage.setItem(key, value); } catch { /* private mode */ } }

  const api = {
    get mode() { return mode; },
    get palette() { return palette; },
    get state() { return { mode, palette, vars: (palettes[palette] || palettes.neutral)[mode] }; },
    palettes: () => Object.entries(palettes).map(([id, p]) => ({ id, label: p.label || id })),

    setMode(next) {
      const m = next === 'system' ? systemMode() : next;
      if (!MODES.includes(m) || m === mode) return mode;
      mode = m; save(modeKey, m); paint(); onChange(api.state);
      return mode;
    },
    /** The header button: light <-> dark, exactly as UI.theme() in the source. */
    toggle() { return api.setMode(mode === 'dark' ? 'light' : 'dark'); },

    setPalette(id) {
      if (!palettes[id] || id === palette) return palette;
      palette = id; save(paletteKey, id); paint(); onChange(api.state);
      return palette;
    },

    /** Follow the OS from now on, and keep following it while nothing is chosen manually. */
    followSystem() {
      if (!media) return () => {};
      const handler = () => { mode = systemMode(); paint(); onChange(api.state); };
      handler();
      media.addEventListener?.('change', handler);
      return () => media.removeEventListener?.('change', handler);
    },

    /** Call once, as early as possible — see SKILL.md §6.1 on the flash of wrong theme. */
    apply() { paint(); return api.state; },

    /** Inline `<head>` snippet that applies the stored theme before first paint. */
    bootScript() {
      return `(function(){try{var m=localStorage.getItem(${JSON.stringify(modeKey)})||'light';`
        + `var p=localStorage.getItem(${JSON.stringify(paletteKey)})||'neutral';`
        + `var r=document.documentElement;r.setAttribute('data-theme',m);`
        + `r.setAttribute('data-palette',p);r.style.setProperty('color-scheme',m);}catch(e){}})();`;
    },
  };

  paint();
  return api;
}

/** Static CSS for all palettes — ship it once instead of setting properties per load. */
export function paletteCss(palettes = PALETTES) {
  const blocks = [];
  for (const [id, p] of Object.entries(palettes)) {
    for (const mode of MODES) {
      const vars = p[mode];
      if (!vars) continue;
      blocks.push(`:root[data-palette="${id}"][data-theme="${mode}"]{`
        + Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';') + `;color-scheme:${mode}}`);
    }
  }
  return blocks.join('\n');
}
