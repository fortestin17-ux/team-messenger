import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createThemeMode, paletteCss, PALETTES, MODES } from '../scripts/index.js';

const fakeStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};
const fakeRoot = () => {
  const attrs = {}, props = {};
  return {
    attrs, props,
    setAttribute: (k, v) => { attrs[k] = v; },
    getAttribute: (k) => attrs[k] ?? null,
    style: { setProperty: (k, v) => { props[k] = v; } },
  };
};
const fakeMedia = (matches) => {
  const listeners = [];
  return {
    matches,
    addEventListener: (_e, fn) => listeners.push(fn),
    removeEventListener: (_e, fn) => listeners.splice(listeners.indexOf(fn), 1),
    flip(v) { this.matches = v; listeners.forEach((f) => f()); },
    get count() { return listeners.length; },
  };
};

test('defaults to light and neutral, not to the OS', () => {
  const root = fakeRoot();
  const t = createThemeMode({ root, storage: fakeStorage(), media: fakeMedia(true) });
  assert.equal(t.mode, 'light');
  assert.equal(t.palette, 'neutral');
  assert.equal(root.attrs['data-theme'], 'light');
});

test('toggle flips, persists and repaints tokens', () => {
  const root = fakeRoot(); const s = fakeStorage();
  const t = createThemeMode({ root, storage: s, media: fakeMedia(false) });
  assert.equal(t.toggle(), 'dark');
  assert.equal(s.map.get('app:theme'), 'dark');
  assert.equal(root.attrs['data-theme'], 'dark');
  assert.equal(root.props['--bg'], PALETTES.neutral.dark['--bg']);
  assert.equal(t.toggle(), 'light');
  assert.equal(root.props['--bg'], PALETTES.neutral.light['--bg']);
});

test('color-scheme follows the mode so native widgets match', () => {
  const root = fakeRoot();
  const t = createThemeMode({ root, storage: fakeStorage(), media: fakeMedia(false) });
  assert.equal(root.props['color-scheme'], 'light');
  t.setMode('dark');
  assert.equal(root.props['color-scheme'], 'dark');
});

test('palette switch keeps the mode and swaps every token', () => {
  const root = fakeRoot();
  const t = createThemeMode({ root, storage: fakeStorage(), media: fakeMedia(false) });
  t.setMode('dark');
  t.setPalette('warm');
  assert.equal(t.mode, 'dark');
  assert.equal(root.attrs['data-palette'], 'warm');
  assert.equal(root.props['--bg'], PALETTES.warm.dark['--bg']);
});

test('junk and unknown ids fall back instead of breaking', () => {
  const s = fakeStorage();
  s.setItem('app:theme', 'neon'); s.setItem('app:palette', 'plaid');
  const t = createThemeMode({ root: fakeRoot(), storage: s, media: fakeMedia(false) });
  assert.equal(t.mode, 'light');
  assert.equal(t.palette, 'neutral');
  assert.equal(t.setPalette('plaid'), 'neutral');
});

test('a stored choice is restored', () => {
  const s = fakeStorage();
  s.setItem('app:theme', 'dark'); s.setItem('app:palette', 'cool');
  const t = createThemeMode({ root: fakeRoot(), storage: s, media: fakeMedia(false) });
  assert.equal(t.state.mode, 'dark');
  assert.equal(t.state.vars['--bg'], PALETTES.cool.dark['--bg']);
});

test("setMode('system') resolves the media query once", () => {
  const t = createThemeMode({ root: fakeRoot(), storage: fakeStorage(), media: fakeMedia(true) });
  assert.equal(t.setMode('system'), 'dark');
});

test('followSystem tracks changes and unsubscribes cleanly', () => {
  const media = fakeMedia(false);
  const t = createThemeMode({ root: fakeRoot(), storage: fakeStorage(), media });
  const off = t.followSystem();
  assert.equal(media.count, 1);
  media.flip(true);
  assert.equal(t.mode, 'dark');
  off();
  assert.equal(media.count, 0);
});

test('paletteCss emits every palette x mode with color-scheme', () => {
  const css = paletteCss();
  for (const id of Object.keys(PALETTES)) {
    for (const mode of MODES) {
      assert.ok(css.includes(`[data-palette="${id}"][data-theme="${mode}"]`), `${id}/${mode} missing`);
    }
  }
  assert.equal((css.match(/color-scheme:/g) || []).length, Object.keys(PALETTES).length * MODES.length);
});

test('every palette defines both modes and the full token set', () => {
  const tokens = Object.keys(PALETTES.neutral.light);
  for (const [id, p] of Object.entries(PALETTES)) {
    for (const mode of MODES) {
      assert.ok(p[mode], `${id} is missing ${mode}`);
      assert.deepEqual(Object.keys(p[mode]).sort(), tokens.slice().sort(), `${id}/${mode} token mismatch`);
    }
  }
});

test('bootScript is self-contained, guarded and uses the configured keys', () => {
  const t = createThemeMode({ root: fakeRoot(), storage: fakeStorage(), media: fakeMedia(false), modeKey: 'x:theme' });
  const s = t.bootScript();
  assert.match(s, /^\(function\(\)\{try\{/);
  assert.ok(s.includes('"x:theme"'));
  assert.ok(s.includes('catch(e)'));
  assert.ok(!s.includes('\n'));
});
