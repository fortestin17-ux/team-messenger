# Row model and markup

## A row

| Field | Use |
|---|---|
| `key` | module key — the permission key and the route. Never shown raw. |
| `icon` `base` | shipped glyph and shipped name |
| `label` | what the sidebar will show (rename, else `base`) |
| `renamed` | render `label` bold and offer a "restore" affordance |
| `visible` | the − / ＋ button state |
| `adminOnly` | disable the hide button, show the chip |
| `canMoveUp` / `canMoveDown` | disable ▲ on the first row and ▼ on the last |

## Reference markup

```js
const rowHtml = (r) => `<tr>
  <td class="nowrap">
    <button class="btn sm" ${r.canMoveUp ? '' : 'disabled'} onclick="sbmMove(${r.index},-1)">▲</button>
    <button class="btn sm" ${r.canMoveDown ? '' : 'disabled'} onclick="sbmMove(${r.index},1)">▼</button>
  </td>
  <td><b>${r.icon} ${esc(r.base)}</b>${r.adminOnly ? ` <span class="chip">${t('settings.menu.adminOnlyChip')}</span>` : ''}</td>
  <td>${r.renamed ? `<b>${esc(r.label)}</b>` : `<span class="sub">${esc(r.base)}</span>`}</td>
  <td class="nowrap">
    <button class="btn sm" onclick="sbmRename('${r.key}')">✎</button>
    <button class="btn sm ${r.visible ? 'danger' : 'ok'}" ${r.adminOnly ? 'disabled' : ''}
            onclick="sbmToggle('${r.key}')">${r.visible ? '−' : '＋'}</button>
  </td></tr>`;
```

Arrows rather than drag-and-drop: the source made that choice for a list of seven on
touch screens, and it is also the accessible default — every move is a button with a name.
`moveTo()` is there if you add dragging; keep the arrows as well.

## Renames and translation

A rename is **per workspace, not per language**: `MENU_LABELS.tasks = 'Jobs'` shows "Jobs"
in all eleven languages. That is intentional — a company that calls them "Jobs" calls them
that whichever language the reader picked. If a translated rename is wanted, it belongs in
`setting-language-overrides`, which is keyed by language, and the rename should be cleared
to let `nav.tasks` resolve normally.

## Relationship to permissions

Hiding a module is **not** a permission. `MENUS[k] === false` removes it from the sidebar
for non-admins, but a user who still holds `read` could reach it by URL — the route guard
in `shell-sidebar-nav.resolve()` is what stops that, and the real gate is
`setting-permissions`. Use hiding for "we do not use this module", not for access control.
