/**
 * notify-sound-alerts — a chime per event type, and a spoken alert only for what
 * actually concerns the listener.
 *
 * Source: Company Work Dashboard v3.4-22 — `const SOUND` (app.js L4705),
 * `SOUND_PRESETS`, `SOUND_TRIGGERS_LIST`, `ttsMine()`, `ttsStageRelevant()`,
 * `ttsFreshMine()`, `TTS_MUTED_STAGES`, `setSound()`, `setSoundTrigger()`,
 * `setSoundPreset()`.
 *
 * Two rules decide whether anything is heard:
 *
 *   1. **An absent setting means ON.** `SOUND_TRIGGERS` and `SOUND_MAP` are side tables:
 *      a key nobody has touched behaves exactly as it did before the feature shipped, so
 *      deploying it changes nothing in any existing workspace.
 *   2. **The chime is for everyone; the voice is only for you.** A chime says "something
 *      happened"; a spoken alert says "this is yours". Speaking every event trains people
 *      to ignore it.
 */

/** Every trigger the settings checklist offers. `ideas` shares `planner.check`. */
export const TRIGGERS = ['task.new', 'task.comment', 'task.stage', 'planner.new',
  'planner.check', 'timetable.check', 'daily.save', 'daily.submitted', 'assign.approved',
  'sync.task', 'sync.planner', 'admin.notice'];

/** Frequencies in Hz, played 130 ms apart. */
export const PRESETS = {
  chime: [523, 659, 784, 1047],
  bell: [880, 880, 1174],
  pulse: [392, 392, 392],
  rising: [330, 415, 523, 659, 784],
};
export const DEFAULT_PRESET = 'chime';
/** Stage changes between managers. Staff hear the chime, not the voice. */
export const MUTED_STAGES = new Set(['review']);
/** A sync reports a count, not an id: anything created in this window counts as mine. */
export const FRESH_WINDOW_MS = 2 * 60000;

const NOTE_MS = 130;
const TONE_MS = 320;

/** Bright, clear English voices, in preference order. Installed voices differ per OS. */
export const VOICE_PREFERENCE = [
  'Samantha', 'Google US English',
  'Microsoft Aria Online (Natural) - English (United States)',
  'Microsoft Jenny Online (Natural) - English (United States)',
  'Microsoft Zira - English (United States)',
  'Karen', 'Moira', 'Tessa', 'Serena', 'Allison', 'Ava', 'Susan',
  'Google UK English Female', 'Fiona',
];
/** macOS ships these under `getVoices()`; they emit a noise, not words. */
const NOVELTY = /bells|boing|bubbles|cellos|organ|trinoids|whisper|zarvox|bad news|good news|jester|wobble|superstar/i;

/**
 * @param {object} [opts]
 * @param {()=>object} [opts.config]   `SOUND_ON`, `SOUND_TRIGGERS`, `SOUND_MAP`, `TTS_ON`, `TTS_VOICE`
 * @param {()=>any} [opts.audioContext]
 * @param {()=>object} [opts.speech]   `speechSynthesis`
 * @param {Function} [opts.Utterance]  `SpeechSynthesisUtterance`
 * @param {(ms)=>void} [opts.vibrate]
 * @param {string} [opts.phrase]       Spoken word. Said once, as `"<word>, <word>"`.
 */
