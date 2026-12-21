import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFontSetting, FONT_STACKS, FONT_VAR, FONT_SAMPLE } from '../scripts/index.js';

const fakeRoot = () => { const props = {}; return { props, style: { setProperty: (k, v) => { props[k] = v; } } }; };
const mk = (cfg = {}, over = {}) => {
  const config = { FONT: '', ...cfg }; const root = fakeRoot(); const saved = []; const audits = [];
  const api = createFontSetting({ config: () => config, root,
    save: async (p) => saved.push(p), audit: (e) => audits.push(e), ...over });
  return { api, config, root, saved, audits };
};

test('unset renders the default stack', () => {
  const { api, root } = mk();
  assert.equal(api.key(), 'default');
  api.apply();
  assert.equal(root.props[FONT_VAR], FONT_STACKS.default.stack);
});

test('an unknown or removed key falls back to default, not to nothing', () => {
  assert.equal(mk({ FONT: 'comic' }).api.key(), 'default');
  assert.equal(mk({ FONT: 'comic' }).api.stack('comic'), FONT_STACKS.default.stack);
});

test('every shipped stack carries a CJK face and a generic family', () => {
  for (const [id, f] of Object.entries(FONT_STACKS)) {
    assert.match(f.stack, /Noto Sans KR|Noto Serif KR|Malgun Gothic|Nanum Myeongjo/, `${id} has no CJK face`);
    assert.match(f.stack, /(sans-serif|serif|monospace)$/, `${id} has no generic family`);
    assert.ok(f.label);
  }
  assert.equal(Object.keys(FONT_STACKS).length, 4);
});

test('preview applies without saving and can be discarded', () => {
  const { api, config, root, saved } = mk({ FONT: 'serif' });
  api.preview('compact');
  assert.equal(root.props[FONT_VAR], FONT_STACKS.compact.stack);
  assert.equal(config.FONT, 'serif');
  assert.equal(saved.length, 0);
  api.discardDraft();
  assert.equal(root.props[FONT_VAR], FONT_STACKS.serif.stack);
  assert.equal(api.draft, null);
});

test('preview ignores an unknown key', () => {
  const { api } = mk();
  assert.equal(api.preview('nope'), 'default');
  assert.equal(api.draft, null);
});

test('commit persists the draft, audits before/after and re-applies', async () => {
  const { api, config, root, saved, audits } = mk({ FONT: 'default' });
  api.preview('rounded');
  const r = await api.commit();
  assert.deepEqual(r, { ok: true, font: 'rounded' });
  assert.equal(config.FONT, 'rounded');
  assert.deepEqual(saved[0], { FONT: 'rounded' });
  assert.deepEqual([audits[0].before, audits[0].after], ['default', 'rounded']);
  assert.equal(root.props[FONT_VAR], FONT_STACKS.rounded.stack);
  assert.equal(api.draft, null);
});

test('commit with no draft keeps the saved value', async () => {
  const { api, config } = mk({ FONT: 'serif' });
  await api.commit();
  assert.equal(config.FONT, 'serif');
});

test('a viewer without permission cannot commit', async () => {
  const { api, config, saved } = mk({ FONT: 'default' }, { canEdit: () => false });
  api.preview('serif');
  assert.deepEqual(await api.commit(), { ok: false, reason: 'forbidden' });
  assert.equal(config.FONT, 'default');
  assert.equal(saved.length, 0);
});

test('options carry the stack and the mixed-script sample', () => {
  const o = mk().api.options();
  assert.equal(o.length, 4);
  assert.equal(o[0].sample, FONT_SAMPLE);
  assert.match(FONT_SAMPLE, /가/);
  assert.equal(o.find((x) => x.id === 'serif').stack, FONT_STACKS.serif.stack);
});

test('css() emits one rule per stack and bootScript is guarded', () => {
  const { api } = mk();
  const css = api.css();
  for (const id of Object.keys(FONT_STACKS)) assert.ok(css.includes(`[data-font="${id}"]`));
  assert.equal(css.split('\n').length, 4);
  const b = api.bootScript();
  assert.ok(b.includes('catch(e)') && b.includes('data-font') && !b.includes('\n'));
});

test('apply never throws when the root is not ready', () => {
  const api = createFontSetting({ config: () => ({ FONT: 'serif' }), root: null });
  assert.equal(api.apply(), 'serif');
});

test('readDraft and baseline feed the dirty guard', () => {
  const { api } = mk({ FONT: 'serif' });
  assert.deepEqual(api.baseline(), { font: 'serif' });
  api.preview('compact');
  assert.deepEqual(api.readDraft(), { font: 'compact' });
});
