/**
 * shell-layout-switch — "switch side bar <-> top bar", plus the collapse and the
 * mobile drawers that come with it.
 *
 * Source: Company Work Dashboard v3.4-22 — `UI.drawer`, `UI.toggleSidebar`,
 * `UI.setLayoutMode`, `UI.toggleLayout`, `UI.topnavDrawer` (app.js L4821-4866).
 *
 * Four pieces of state that are easy to tangle, and in the source were tangled twice:
 *   layout (sidebar | topnav) · collapsed (desktop) · drawer (mobile) · topnav drawer.
 * The rule that untangles them: **the viewport decides which one a click means.**
 */

export const LAYOUTS = ['sidebar', 'topnav'];
/** Below this width the rail is a drawer, not a rail. Matches the source's media query. */
export const MOBILE_MAX = 1024;

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) };
};

/**
 * @param {object} [opts]
 * @param {Element} [opts.root]          Carries `data-layout` and `.sidebar-collapsed`.
 * @param {()=>number} [opts.width]      Viewport width. Default `window.innerWidth`.
 * @param {Storage} [opts.storage]
 * @param {string} [opts.layoutKey]      Default `'app:layoutMode'`.
 * @param {string} [opts.collapsedKey]   Default `'app:sidebarCollapsed'`.
 * @param {(state)=>void} [opts.onChange]
 */
export function createLayoutSwitch(opts = {}) {
  const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  const layoutKey = opts.layoutKey || 'app:layoutMode';
  const collapsedKey = opts.collapsedKey || 'app:sidebarCollapsed';
  const root = opts.root || (typeof document !== 'undefined' ? document.documentElement : null);
  const width = opts.width || (() => (typeof window !== 'undefined' ? window.innerWidth : 1280));
  const onChange = opts.onChange || (() => {});
  const mobileMax = opts.mobileMax ?? MOBILE_MAX;

  let layout = read(layoutKey, LAYOUTS, 'sidebar');
  let collapsed = readBool(collapsedKey, false);
  let drawer = false;        // mobile rail drawer
  let topDrawer = false;     // top-bar layout's own drawer — deliberately separate state

  function read(key, allowed, fallback) {
    try { const v = storage.getItem(key); return allowed.includes(v) ? v : fallback; } catch { return fallback; }
  }
  function readBool(key, fallback) {
    try { const v = storage.getItem(key); return v === '1' ? true : v === '0' ? false : fallback; } catch { return fallback; }
  }
  function save(key, value) { try { storage.setItem(key, value); } catch { /* private mode */ } }

  const isMobile = () => width() <= mobileMax;

  function paint() {
    if (!root) return;
    root.setAttribute('data-layout', layout);
    root.classList?.toggle('sidebar-collapsed', collapsed && !isMobile());
    root.classList?.toggle('drawer-open', drawer && isMobile());
    root.classList?.toggle('topnav-drawer-open', topDrawer);
  }

  const api = {
    get layout() { return layout; },
    get collapsed() { return collapsed; },
    get drawerOpen() { return drawer; },
    get topDrawerOpen() { return topDrawer; },
    get mobile() { return isMobile(); },
    get state() {
      return { layout, collapsed, drawer, topDrawer, mobile: isMobile() };
    },

    setLayout(mode) {
      if (!LAYOUTS.includes(mode) || mode === layout) return layout;
      layout = mode;
      // Leaving a layout must close its own drawer, or the scrim survives the switch.
      drawer = false; topDrawer = false;
      save(layoutKey, mode); paint(); onChange(api.state);
      return layout;
    },
    /** The header's quick-toggle. Same single source of truth as the Settings card. */
    toggleLayout() { return api.setLayout(layout === 'sidebar' ? 'topnav' : 'sidebar'); },

    /**
     * The one button that means two things. On desktop it collapses the rail; on mobile
     * it opens the drawer. Clicking a *menu item* must never collapse the desktop rail —
     * that is `closeTransient()`, not this.
     */
    toggleRail(force) {
      if (isMobile()) {
        drawer = typeof force === 'boolean' ? force : !drawer;
      } else {
        collapsed = typeof force === 'boolean' ? force : !collapsed;
        save(collapsedKey, collapsed ? '1' : '0');
      }
      paint(); onChange(api.state);
      return api.state;
    },

    setDrawer(on) {
      if (!isMobile()) return api.state;             // no drawer exists on desktop
      drawer = !!on; paint(); onChange(api.state); return api.state;
    },
    toggleTopDrawer(on) {
      topDrawer = typeof on === 'boolean' ? on : !topDrawer;
      paint(); onChange(api.state); return api.state;
    },

    /** Call after navigating: closes anything overlaying, keeps the persisted collapse. */
    closeTransient() {
      if (!drawer && !topDrawer) return api.state;
      drawer = false; topDrawer = false; paint(); onChange(api.state); return api.state;
    },

    /** On resize: a drawer left open from mobile must not linger on desktop. */
    syncViewport() {
      if (!isMobile() && (drawer || topDrawer)) return api.closeTransient();
      paint(); return api.state;
    },

    /** ARIA for the rail button — what the two meanings require. */
    railButtonAttrs() {
      return isMobile()
        ? { 'aria-expanded': String(drawer), 'aria-controls': 'sidebar', 'aria-label': 'Open navigation menu' }
        : { 'aria-expanded': String(!collapsed), 'aria-controls': 'sidebar', 'aria-label': collapsed ? 'Expand sidebar' : 'Collapse sidebar' };
    },

    apply() { paint(); return api.state; },
    bootScript() {
      return `(function(){try{var r=document.documentElement;`
        + `r.setAttribute('data-layout',localStorage.getItem(${JSON.stringify(layoutKey)})||'sidebar');`
        + `if(localStorage.getItem(${JSON.stringify(collapsedKey)})==='1'&&innerWidth>${mobileMax})`
        + `r.classList.add('sidebar-collapsed');}catch(e){}})();`;
    },
  };

  paint();
  return api;
}
