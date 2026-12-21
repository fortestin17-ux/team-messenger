# Sound

## Presets

| Name | Frequencies (Hz) | Character |
|---|---|---|
| `chime` | 523 · 659 · 784 · 1047 | C-E-G-C rising — the default |
| `bell` | 880 · 880 · 1174 | two strikes and a lift |
| `pulse` | 392 · 392 · 392 | flat, insistent |
| `rising` | 330 · 415 · 523 · 659 · 784 | five notes, the most attention-getting |

Each note starts 130 ms after the previous one and lasts 320 ms, so `chime` runs about
0.7 s and `rising` about 1 s. A sine wave with a 15 ms attack and a 300 ms exponential
decay — long enough to be heard across a room, short enough not to be annoying at the
fifth occurrence.

Keep them short. A notification sound is heard dozens of times a day by someone who did
not choose it.

## Settings

```json
{ "SOUND_ON": true,
  "SOUND_TRIGGERS": { "sync.task": false },
  "SOUND_MAP": { "task.stage": "bell" },
  "TTS_ON": true, "TTS_VOICE": "Samantha" }
```

| Key | Absent means |
|---|---|
| `SOUND_ON` | on |
| `SOUND_TRIGGERS[key]` | **on** — only an explicit `false` silences a trigger |
| `SOUND_MAP[key]` | `chime` |
| `TTS_ON` | on |
| `TTS_VOICE` | pick automatically |

Both side tables stay small: they hold only what an admin has changed, which also makes
them readable in a settings diff.

## Relevance

| Event | Speak when |
|---|---|
| `task.new`, `task.comment` | the task is mine (assignee, assigner, or I created it) |
| `task.stage` | mine **and** the stage is not manager-only (`review`) |
| `sync.*` | something of mine was created in the last 2 minutes |
| `admin.notice` | always — it is addressed to everyone |
| everything else | chime only |

The sync case is the awkward one: a delta reports a count, not ids. The two-minute window
is the source's answer — recent enough to be about this sync, loose enough to survive a
slow round trip.

## Autoplay

```js
addEventListener('pointerdown', () => sound.unlock(), { once: true, capture: true });
addEventListener('keydown', () => sound.unlock(), { once: true, capture: true });
```

Plus a visible **Enable alerts** button, because a user who never clicks the page never
hears anything and has no way to find out why. The button both unlocks and plays one
sample, so the unlock is self-evidently done.

## Accessibility

Sound is an **additional** channel, never the only one. Everything that chimes must also
appear in the notification centre (`header-notification-center`) and, where it matters, as
a toast (`shell-toast-modal`). Someone with the volume off must lose nothing.
