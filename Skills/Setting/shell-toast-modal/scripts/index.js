/**
 * shell-toast-modal — the three UI primitives every other feature calls.
 *
 * Source: Company Work Dashboard v3.4-22 — `toast()` (app.js L4819), `UI.modal` /
 * `UI.close` (L4866), `confirmBox()` (L5026) and the global Escape handler.
 *
 * Small, but worth porting exactly: every skill in this library calls `toast()` on
 * success and `confirm()` before anything destructive, and both have behaviour that is
 * easy to get subtly wrong (stacking, focus, the promise that never settles).
 */

export const TOAST_KINDS = ['info', 'ok', 'warn', 'danger'];
const DURATION = { info: 2600, ok: 2600, warn: 4000, danger: 5200 };

/**
 * @param {object} [opts]
 * @param {(toasts)=>void} [opts.render]  Receives the live list; you draw it.
 * @param {number} [opts.max=4]           Oldest is dropped beyond this.
 * @param {(fn,ms)=>any} [opts.setTimer]
 * @param {(h)=>void} [opts.clearTimer]
 */
export function createToaster(opts = {}) {
  const render = opts.render || (() => {});
  const max = opts.max ?? 4;
  const setTimer = opts.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = opts.clearTimer || ((h) => clearTimeout(h));
  let seq = 0;
  const list = [];

  const paint = () => render(list.map((t) => ({ ...t, timer: undefined })));

  function dismiss(id) {
    const i = list.findIndex((t) => t.id === id);
    if (i < 0) return false;
    clearTimer(list[i].timer);
    list.splice(i, 1);
    paint();
    return true;
  }

  function show(message, kind = 'info', { duration, key } = {}) {
    const text = String(message ?? '').trim();
    if (!text) return null;
    const lv = TOAST_KINDS.includes(kind) ? kind : 'info';

    // Same message twice in a row is one toast with a counter, not two stacked copies —
    // a failing sync otherwise fills the screen with identical rows.
    const dedupeKey = key || `${lv}:${text}`;
    const existing = list.find((t) => t.key === dedupeKey);
    if (existing) {
      existing.count += 1;
      clearTimer(existing.timer);
      existing.timer = setTimer(() => dismiss(existing.id), duration ?? DURATION[lv]);
      paint();
      return existing.id;
    }

    const id = ++seq;
    const toast = { id, key: dedupeKey, text, kind: lv, count: 1, at: Date.now(), timer: null };
    toast.timer = setTimer(() => dismiss(id), duration ?? DURATION[lv]);
    list.push(toast);
    while (list.length > max) dismiss(list[0].id);
    paint();
    return id;
  }

  return {
    show,
    info: (m, o) => show(m, 'info', o),
    ok: (m, o) => show(m, 'ok', o),
    warn: (m, o) => show(m, 'warn', o),
    danger: (m, o) => show(m, 'danger', o),
    dismiss,
    clear() { while (list.length) dismiss(list[0].id); },
    list: () => list.map((t) => ({ ...t, timer: undefined })),
  };
}

/**
 * Modal stack + confirm.
 *
 * @param {object} [opts]
 * @param {(view)=>void} [opts.render]  `{ open, wide, content, title }`.
 * @param {Document} [opts.doc]         For the Escape binding and focus restore.
 */
export function createModals(opts = {}) {
  const render = opts.render || (() => {});
  const doc = opts.doc || (typeof document !== 'undefined' ? document : null);
  const stack = [];
  let lastFocus = null;

  const top = () => stack[stack.length - 1] || null;
  const paint = () => {
    const m = top();
    render(m ? { open: true, ...m } : { open: false, content: '', title: '', wide: false });
  };

  function open(content, { wide = false, title = '', onClose, dismissible = true } = {}) {
    if (!stack.length && doc) lastFocus = doc.activeElement || null;
    const id = Symbol('modal');
    stack.push({ id, content, wide, title, onClose, dismissible });
    paint();
    return id;
  }

  /** Close the top modal (or a specific one). Always settles its `onClose`. */
  function close(id, result) {
    if (!stack.length) return false;
    const i = id ? stack.findIndex((m) => m.id === id) : stack.length - 1;
    if (i < 0) return false;
    const [m] = stack.splice(i, 1);
    paint();
    if (!stack.length && lastFocus && lastFocus.focus) {
      try { lastFocus.focus(); } catch { /* detached */ }
      lastFocus = null;
    }
    m.onClose?.(result);
    return true;
  }

  /**
   * Promise-based confirm. Resolves `false` on Escape, on the scrim and on close —
   * a confirm that can be dismissed without settling leaks the caller's `await` forever.
   */
  function confirm({ title = '', message = '', confirmLabel = 'OK', cancelLabel = 'Cancel',
                     danger = false, requireNote = false } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (v) => { if (!settled) { settled = true; resolve(v); } };
      const id = open({ kind: 'confirm', title, message, confirmLabel, cancelLabel, danger, requireNote },
        { onClose: (r) => done(r ?? false) });
      // The caller's buttons call these:
      confirm.accept = (note) => { close(id, requireNote ? { ok: true, note } : true); };
      confirm.reject = () => close(id, false);
    });
  }

  function bindEscape() {
    if (!doc) return () => {};
    const handler = (e) => {
      if (e.key !== 'Escape') return;
      const m = top();
      if (m && m.dismissible !== false) { e.preventDefault(); close(); }
    };
    doc.addEventListener('keydown', handler);
    return () => doc.removeEventListener('keydown', handler);
  }

  return {
    open, close, confirm, bindEscape,
    closeAll() { while (stack.length) close(); },
    get depth() { return stack.length; },
    get isOpen() { return stack.length > 0; },
    top,
  };
}

/** Keeps Tab inside an open dialog. Returns its own unbind. */
export function trapFocus(container, doc) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!d || !container) return () => {};
  const SEL = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),'
    + 'textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
  const handler = (e) => {
    if (e.key !== 'Tab') return;
    const items = Array.from(container.querySelectorAll(SEL)).filter((el) => el.offsetParent !== null || !('offsetParent' in el));
    if (!items.length) return;
    const first = items[0]; const last = items[items.length - 1];
    if (e.shiftKey && d.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && d.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  d.addEventListener('keydown', handler);
  return () => d.removeEventListener('keydown', handler);
}
