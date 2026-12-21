import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLayoutSwitch, LAYOUTS, MOBILE_MAX } from '../scripts/index.js';

const store = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), map: m };
};
const fakeRoot = () => {
  const attrs = {}; const classes = new Set();
  return { attrs, classes,
    setAttribute: (k, v) => { attrs[k] = v; },
    classList: { toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)), contains: (c) => classes.has(c) } };
};
const mk = (over = {}) => {
  const root = fakeRoot(); const s = over.storage || store();
  let w = over.w ?? 1280;
  const api = createLayoutSwitch({ root, storage: s, width: () => w, ...over });
  return { api, root, s, setWidth: (n) => { w = n; } };
};

test('defaults to the sidebar layout, expanded', () => {
  const { api, root } = mk();
  assert.equal(api.layout, 'sidebar');
  assert.equal(api.collapsed, false);
  assert.equal(root.attrs['data-layout'], 'sidebar');
  assert.deepEqual(LAYOUTS, ['sidebar', 'topnav']);
});

test('layout toggle persists and both entry points agree', () => {
  const { api, s, root } = mk();
  assert.equal(api.toggleLayout(), 'topnav');
  assert.equal(s.map.get('app:layoutMode'), 'topnav');
  assert.equal(root.attrs['data-layout'], 'topnav');
  assert.equal(api.setLayout('sidebar'), 'sidebar');
  assert.equal(api.setLayout('carousel'), 'sidebar');
});

test('the rail button collapses on desktop and persists', () => {
  const { api, s, root } = mk();
  api.toggleRail();
  assert.equal(api.collapsed, true);
  assert.equal(s.map.get('app:sidebarCollapsed'), '1');
  assert.ok(root.classes.has('sidebar-collapsed'));
  api.toggleRail();
  assert.equal(s.map.get('app:sidebarCollapsed'), '0');
});

test('the same button opens the drawer on mobile and does not touch the collapse', () => {
  const { api, s, root } = mk({ w: 800 });
  api.toggleRail();
  assert.equal(api.drawerOpen, true);
  assert.equal(api.collapsed, false);
  assert.equal(s.map.get('app:sidebarCollapsed'), undefined);
  assert.ok(root.classes.has('drawer-open'));
  assert.ok(!root.classes.has('sidebar-collapsed'));
});

test('a stored collapse is not applied while on mobile', () => {
  const s = store(); s.setItem('app:sidebarCollapsed', '1');
  const { api, root } = mk({ storage: s, w: 800 });
  assert.equal(api.collapsed, true);
  assert.ok(!root.classes.has('sidebar-collapsed'));
});

test('navigating closes overlays but keeps the collapse', () => {
  const { api } = mk();
  api.toggleRail();                 // collapsed on desktop
  api.toggleTopDrawer(true);
  api.closeTransient();
  assert.equal(api.collapsed, true);
  assert.equal(api.topDrawerOpen, false);
});

test('switching layout closes both drawers', () => {
  const { api } = mk({ w: 800 });
  api.setDrawer(true); api.toggleTopDrawer(true);
  api.toggleLayout();
  assert.equal(api.drawerOpen, false);
  assert.equal(api.topDrawerOpen, false);
});

test('widening the window drops a drawer left open on mobile', () => {
  const { api, setWidth, root } = mk({ w: 800 });
  api.setDrawer(true);
  assert.equal(api.drawerOpen, true);
  setWidth(1400);
  api.syncViewport();
  assert.equal(api.drawerOpen, false);
  assert.ok(!root.classes.has('drawer-open'));
});

test('setDrawer is a no-op on desktop', () => {
  const { api } = mk({ w: 1400 });
  api.setDrawer(true);
  assert.equal(api.drawerOpen, false);
});

test('the two drawers are independent state', () => {
  const { api } = mk({ w: 800 });
  api.setDrawer(true);
  api.toggleTopDrawer(true);
  api.toggleTopDrawer(false);
  assert.equal(api.drawerOpen, true);
});

test('aria describes the drawer on mobile and the rail on desktop', () => {
  const { api, setWidth } = mk({ w: 1400 });
  assert.equal(api.railButtonAttrs()['aria-expanded'], 'true');   // rail is shown
  api.toggleRail();
  assert.equal(api.railButtonAttrs()['aria-expanded'], 'false');  // rail is collapsed
  setWidth(800);
  assert.equal(api.railButtonAttrs()['aria-expanded'], 'false');  // drawer is closed
  api.setDrawer(true);
  assert.equal(api.railButtonAttrs()['aria-expanded'], 'true');
});

test('onChange fires for every real change only', () => {
  let n = 0;
  const { api } = mk({ onChange: () => { n += 1; } });
  api.setLayout('topnav'); api.setLayout('topnav'); api.closeTransient();
  assert.equal(n, 1);
});

test('bootScript is inline, guarded and breakpoint-aware', () => {
  const { api } = mk();
  const s = api.bootScript();
  assert.ok(s.includes('"app:layoutMode"'));
  assert.ok(s.includes(`innerWidth>${MOBILE_MAX}`));
  assert.ok(s.includes('catch(e)'));
  assert.ok(!s.includes('\n'));
});
