# Reference renderer

The model is renderer-agnostic. This is a complete vanilla rendering, ~40 lines, with the
class hooks the dashboard's stylesheet uses.

```js
function renderPicker(dtp, { t }) {
  const cells = dtp.grid();
  return `
  <div class="dtp-pop" role="dialog" aria-label="${t('dtp.title')}">
    <div class="dtp-head">
      <button class="dtp-nav" onclick="dtp.shiftMonth(-1);paint()" aria-label="${t('common.prev')}">‹</button>
      <span class="dtp-month">${dtp.monthLabel()}</span>
      <button class="dtp-nav" onclick="dtp.shiftMonth(1);paint()" aria-label="${t('common.next')}">›</button>
    </div>
    <div class="dtp-wd">${dtp.weekdays().map((w) => `<span>${w}</span>`).join('')}</div>
    <div class="dtp-grid">${cells.map((c) => `
      <button class="dtp-day${c.outside ? ' out' : ''}${c.today ? ' today' : ''}${c.selected ? ' on' : ''}"
              ${c.disabled ? 'disabled' : ''} aria-current="${c.today ? 'date' : 'false'}"
              onclick="dtp.pickDate('${c.date}');paint()">${c.day}</button>`).join('')}</div>
    <div class="dtp-time">
      <label><input type="checkbox" ${dtp.state.anyTime ? 'checked' : ''}
             onchange="dtp.setAnyTime(this.checked);paint()"> ${t('dtp.anytime')}</label>
      <select ${dtp.state.anyTime ? 'disabled' : ''} onchange="dtp.setTime(this.value, dtp.state.mi);paint()">
        ${dtp.hours().map((h) => `<option ${h === dtp.state.hh ? 'selected' : ''}>${h}</option>`).join('')}
      </select>:
      <select ${dtp.state.anyTime ? 'disabled' : ''} onchange="dtp.setTime(dtp.state.hh, this.value);paint()">
        ${dtp.minutes().map((m) => `<option ${m === dtp.state.mi ? 'selected' : ''}>${m}</option>`).join('')}
      </select>
    </div>
    <div class="dtp-foot">
      <button onclick="dtp.goToday();paint()">${t('common.today')}</button>
      <button onclick="dtp.clear();paint()">${t('common.reset')}</button>
      <button class="primary" onclick="dtp.close();paint()">${t('common.confirm')}</button>
    </div>
  </div>`;
}
```

## CSS hooks

| Class | Note |
|---|---|
| `.dtp-grid` | `display:grid; grid-template-columns:repeat(7,1fr)` — 42 cells, fixed height |
| `.dtp-day.out` | leading/trailing month days: dim, still clickable |
| `.dtp-day.today` | outline only — never the same treatment as `.on` |
| `.dtp-day.on` | selected |
| `.dtp-day[disabled]` | outside `min`/`max` |
| `.dtp-wd` | 7 columns, same template as the grid, or the labels drift |

## Keyboard

Not in the model, because it is pure DOM. The expected bindings:

| Key | Action |
|---|---|
| `←/→/↑/↓` | ±1 day, ±7 days (clamp to `min`/`max`) |
| `PageUp/PageDown` | `shiftMonth(∓1)` |
| `Home/End` | first/last day of the month |
| `Enter` | `pickDate` then `close` |
| `Escape` | `close` without committing |

Roving `tabindex` on the grid — 42 tab stops is unusable. One stop, arrows move within.

## RTL

Arabic ships in this product. `dir="rtl"` on `.dtp-pop` flips the grid automatically
(it is a grid, not floats), but the `‹ ›` buttons must swap their actions or the arrow
visually pointing "back" moves the month forward.
