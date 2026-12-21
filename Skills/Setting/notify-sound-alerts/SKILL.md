---
name: notify-sound-alerts
description: Port per-trigger notification sounds and a relevance-gated spoken alert — WebAudio chimes with four presets, a settings model where an absent key means ON so deploying it changes nothing in existing workspaces, autoplay unlocking, a voice picker that filters macOS novelty voices and collapses duplicates, one utterance rather than two queued ones, and a relevance test so staff hear a chime for everything but a voice only for their own work. Use when adding notification sounds, spoken alerts or per-event sound settings.
---

# Sound alerts

Source: Company Work Dashboard v3.4-22 — `const SOUND`, `SOUND_PRESETS`,
`SOUND_TRIGGERS_LIST`, `ttsMine()`, `ttsStageRelevant()`, `TTS_MUTED_STAGES`.
**Status: ported verbatim**, frequencies and timings included.

## 1. Two rules

**An absent setting means ON.** `SOUND_TRIGGERS` and `SOUND_MAP` are side tables: a key
nobody has touched behaves exactly as it did before the feature shipped. So the feature
can be deployed to every workspace and nothing changes until an admin ticks something.
Storing a full default map instead would make the first deploy a behaviour change in
every workspace, which is the thing to avoid.

**The chime is for everyone; the voice is only for you.** A chime says "something
happened". A spoken alert says "this is yours". Speaking every event trains people to
ignore the voice, which is the one signal that was worth having.

## 2. Triggers and presets

| Trigger | Fired by |
|---|---|
| `task.new` `task.comment` `task.stage` | `module-task-*` |
| `planner.new` `planner.check` | `module-work-calendar` (and the idea box) |
| `timetable.check` | `module-timetable` |
| `daily.save` `daily.submitted` | `module-daily-report` |
| `assign.approved` | `module-task-assign` |
| `sync.task` `sync.planner` | `data-realtime-sync` |
| `admin.notice` | `setting-admin-notice` |

Presets: `chime` (4 rising notes) · `bell` · `pulse` · `rising` (5 notes).

## 3. API

| Member | Notes |
|---|---|
| `unlock()` / `unlocked` | autoplay policy — call from a real click |
| `chime(key, {force})` | `off` · `triggerOff` · `noAudio` |
| `speak({force})` | one utterance, `"Task, Task"` |
| `alert(key, {relevant})` | chime always, voice when relevant |
| `test(key)` / `testVoice()` | play regardless of the switches |
| `usableVoices()` / `pickVoice()` / `refreshVoices()` | the picker |
| `isMine(task, who)` / `stageRelevant(task, to, who)` / `freshMine(tasks, who)` | relevance |
| `presetFor(key)` / `isTriggerOn(key)` | the settings view |

## 4. Wiring

```js
const sound = createSoundAlerts({ config: () => CONFIG });

addEventListener('pointerdown', () => sound.unlock(), { once: true, capture: true });
enableBtn.onclick = () => { sound.unlock(); sound.test('task.new'); };
speechSynthesis?.addEventListener?.('voiceschanged', () => sound.refreshVoices());

// a stage change
sound.alert('task.stage', { relevant: sound.stageRelevant(task, to, { empCode, userId, isOps }) });
// a sync that only knows a count
sound.alert('sync.task', { relevant: sound.freshMine(newTasks, { empCode, userId }) });
```

## 5. Pitfalls already solved

1. **Storing a default map** makes the first deploy change behaviour everywhere. Absent
   means on.
2. **Autoplay policy.** Nothing plays before a gesture. Ship a real "Enable alerts"
   button *and* a passive first-click listener; `AudioContext` must be resumed and
   `speechSynthesis.resume()` called.
3. **macOS novelty voices.** `getVoices()` includes Bells, Boing, Bubbles, Organ, Zarvox,
   Bad News — they emit a noise, not words. Filtered by name.
4. **Duplicate voices.** macOS lists one speaker once per language (`Eddy ×3`). Collapsed
   by the name before `(`.
5. **A saved voice that no longer exists** (another machine, a profile change) — resolved
   against the live list each time, falling back silently.
6. **Two queued utterances** sound stuttered and can be dropped mid-queue. One utterance,
   `"Task, Task"`.
7. **`u.voice = {...}` throws in Chrome** when the object is not a real voice; its own
   `try`.
8. **`exponentialRampToValueAtTime` cannot start at 0**, and a square start clicks. Ramp
   from 0.0001.
9. **`getVoices()` is empty on a cold start.** Re-pick on `voiceschanged`.
10. **Speaking a manager-only stage** tells staff about `review` steps that do not concern
    them.

## 6. Reference

`reference/sound.md` — the presets, the settings shape, and the relevance rules.

## 7. Related

The `reply-alert-sound` skill is the same engine with an admin-defined spoken word and a
Voice/Chime/Off mode; this one is the per-trigger, relevance-gated variant.

## 8. Test

```bash
npm test
```
