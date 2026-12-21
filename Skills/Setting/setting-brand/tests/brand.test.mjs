import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBrand, paintBrand, initialBadge, LOGO_MAX_MB, LOGO_TARGET_PX, BRAND_KEYS } from '../scripts/index.js';

const mk = (cfg = {}, over = {}) => {
  const config = { BRAND_LOGO: '', BRAND_COMPANY: '', BRAND_SYSTEM: '', BRAND_TAGLINE: '', ...cfg };
  const saved = []; const audits = [];
  const api = createBrand({
    config: () => config,
    workspaceName: () => 'Acme Co',
    t: (k) => ({ 'brand.name': 'Work Management System', 'login.tag': 'Enterprise Work Dashboard' })[k] || k,
    save: async (p) => { saved.push(p); },
    audit: (e) => audits.push(e),
    ...over,
  });
  return { api, config, saved, audits };
};

test('empty means default, for all four values', () => {
  const { api } = mk();
  assert.equal(api.company(), 'Acme Co');
  assert.equal(api.system(), 'Work Management System');
  assert.equal(api.tagline(), 'Enterprise Work Dashboard');
  assert.ok(api.logo().startsWith('data:image/svg+xml,'));
  assert.equal(api.hasCustomLogo(), false);
});

test('whitespace is not a value', () => {
  const { api } = mk({ BRAND_COMPANY: '   ' });
  assert.equal(api.company(), 'Acme Co');
});

test('the generated badge uses the first alphanumeric, upper-cased', () => {
  assert.ok(decodeURIComponent(initialBadge('messenger')).includes('>V<'));
  assert.ok(decodeURIComponent(initialBadge('  7-Eleven')).includes('>7<'));
  assert.ok(decodeURIComponent(initialBadge('…')).includes('>?<'));
  assert.ok(decodeURIComponent(initialBadge('루비아 Tour')).includes('>T<'));
});

test('file validation runs before the bytes are read', () => {
  const { api } = mk();
  assert.equal(api.validateLogoFile(null).reason, 'empty');
  assert.equal(api.validateLogoFile({ type: 'application/pdf', size: 10 }).reason, 'type');
  const big = api.validateLogoFile({ type: 'image/png', size: (LOGO_MAX_MB + 1) * 1024 * 1024 });
  assert.equal(big.reason, 'size');
  assert.equal(big.max, 4);
  assert.deepEqual(api.validateLogoFile({ type: 'image/svg+xml', size: 900 }), { ok: true, vector: true });
  assert.equal(api.validateLogoFile({ type: 'image/png', size: 900 }).vector, false);
});

test('downscale only shrinks, and keeps the aspect ratio', () => {
  const { api } = mk();
  assert.deepEqual(api.scaleTo(1024, 512), { width: 256, height: 128, scaled: true });
  assert.deepEqual(api.scaleTo(64, 64), { width: 64, height: 64, scaled: false });
  assert.equal(api.scaleTo(0, 0).width, LOGO_TARGET_PX);
});

test('a draft previews without saving, and can be discarded', () => {
  const { api, config } = mk({ BRAND_LOGO: 'data:old' });
  api.setDraftLogo('data:new');
  assert.equal(api.view().logo, 'data:new');
  assert.equal(api.view().isDraft, true);
  assert.equal(config.BRAND_LOGO, 'data:old');
  api.discardDraft();
  assert.equal(api.view().logo, 'data:old');
});

test('removing the logo previews the generated badge', () => {
  const { api } = mk({ BRAND_LOGO: 'data:old', BRAND_COMPANY: 'Messenger' });
  api.removeLogo();
  assert.ok(api.view().logo.startsWith('data:image/svg+xml,'));
  assert.ok(decodeURIComponent(api.view().logo).includes('>V<'));
});

test('apply trims, persists, clears the draft and audits without the bytes', async () => {
  const { api, config, saved, audits } = mk({ BRAND_COMPANY: 'Old' });
  api.setDraftLogo('data:image/png;base64,AAAA');
  const r = await api.apply({ company: '  Messenger  ', system: 'Ops', tagline: '' });
  assert.equal(r.ok, true);
  assert.equal(config.BRAND_COMPANY, 'Messenger');
  assert.equal(config.BRAND_LOGO, 'data:image/png;base64,AAAA');
  assert.equal(api.draft, null);
  assert.equal(saved[0].BRAND_COMPANY, 'Messenger');
  assert.equal(audits[0].after.BRAND_LOGO, 'set');
  assert.equal(audits[0].before.BRAND_COMPANY, 'Old');
  assert.ok(!JSON.stringify(audits[0]).includes('base64'));
});

test('clearing a name brings the default back', async () => {
  const { api } = mk({ BRAND_COMPANY: 'Messenger' });
  await api.apply({ company: '' });
  assert.equal(api.company(), 'Acme Co');
});

test('reset clears every key', async () => {
  const { api, config, audits } = mk({ BRAND_LOGO: 'x', BRAND_COMPANY: 'y', BRAND_SYSTEM: 'z', BRAND_TAGLINE: 'w' });
  await api.reset();
  for (const k of BRAND_KEYS) assert.equal(config[k], '');
  assert.equal(audits[0].after, 'default');
  assert.equal(api.company(), 'Acme Co');
});

test('a viewer without permission changes nothing', async () => {
  const { api, config, saved } = mk({ BRAND_COMPANY: 'Keep' }, { canEdit: () => false });
  assert.deepEqual(await api.apply({ company: 'Hack' }), { ok: false, reason: 'forbidden' });
  assert.deepEqual(await api.reset(), { ok: false, reason: 'forbidden' });
  assert.equal(config.BRAND_COMPANY, 'Keep');
  assert.equal(saved.length, 0);
});

test('view carries the title and only a real logo as favicon', () => {
  const plain = mk({ BRAND_COMPANY: 'Messenger', BRAND_SYSTEM: 'Ops' }).api.view();
  assert.equal(plain.title, 'Messenger · Ops');
  assert.equal(plain.favicon, null);
  assert.equal(mk({ BRAND_LOGO: 'data:png' }).api.view().favicon, 'data:png');
});

test('paintBrand writes only the nodes that exist', () => {
  const nodes = {
    brandMark: { src: '', alt: '', hidden: true },
    brandCompany: { textContent: '' },
  };
  const icon = { href: '' };
  const doc = { title: '', getElementById: (id) => nodes[id] || null, querySelector: () => icon };
  const { api } = mk({ BRAND_COMPANY: 'Messenger', BRAND_LOGO: 'data:png' });
  const n = paintBrand(api.view(), doc);
  assert.ok(n >= 4);
  assert.equal(nodes.brandMark.src, 'data:png');
  assert.equal(nodes.brandMark.hidden, false);
  assert.equal(nodes.brandCompany.textContent, 'Messenger');
  assert.equal(doc.title, 'Messenger · Work Management System');
  assert.equal(icon.href, 'data:png');
});

test('readDraft and baseline feed the dirty guard', () => {
  const { api } = mk({ BRAND_COMPANY: 'Old' });
  assert.deepEqual(api.baseline(), { logo: '', company: 'Old', system: '', tagline: '' });
  api.setDraftLogo('data:new');
  assert.deepEqual(api.readDraft({ company: ' New ' }),
    { logo: 'data:new', company: 'New', system: '', tagline: '' });
});
