/**
 * setting-brand — Settings › Brand: logo image, company name, system name, tagline.
 *
 * Source: Company Work Dashboard v3.4-22 — `companyName()`, `brandDefaultLogo()`,
 * `brandLogo/Company/System/Tagline()`, `applyBrand()`, `setBrand()`, `pickBrandLogo()`,
 * `applyBrandDraft()`, `removeBrandLogo()`, `saveBrand()`, `resetBrand()`.
 *
 * The rule the whole feature turns on: **an empty stored value means "use the default",
 * never "show nothing".** `BRAND_COMPANY: ''` renders the workspace's own name; clearing
 * a field is how you reset it. That is what makes one deployment serve several companies
 * without a per-company build (see `auth-company-routing`).
 */

export const BRAND_KEYS = ['BRAND_LOGO', 'BRAND_COMPANY', 'BRAND_SYSTEM', 'BRAND_TAGLINE'];
export const LOGO_MAX_MB = 4;      // original upload ceiling
export const LOGO_TARGET_PX = 256; // raster images are downscaled to this longest edge

/** First alphanumeric of the company name on a rounded tile. Deliberately a data URL:
 *  no request, no 404, correct on the login screen before any settings have loaded. */
export function initialBadge(companyName, { color = '#1c6fc2' } = {}) {
  const ch = (String(companyName || '').match(/[A-Za-z0-9]/) || ['?'])[0].toUpperCase();
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">'
    + `<rect width="64" height="64" rx="12" fill="${color}"/>`
    + '<text x="32" y="43" font-size="32" font-family="Arial,sans-serif" font-weight="bold"'
    + ` fill="#fff" text-anchor="middle">${ch}</text></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/**
 * @param {object} opts
 * @param {()=>object} opts.config        Settings object holding the BRAND_* keys.
 * @param {()=>string} [opts.workspaceName] The company's own name — the naming fallback.
 * @param {(key)=>string} [opts.t]        For the shipped system name and tagline.
 * @param {()=>string} [opts.defaultLogo] The shipped brand mark, used when nothing was
 *   uploaded. Without it the fallback is the company-initial badge. Supply it so the
 *   sidebar, the Settings preview and the login screen never show different defaults.
 * @param {(patch)=>Promise<void>} [opts.save]
 * @param {(entry)=>void} [opts.audit]
 * @param {()=>boolean} [opts.canEdit]    Admin or manager, in the source.
 */
export function createBrand(opts = {}) {
  const config = opts.config || (() => ({}));
  const workspaceName = opts.workspaceName || (() => 'Workspace');
  const t = opts.t || ((k) => k);
  const save = opts.save || (async () => {});
  const audit = opts.audit || (() => {});
  const canEdit = opts.canEdit || (() => true);
  const defaultLogo = opts.defaultLogo || null;

  /** null = untouched; '' = the user removed it; a string = a pending upload. */
  let draftLogo = null;

  const trimmed = (key) => String(config()[key] || '').trim();

  const api = {
    /* ---- resolved values: stored, else default. Never empty. ---- */
    company: () => trimmed('BRAND_COMPANY') || workspaceName(),
    system: () => trimmed('BRAND_SYSTEM') || t('brand.name'),
    tagline: () => trimmed('BRAND_TAGLINE') || t('login.tag'),
    logo: () => trimmed('BRAND_LOGO') || (defaultLogo && defaultLogo()) || initialBadge(api.company()),
    /** True only when a real image was uploaded — the favicon must not become a data badge. */
    hasCustomLogo: () => !!trimmed('BRAND_LOGO'),

    /** Everything a shell needs to paint itself, in one object. */
    view() {
      const company = api.company();
      const system = api.system();
      return {
        company, system, tagline: api.tagline(),
        logo: draftLogo !== null
          ? (draftLogo || (defaultLogo && defaultLogo()) || initialBadge(company))
          : api.logo(),
        title: `${company} · ${system}`,
        favicon: api.hasCustomLogo() ? trimmed('BRAND_LOGO') : null,
        isDraft: draftLogo !== null,
      };
    },

    /* ---- the logo draft ---- */
    /** Validate before reading the file: a 20 MB upload should fail instantly. */
    validateLogoFile(file) {
      if (!file) return { ok: false, reason: 'empty' };
      if (String(file.type || '').indexOf('image/') !== 0) {
        return { ok: false, reason: 'type', message: t('toast.brandLogoType') };
      }
      if (file.size > LOGO_MAX_MB * 1024 * 1024) {
        return { ok: false, reason: 'size', mb: +(file.size / 1024 / 1024).toFixed(1), max: LOGO_MAX_MB,
          message: t('toast.brandLogoBig') };
      }
      return { ok: true, vector: file.type === 'image/svg+xml' };
    },
    setDraftLogo(dataUrl) { draftLogo = String(dataUrl || ''); return api.view(); },
    removeLogo() { draftLogo = ''; return api.view(); },
    discardDraft() { draftLogo = null; return api.view(); },
    get draft() { return draftLogo; },

    /** Target box for a raster downscale; SVG is stored as-is. */
    scaleTo(width, height, px = LOGO_TARGET_PX) {
      const scale = Math.min(1, px / Math.max(width || 1, height || 1));
      return {
        width: Math.max(1, Math.round((width || px) * scale)),
        height: Math.max(1, Math.round((height || px) * scale)),
        scaled: scale < 1,
      };
    },

    /* ---- persistence ---- */
    async apply(fields = {}) {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const cfg = config();
      const before = Object.fromEntries(BRAND_KEYS.map((k) => [k, cfg[k] || '']));
      const patch = {};
      if (draftLogo !== null) patch.BRAND_LOGO = draftLogo;
      for (const [key, field] of [['BRAND_COMPANY', 'company'], ['BRAND_SYSTEM', 'system'], ['BRAND_TAGLINE', 'tagline']]) {
        if (field in fields) patch[key] = String(fields[field] ?? '').trim();
      }
      await save(patch);
      Object.assign(cfg, patch);
      draftLogo = null;
      // The logo is a data URL and can be megabytes — the audit records that it changed,
      // never the bytes, or one brand change fills the log table.
      audit({ action: 'update', module: 'settings', targetId: 'brand', before,
        after: { ...patch, BRAND_LOGO: patch.BRAND_LOGO === undefined ? undefined : (patch.BRAND_LOGO ? 'set' : '') } });
      return { ok: true, patch, view: api.view() };
    },

    /** Back to defaults: clear all four, do not write placeholder text. */
    async reset() {
      if (!canEdit()) return { ok: false, reason: 'forbidden' };
      const cfg = config();
      const before = Object.fromEntries(BRAND_KEYS.map((k) => [k, cfg[k] || '']));
      const patch = Object.fromEntries(BRAND_KEYS.map((k) => [k, '']));
      await save(patch);
      Object.assign(cfg, patch);
      draftLogo = null;
      audit({ action: 'update', module: 'settings', targetId: 'brand', before, after: 'default' });
      return { ok: true, view: api.view() };
    },

    /** For `platform-dirty-guard`. */
    readDraft: (fields = {}) => ({
      logo: draftLogo !== null ? draftLogo : trimmed('BRAND_LOGO'),
      company: String(fields.company ?? trimmed('BRAND_COMPANY')).trim(),
      system: String(fields.system ?? trimmed('BRAND_SYSTEM')).trim(),
      tagline: String(fields.tagline ?? trimmed('BRAND_TAGLINE')).trim(),
    }),
    baseline: () => ({
      logo: trimmed('BRAND_LOGO'), company: trimmed('BRAND_COMPANY'),
      system: trimmed('BRAND_SYSTEM'), tagline: trimmed('BRAND_TAGLINE'),
    }),
  };
  return api;
}

/**
 * Paint a DOM shell from `view()`. Every node is optional — the same function runs on the
 * login screen, where most of them do not exist yet.
 */
export function paintBrand(view, doc) {
  const d = doc || (typeof document !== 'undefined' ? document : null);
  if (!d || !view) return 0;
  let n = 0;
  const img = (id) => { const el = d.getElementById(id); if (el) { el.src = view.logo; el.alt = view.company; el.hidden = false; n += 1; } };
  const text = (id, value) => { const el = d.getElementById(id); if (el) { el.textContent = value; n += 1; } };
  img('brandMark'); img('topnavMark'); img('loginBrandMark');
  text('brandName', view.system);
  text('brandCompany', view.company);
  text('loginBrand', view.company);
  text('loginTagText', view.tagline);
  if ('title' in d) { d.title = view.title; n += 1; }
  const icon = d.querySelector?.('link[rel="icon"]');
  if (icon && view.favicon) { icon.href = view.favicon; n += 1; }
  return n;
}
