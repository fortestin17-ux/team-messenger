import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSoundAlerts, PRESETS, TRIGGERS, MUTED_STAGES, VOICE_PREFERENCE, FRESH_WINDOW_MS,
} from '../scripts/index.js';

const fakeCtx = () => {
  const started = [];
  return { state: 'running', currentTime: 0, resumed: 0, started,
    resume() { this.resumed += 1; this.state = 'running'; },
    createOscillator: () => ({ connect() {}, start(t) { started.push(t); }, stop() {},
      frequency: { setValueAtTime() {} }, set type(v) {} }),
    createGain: () => ({ connect() {}, gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} } }) };
};
const voice = (name, lang = 'en-US') => ({ name, lang });
const fakeSpeech = (voices = []) => {
  const spoken = [];
  return { spoken, cancelled: 0, resumed: 0,
    getVoices: () => voices, cancel() { this.cancelled += 1; },
    resume() { this.resumed += 1; }, speak(u) { spoken.push(u); } };
};
class FakeUtterance { constructor(text) { this.text = text; } }
const mk = ({ config: cfg, ctx, speech, ...rest } = {}) => {
  const c = ctx === undefined ? fakeCtx() : ctx;
  const s = speech === undefined ? fakeSpeech([voice('Samantha')]) : speech;
  const vibes = [];
  const api = createSoundAlerts({ config: () => ({ ...(cfg || {}) }), audioContext: () => c,
    speech: () => s, Utterance: FakeUtterance, vibrate: (p) => vibes.push(p), ...rest });
  return { api, ctx: c, speech: s, vibes };
};

test('an absent trigger setting means ON', () => {
  const h = mk();
  assert.equal(h.api.isTriggerOn('task.new'), true);
  assert.equal(h.api.chime('task.new').ok, true);
  const off = mk({ config: { SOUND_TRIGGERS: { 'task.new': false } } });
  assert.deepEqual(off.api.chime('task.new'), { ok: false, reason: 'triggerOff', key: 'task.new' });
  assert.equal(off.api.chime('task.stage').ok, true);
});

test('an absent preset means chime, and an unknown one falls back', () => {
  assert.equal(mk().api.presetFor('task.new'), 'chime');
  assert.equal(mk({ config: { SOUND_MAP: { 'task.new': 'bell' } } }).api.presetFor('task.new'), 'bell');
  assert.equal(mk({ config: { SOUND_MAP: { 'task.new': 'kazoo' } } }).api.presetFor('task.new'), 'chime');
});

test('the master switch silences everything, force overrides it', () => {
  const h = mk({ config: { SOUND_ON: false } });
  assert.deepEqual(h.api.chime('task.new'), { ok: false, reason: 'off' });
  assert.equal(h.api.test('task.new').ok, true);
});

test('a chime plays one tone per note and vibrates', () => {
  const h = mk({ config: { SOUND_MAP: { 'task.stage': 'rising' } } });
  const r = h.api.chime('task.stage');
  assert.deepEqual([r.ok, r.preset, r.notes], [true, 'rising', 5]);
  assert.equal(h.ctx.started.length, 5);
  assert.deepEqual(h.ctx.started.map((t) => Math.round(t * 1000)), [0, 130, 260, 390, 520]);
  assert.deepEqual(h.vibes[0], [70, 50, 70, 50, 180]);
});

test('every preset has frequencies and every trigger is listed', () => {
  for (const [name, f] of Object.entries(PRESETS)) {
    assert.ok(Array.isArray(f) && f.length >= 3, name);
    assert.ok(f.every((x) => x > 100 && x < 4000), name);
  }
  assert.equal(TRIGGERS.length, 12);
  assert.ok(TRIGGERS.includes('admin.notice'));
});

test('no audio context is reported, not thrown', () => {
  assert.deepEqual(mk({ ctx: null }).api.chime('task.new'), { ok: false, reason: 'noAudio' });
});

test('unlock resumes audio and speech, once', () => {
  const h = mk();
  h.ctx.state = 'suspended';
  assert.equal(h.api.unlocked, false);
  h.api.unlock();
  assert.deepEqual([h.api.unlocked, h.ctx.resumed, h.speech.resumed], [true, 1, 1]);
  h.api.unlock();
  assert.equal(h.speech.resumed, 1);
});

test('novelty voices are filtered and duplicates collapsed', () => {
  const h = mk({ speech: fakeSpeech([
    voice('Zarvox'), voice('Bells'), voice('Bad News'),
    voice('Eddy (English (US))'), voice('Eddy (English (UK))', 'en-GB'),
    voice('Yuna', 'ko-KR'), voice('Samantha'),
  ]) });
  const names = h.api.usableVoices().map((v) => v.name);
  assert.deepEqual(names, ['Eddy (English (US))', 'Samantha']);
});

