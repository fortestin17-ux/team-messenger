/**
 * platform-dirty-guard — "you have unsaved changes", across several cards on one screen.
 *
 * Source: Company Work Dashboard v3.4-22 — `const DIRTY` (app.js L5043), the
 * per-card `*Dirty()` functions (`brandDirty`, `connDirty`, `syncDirty`, `langDirty`,
 * `translateDirty`, `geminiDirty`, `driveDirty`) and `common.unsavedChangesN` /
 * `common.saveAll`.
 *
 * The Settings screen is a dozen independent cards on one page. The guard has to answer
 * three questions at once: is *this* card dirty (for its Save button), how many cards are
 * dirty (for the banner), and may the user leave (for navigation and `beforeunload`).
 */

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * @param {object} [opts]
 * @param {(state)=>void} [opts.onChange]
 * @param {(a,b)=>boolean} [opts.equals]   Comparison. Default deep-equal by JSON.
 */
export function createDirtyGuard(opts = {}) {
  const onChange = opts.onChange || (() => {});
  const equals = opts.equals || same;
  /** id -> { baseline, read, save, label } */
  const sections = new Map();

  function emit() { onChange(api.state); }

  /** A section whose `read()` differs from the value it was last saved/registered with. */
  function isDirty(id) {
    const s = sections.get(id);
    if (!s) return false;
    try { return !equals(s.read(), s.baseline); } catch { return false; }
  }

  const api = {
    /**
     * @param {string} id
     * @param {object} cfg
     * @param {()=>any} cfg.read      Current draft value.
     * @param {any} [cfg.baseline]    Saved value. Defaults to a snapshot of `read()` now.
     * @param {()=>Promise<any>} [cfg.save]
     * @param {string} [cfg.label]
     * @returns {()=>void} unregister
     */
    register(id, cfg) {
      const read = cfg.read;
      sections.set(id, {
        read,
        baseline: 'baseline' in cfg ? cfg.baseline : snapshot(read),
        save: cfg.save || null,
        label: cfg.label || id,
      });
      emit();
      return () => { sections.delete(id); emit(); };
    },

    /** Call after a successful save: this draft is now the saved value. */
    commit(id, value) {
      const s = sections.get(id);
      if (!s) return false;
      s.baseline = arguments.length > 1 ? clone(value) : snapshot(s.read);
      emit();
      return true;
    },
    commitAll() { for (const id of sections.keys()) api.commit(id); },

    /** Throw the draft away — the caller restores its inputs from `baseline`. */
    baselineOf: (id) => clone(sections.get(id)?.baseline),

    isDirty,
    dirtyIds: () => [...sections.keys()].filter(isDirty),
    get count() { return api.dirtyIds().length; },
    get any() { return api.dirtyIds().length > 0; },
    get state() {
      const ids = api.dirtyIds();
      return { count: ids.length, ids, labels: ids.map((i) => sections.get(i).label) };
    },

    /** Banner text. One dirty card reads differently from several — the source has both. */
    message({ one = 'You have unsaved changes.', many = '{{n}} sections have unsaved changes.' } = {}) {
      const n = api.count;
      if (!n) return '';
      return n === 1 ? one : String(many).replace(/\{\{\s*n\s*\}\}/g, String(n));
    },

    /** Save every dirty card. Reports per-section outcomes instead of failing as a block. */
    async saveAll() {
      const results = [];
      for (const id of api.dirtyIds()) {
        const s = sections.get(id);
        if (!s.save) { results.push({ id, status: 'skipped', reason: 'no save handler' }); continue; }
        try {
          const value = await s.save();
          api.commit(id, value === undefined ? snapshot(s.read) : value);
          results.push({ id, status: 'saved' });
        } catch (error) {
          // One card failing must not discard the other cards' saves.
          results.push({ id, status: 'failed', error });
        }
      }
      emit();
      return results;
    },

    /**
     * Navigation guard. `confirm` is your own dialog (see `shell-toast-modal`); without
     * one, a dirty guard either blocks silently or loses work.
     */
    async canLeave(confirm) {
      if (!api.any) return true;
      if (typeof confirm !== 'function') return false;
      return !!(await confirm(api.state));
    },

    /** `beforeunload`. Returns its own unbind. */
    bindUnload(target) {
      const w = target || (typeof window !== 'undefined' ? window : null);
      if (!w) return () => {};
      const handler = (e) => {
        if (!api.any) return undefined;
        e.preventDefault();
        e.returnValue = '';      // the only string any current browser honours
        return '';
      };
      w.addEventListener('beforeunload', handler);
      return () => w.removeEventListener('beforeunload', handler);
    },

    clear() { sections.clear(); emit(); },
  };
  return api;
}

function snapshot(read) { try { return clone(read()); } catch { return null; } }
function clone(v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v ?? null)); }