export function createSoundAlerts(opts = {}) {
  const config = opts.config || (() => ({}));
  const makeContext = opts.audioContext || (() => {
    const C = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    return C ? new C() : null;
  });
  const speechOf = opts.speech || (() => (typeof window !== 'undefined' ? window.speechSynthesis : null));
  const Utterance = opts.Utterance || (typeof window !== 'undefined' ? window.SpeechSynthesisUtterance : null);
  const vibrate = opts.vibrate || ((p) => { try { navigator?.vibrate?.(p); } catch { /* unsupported */ } });
  const phrase = opts.phrase || 'Task';

  let ctx = null;
  let unlocked = false;
  let voice = null;

  const soundOn = () => config().SOUND_ON !== false;
  const ttsOn = () => config().TTS_ON !== false;
  /** Absent means ON — see the module comment. */
  const triggerOn = (key) => !key || (config().SOUND_TRIGGERS || {})[key] !== false;
  const presetFor = (key) => {
    const name = key && (config().SOUND_MAP || {})[key];
    return PRESETS[name] ? name : DEFAULT_PRESET;
  };

  function context() {
    try {
      if (!ctx) ctx = makeContext();
      if (ctx?.state === 'suspended') ctx.resume?.();
      return ctx;
    } catch { return null; }
  }

  const api = {
    TRIGGERS, PRESETS, MUTED_STAGES,
    get unlocked() { return unlocked; },
    triggers: () => TRIGGERS.slice(),
    presets: () => Object.keys(PRESETS),
    presetFor, isTriggerOn: triggerOn,

    /**
     * Autoplay policy: nothing plays before a user gesture. Call from a real click, and
     * also from a passive first-click listener.
     */
    unlock() {
      if (unlocked) return true;
      unlocked = true;
      context();
      try { const s = speechOf(); s?.resume?.(); s?.getVoices?.(); } catch { /* unsupported */ }
      return true;
    },

    /** Play the chime for a trigger. Silent when off, unknown triggers still play. */
    chime(key, { force = false } = {}) {
      if (!force && !soundOn()) return { ok: false, reason: 'off' };
      if (!force && !triggerOn(key)) return { ok: false, reason: 'triggerOff', key };
      const c = context();
      if (!c) return { ok: false, reason: 'noAudio' };
      const name = presetFor(key);
      const freqs = PRESETS[name];
      const t0 = c.currentTime || 0;
      try {
        freqs.forEach((f, i) => {
          const at = t0 + i * (NOTE_MS / 1000);
          const osc = c.createOscillator();
          const gain = c.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, at);
          // Ramp from a tiny value: exponentialRamp cannot start at 0, and a square
          // start clicks audibly.
          gain.gain.setValueAtTime(0.0001, at);
          gain.gain.exponentialRampToValueAtTime(0.2, at + 0.015);
          gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
          osc.connect(gain); gain.connect(c.destination);
          osc.start(at); osc.stop(at + TONE_MS / 1000);
        });
      } catch (error) { return { ok: false, reason: 'failed', error }; }
      vibrate([70, 50, 70, 50, 180]);
      return { ok: true, preset: name, notes: freqs.length };
    },

    /* ---- voice ---- */
    usableVoices() {
      let all = [];
      try { all = speechOf()?.getVoices?.() || []; } catch { all = []; }
      const english = all.filter((v) => /^en(-|_|$)/i.test(v.lang || '') && !NOVELTY.test(v.name || ''));
      // macOS lists one speaker several times, one per language. Collapse by base name.
      const seen = new Set();
      return english.filter((v) => {
        const base = String(v.name || '').split('(')[0].trim();
        if (seen.has(base)) return false;
        seen.add(base); return true;
      });
    },
    pickVoice() {
      const all = api.usableVoices();
      if (!all.length) return null;
      const saved = config().TTS_VOICE;
      // A saved voice can vanish (another machine, a profile change) — resolve it each
      // time rather than trusting the stored name.
      const exact = saved && all.find((v) => v.name === saved);
      if (exact) return exact;
      for (const want of VOICE_PREFERENCE) {
        const hit = all.find((v) => v.name === want);
        if (hit) return hit;
      }
      return all.find((v) => /samantha|aria|jenny|zira|karen|moira|tessa|serena|allison|ava|susan|female|woman/i.test(v.name || ''))
        || all[0] || null;
    },
    /** Chrome fills the voice list asynchronously; call when `onvoiceschanged` fires. */
    refreshVoices() { voice = null; return api.usableVoices().length; },

    /** One utterance, `"Task, Task"` — two queued ones stutter and can be dropped. */
    speak({ force = false } = {}) {
      if (!force && !ttsOn()) return { ok: false, reason: 'off' };
      const s = speechOf();
      if (!s || !Utterance) return { ok: false, reason: 'noSpeech' };
      try {
        const u = new Utterance(`${phrase}, ${phrase}`);
        const v = voice || (voice = api.pickVoice());
        // Assigning a plain object to `u.voice` throws in Chrome, hence its own try.
        if (v) { try { u.voice = v; u.lang = v.lang || 'en-US'; } catch { u.lang = 'en-US'; } }
        else u.lang = 'en-US';
        u.rate = 1.0; u.pitch = 1.25; u.volume = 1;
        s.cancel();
        s.speak(u);
        return { ok: true, voice: v?.name || null, text: u.text };
      } catch (error) { return { ok: false, reason: 'failed', error }; }
    },

    /** Chime always; speak only when it concerns the listener. */
    alert(key, { relevant = false, force = false } = {}) {
      const c = api.chime(key, { force });
      const spoke = relevant ? api.speak({ force }) : { ok: false, reason: 'notRelevant' };
      return { chime: c, voice: spoke };
    },

    /** Test buttons: play regardless of the switches. */
    test(key) { return api.chime(key, { force: true }); },
    testVoice() { return api.speak({ force: true }); },

    /* ---- relevance ---- */
    /** Is this task mine, as assignee, assigner, or its creator? */
    isMine(task, { empCode, userId } = {}) {
      if (!task) return false;
      if (empCode && (task.assignees || []).includes(empCode)) return true;
      if (empCode && task.assignerCode === empCode) return true;
      return !!(userId && task.createdBy === userId);
    },
    /** A stage change: mine, and not a manager-only step. */
    stageRelevant(task, to, who = {}) {
      if (MUTED_STAGES.has(to) && !who.isOps) return false;
      return api.isMine(task, who);
    },
    /** A sync reports a count, not ids: anything of mine created recently counts. */
    freshMine(tasks, who = {}, now = Date.now()) {
      return (tasks || []).some((t) => api.isMine(t, who)
        && now - Date.parse(t.createdAt || 0) < FRESH_WINDOW_MS);
    },
  };

  return api;
}