test('the preference order wins, then a female-sounding name, then anything', () => {
  assert.equal(mk({ speech: fakeSpeech([voice('Daniel'), voice('Samantha')]) }).api.pickVoice().name, 'Samantha');
  assert.equal(mk({ speech: fakeSpeech([voice('Daniel'), voice('Ava')]) }).api.pickVoice().name, 'Ava');
  assert.equal(mk({ speech: fakeSpeech([voice('Daniel')]) }).api.pickVoice().name, 'Daniel');
  assert.equal(mk({ speech: fakeSpeech([]) }).api.pickVoice(), null);
  assert.ok(VOICE_PREFERENCE.includes('Samantha'));
});

test('a saved voice is honoured, and silently ignored when it is gone', () => {
  const present = mk({ config: { TTS_VOICE: 'Karen' }, speech: fakeSpeech([voice('Samantha'), voice('Karen')]) });
  assert.equal(present.api.pickVoice().name, 'Karen');
  const gone = mk({ config: { TTS_VOICE: 'Karen' }, speech: fakeSpeech([voice('Samantha')]) });
  assert.equal(gone.api.pickVoice().name, 'Samantha');
});

test('speaking is one utterance, cancelling anything queued', () => {
  const h = mk();
  const r = h.api.speak();
  assert.deepEqual([r.ok, r.text, r.voice], [true, 'Task, Task', 'Samantha']);
  assert.equal(h.speech.spoken.length, 1);
  assert.equal(h.speech.cancelled, 1);
  assert.deepEqual([h.speech.spoken[0].rate, h.speech.spoken[0].pitch], [1, 1.25]);
});

test('the voice switch is separate from the chime switch', () => {
  const h = mk({ config: { TTS_ON: false } });
  assert.deepEqual(h.api.speak(), { ok: false, reason: 'off' });
  assert.equal(h.api.chime('task.new').ok, true);
  assert.equal(h.api.testVoice().ok, true);
  assert.deepEqual(mk({ speech: null }).api.speak(), { ok: false, reason: 'noSpeech' });
});

test('assigning a bad voice object does not break speaking', () => {
  const h = mk({ speech: fakeSpeech([voice('Samantha')]) });
  const api = createSoundAlerts({ config: () => ({}), speech: () => h.speech,
    Utterance: class { constructor(t) { this.text = t; } set voice(v) { throw new Error('illegal'); } } });
  assert.equal(api.speak().ok, true);
});

test('alert chimes for everyone and speaks only when relevant', () => {
  const h = mk();
  const quiet = h.api.alert('task.stage', { relevant: false });
  assert.deepEqual([quiet.chime.ok, quiet.voice.reason], [true, 'notRelevant']);
  assert.equal(h.speech.spoken.length, 0);
  const loud = h.api.alert('task.stage', { relevant: true });
  assert.deepEqual([loud.chime.ok, loud.voice.ok], [true, true]);
  assert.equal(h.speech.spoken.length, 1);
});

test('a task is mine as assignee, assigner or creator', () => {
  const { api } = mk();
  const who = { empCode: 'YS', userId: 'u1' };
  assert.equal(api.isMine({ assignees: ['YS'] }, who), true);
  assert.equal(api.isMine({ assignerCode: 'YS' }, who), true);
  assert.equal(api.isMine({ createdBy: 'u1' }, who), true);
  assert.equal(api.isMine({ assignees: ['JH'] }, who), false);
  assert.equal(api.isMine(null, who), false);
});

test('a manager-only stage is not spoken to staff', () => {
  const { api } = mk();
  const task = { assignees: ['YS'] };
  assert.equal(api.stageRelevant(task, 'review', { empCode: 'YS' }), false);
  assert.equal(api.stageRelevant(task, 'review', { empCode: 'YS', isOps: true }), true);
  assert.equal(api.stageRelevant(task, 'approved', { empCode: 'YS' }), true);
  assert.ok(MUTED_STAGES.has('review'));
});

test('a sync speaks when something of mine is recent', () => {
  const { api } = mk();
  const now = Date.parse('2026-10-22T09:00:00Z');
  const fresh = [{ assignees: ['YS'], createdAt: '2026-10-22T08:59:00Z' }];
  const stale = [{ assignees: ['YS'], createdAt: '2026-10-22T08:00:00Z' }];
  const theirs = [{ assignees: ['JH'], createdAt: '2026-10-22T08:59:00Z' }];
  assert.equal(api.freshMine(fresh, { empCode: 'YS' }, now), true);
  assert.equal(api.freshMine(stale, { empCode: 'YS' }, now), false);
  assert.equal(api.freshMine(theirs, { empCode: 'YS' }, now), false);
  assert.equal(api.freshMine([], { empCode: 'YS' }, now), false);
  assert.equal(FRESH_WINDOW_MS, 120000);
});
