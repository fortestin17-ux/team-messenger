# Theme tokens

## The contract

Components read tokens; they never name a colour. Five tokens carry the whole surface:

| Token | Used by |
|---|---|
| `--bg` | page background, the thing the spec calls "background colour" |
| `--card` | panels, modals, table rows, the sidebar |
| `--line` | borders, dividers, table rules |
| `--ink` | primary text |
| `--sub` | secondary text, hints, placeholders, disabled |

Accent colours (`--brand`, `--danger`, `--ok`, `--warn`) are deliberately **not** in a
palette: they carry meaning — a stage chip, an overdue row — and must stay recognisable
whichever background the customer picks. Keep them in your base stylesheet.

## Values

| Palette | Mode | `--bg` | `--card` | `--line` | `--ink` | `--sub` |
|---|---|---|---|---|---|---|
| neutral | light | `#f4f5f7` | `#ffffff` | `#e3e6ea` | `#1d2127` | `#6b7280` |
| neutral | dark  | `#13161b` | `#1b1f26` | `#2a3038` | `#e8eaed` | `#9aa2ad` |
| warm | light | `#faf6f0` | `#fffdfa` | `#ece2d6` | `#241e18` | `#7a6a5a` |
| warm | dark  | `#1a1613` | `#231d19` | `#352c26` | `#f0e8e0` | `#a99789` |
| cool | light | `#f1f5fa` | `#ffffff` | `#dde6f0` | `#16202b` | `#5f7285` |
| cool | dark  | `#0f151c` | `#172029` | `#243140` | `#e4ecf4` | `#8fa3b6` |

`neutral` reproduces the dashboard's shipped surface exactly, so an existing install that
adopts this kit looks unchanged until someone picks another palette.

Every pair meets WCAG AA for body text: `--ink` on `--bg` and on `--card` is at least 4.5:1,
`--sub` on `--card` at least 4.5:1 at the 12.5px the dashboard uses for hints.

## Adding a palette

```js
const theme = createThemeMode({
  palettes: { ...PALETTES, mint: { label: 'Mint',
    light: { '--bg': '#f0f7f3', '--card': '#ffffff', '--line': '#d8e9e0', '--ink': '#13231c', '--sub': '#5c7a6c' },
    dark:  { '--bg': '#0e1713', '--card': '#16211b', '--line': '#243329', '--ink': '#e3f0e9', '--sub': '#8fb0a0' } } },
});
```

Both modes are required. A palette with only `light` renders with the previous mode's
properties still set in dark, which looks like a half-applied theme.

## Migrating an existing stylesheet

1. `grep -nE '#[0-9a-fA-F]{3,8}|rgb\(' styles.css` and sort the hits into the five buckets.
2. Replace each with the token. Leave accents alone.
3. Delete any `@media (prefers-color-scheme: dark)` block — the attribute is the single
   source of truth now, otherwise the OS silently overrides the user's explicit choice.
4. Keep one `:root` block with the fallback values, so the page is still readable if the
   boot script is stripped by a CSP.
