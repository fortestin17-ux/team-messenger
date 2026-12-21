/**
 * header-notification-center — the bell in the dashboard header.
 *
 * Source: Company Work Dashboard v3.4-22, `const NOTIFY` (app.js L5564).
 *
 * The key idea, and the reason this is worth porting rather than rewriting: notifications
 * are **derived**, never stored. Every open of the bell recomputes the list from the data
 * already in memory. There is no notifications table, nothing to keep in sync, and nothing
 * goes stale — an overdue task stops being overdue the moment it is approved.
 *
 * The consequences are what the engine has to handle:
 *   · "read" is a per-viewer mark on a stable *key*, not on a row id;
 *   · "delete" can only mean "hide this key for good", and so is admin-only and exportable;
 *   · the key must encode the thing *and* the state, so a second comment re-notifies.
 */

/** Severity, lowest number first. `''` is the plain informational level. */
export const LEVELS = ['danger', 'warn', 'brand', ''];
const RANK = { danger: 0, warn: 1, brand: 2, '': 3 };

const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => void m.set(k, String(v)) };
};

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || '{}') || {}; } catch { return {}; }
}

/**
 * @param {object} opts
 * @param {Array<(ctx, add)=>void>} [opts.rules]  Defaults to DEFAULT_RULES.
 * @param {()=>object} opts.context               Everything the rules read. See reference/.
 * @param {Storage} [opts.storage]
 * @param {string} [opts.seenKey]    Default `'app:ntSeen'`.
 * @param {string} [opts.droppedKey] Default `'app:ntDropped'`.
 * @param {(key:string)=>string} [opts.t] Label lookup; defaults to the key itself.
 */
export function createNotificationCenter(opts = {}) {
  const rules = opts.rules || DEFAULT_RULES;
  const context = opts.context || (() => ({}));
  const storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : memoryStorage());
  const seenKey = opts.seenKey || 'app:ntSeen';
  const droppedKey = opts.droppedKey || 'app:ntDropped';

  let seen = readJson(storage, seenKey);
  let dropped = readJson(storage, droppedKey);

  const persist = (key, value) => {
    try { storage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
  };

  function build() {
    const ctx = context();
    if (!ctx || !ctx.me) return [];
    const out = [];
    const add = (n) => { if (n && n.key) out.push({ lv: '', icon: '', title: '', desc: '', at: '', go: null, ...n }); };
    for (const rule of rules) {
      try { rule(ctx, add); } catch { /* one broken rule must not empty the bell */ }
    }
    return out
      .filter((n) => !dropped[n.key])
      .sort((a, b) => (RANK[a.lv] ?? 3) - (RANK[b.lv] ?? 3)
        || String(b.at || '').localeCompare(String(a.at || '')));
  }

  const api = {
    build,
    list: () => build().map((n) => ({ ...n, seen: !!seen[n.key] })),
    /** Badge number. The source caps the *display* at 99+, not the count. */
    unseen: () => build().filter((n) => !seen[n.key]).length,
    badge: (n = api.unseen()) => (n > 99 ? '99+' : String(n)),

    /** Called when the panel opens: everything currently listed becomes read. */
    markAllSeen() {
      let changed = false;
      for (const n of build()) if (!seen[n.key]) { seen[n.key] = 1; changed = true; }
      if (changed) persist(seenKey, seen);
      return changed;
    },
    markSeen(key) {
      if (seen[key]) return false;
      seen[key] = 1; persist(seenKey, seen); return true;
    },
    isSeen: (key) => !!seen[key],

    /**
     * Hide a derived notification for good. Admin/manager only — see §4 of SKILL.md for
     * why this is a privileged action and not a per-user dismiss.
     */
    drop(key, { allowed = false } = {}) {
      if (!allowed || !key || dropped[key]) return false;
      dropped[key] = 1; persist(droppedKey, dropped); return true;
    },
    restore(key) {
      if (!dropped[key]) return false;
      delete dropped[key]; persist(droppedKey, dropped); return true;
    },
    droppedKeys: () => Object.keys(dropped),

    /** Export the current list before dropping any of it. */
    exportJson() {
      return JSON.stringify({ at: new Date().toISOString(), items: api.list() }, null, 2);
    },

    /** Drop housekeeping: forget marks for keys no rule produces any more. */
    prune() {
      const live = new Set(build().map((n) => n.key));
      let changed = false;
      for (const k of Object.keys(seen)) if (!live.has(k)) { delete seen[k]; changed = true; }
      if (changed) persist(seenKey, seen);
      return changed;
    },
  };
  return api;
}

/* ---------------------------------------------------------------------------
   The shipped rules. Each is `(ctx, add) => void`; ctx is whatever `context()`
   returned. Compose your own set — pass `rules: [...DEFAULT_RULES, mine]`.
--------------------------------------------------------------------------- */

const DAY = 86400000;
const titleOf = (ctx, t) => (ctx.taskTitle ? ctx.taskTitle(t) : t.title || '');
const names = (ctx, codes) => (codes || []).map((c) => (ctx.empName ? ctx.empName(c) : c)).join(', ');

/** An admin-authored broadcast, always first, red, and silently gone once it expires. */
export const adminNoticeRule = (ctx, add) => {
  const n = ctx.config?.ADMIN_NOTICE;
  if (!n || !n.text) return;
  if (n.expiresAt && ctx.now >= Date.parse(n.expiresAt)) return;
  add({ lv: 'danger', icon: '📣', title: ctx.t('nt.adminNotice'), desc: n.text, at: n.setAt,
    go: 'settings', key: `an:${n.setAt}` });
};

export const pendingApprovalRule = (ctx, add) => {
  if (!ctx.isAdmin) return;
  for (const t of ctx.tasks || []) {
    if (t.status !== 'submitted') continue;
    add({ lv: 'brand', icon: '👍', title: ctx.t('nt.pendingApproval'),
      desc: `${t.taskId} · ${titleOf(ctx, t)} · ${names(ctx, t.assignees)}`,
      at: t.submittedAt, go: { task: t.id }, key: `ap:${t.id}:${t.submittedAt || ''}` });
  }
};

/** Approved but still missing a manual score — the thing that quietly never gets done. */
export const unratedRule = (ctx, add) => {
  if (!ctx.isAdmin) return;
  const manual = (ctx.perfItems || []).filter((i) => !i.auto);
  for (const t of ctx.tasks || []) {
    if (t.status !== 'approved') continue;
    if (!manual.some((i) => (t.scores || {})[i.id] == null)) continue;
    add({ lv: 'warn', icon: '📊', title: ctx.t('nt.unrated'), desc: `${t.taskId} · ${titleOf(ctx, t)}`,
      at: t.approvedAt, go: { evaluate: t.id }, key: `ev:${t.id}` });
  }
};

/** Overdue (red) and due within 36 h (amber). Keyed by day, so it re-notifies tomorrow. */
export const dueRule = (ctx, add) => {
  for (const t of ctx.tasks || []) {
    if (t.status !== 'open' || !t.due) continue;
    if (!ctx.isAdmin && !ctx.isMine(t)) continue;
    const diff = Date.parse(ctx.dueAt(t.due)) - ctx.now;
    if (diff < 0) {
      add({ lv: 'danger', icon: '⚠️', title: ctx.t('nt.overdue'),
        desc: `${t.taskId} · ${titleOf(ctx, t)} · ${ctx.t('nt.daysLate', { n: Math.floor(-diff / DAY) })}`,
        at: t.due, go: { task: t.id }, key: `od:${t.id}:${ctx.today}` });
    } else if (diff <= 36 * 3600e3) {
      add({ lv: 'warn', icon: '⏳', title: ctx.t('nt.dueSoon'),
        desc: `${t.taskId} · ${titleOf(ctx, t)} · ${ctx.t('nt.hoursLeft', { n: Math.round(diff / 3600000) })}`,
        at: t.due, go: { task: t.id }, key: `dl:${t.id}:${ctx.today}` });
    }
  }
};

/** A task assigned to me in the last three days. */
export const newAssignmentRule = (ctx, add) => {
  for (const t of ctx.tasks || []) {
    if (t.status !== 'open' || !ctx.isMine(t)) continue;
    if (ctx.now - Date.parse(t.createdAt || 0) >= 3 * DAY) continue;
    add({ lv: 'brand', icon: '📥', title: ctx.t('nt.newAssign'),
      desc: `${t.taskId} · ${titleOf(ctx, t)} · ${ctx.t('nt.assignedBy', { name: ctx.empName(t.assignerCode) })}`,
      at: t.createdAt, go: { task: t.id }, key: `nw:${t.id}` });
  }
};

/** Unread comments, both directions, only on items the viewer is party to. */
export const unreadCommentRule = (ctx, add) => {
  if (!ctx.unreadCount) return;
  for (const t of ctx.tasks || []) {
    if (!ctx.unreadVisible(t)) continue;
    const n = ctx.unreadCount(t);
    if (!n) continue;
    const last = (t.comments || []).filter((c) => c.who !== ctx.me.id).slice(-1)[0] || {};
    add({ lv: 'brand', icon: '💬', title: ctx.t('cmt.newTitle', { n }),
      desc: `${t.taskId} · ${last.whoName || ''} · ${String(last.text || '').slice(0, 40)}`,
      at: last.at, go: { task: t.id }, key: `cm:${t.id}:${last.at || ''}` });
  }
};

/** A daily-report slot whose hour has passed with nothing filed. */
export const missingDailyRule = (ctx, add) => {
  if (!ctx.me?.code || !ctx.slots) return;
  for (const slot of ctx.slots) {
    if (slot.due == null || ctx.hour < slot.due) continue;
    const filed = (ctx.daily || []).some((r) =>
      r.empCode === ctx.me.code && r.date === ctx.today && r.slot === slot.key);
    if (filed) continue;
    add({ lv: 'danger', icon: '📝', title: `${slot.n}. ${slot.label} ${ctx.t('nt.notReported')}`,
      desc: ctx.t('nt.notReportedDesc'), at: '', go: 'daily',
      key: `dm:${ctx.me.code}:${ctx.today}:${slot.key}` });
  }
};

export const reportPendingRule = (ctx, add) => {
  if (!ctx.isAdmin) return;
  for (const r of ctx.daily || []) {
    if (r.date !== ctx.today || r.status === 'approved') continue;
    add({ lv: 'brand', icon: '📝', title: ctx.t('nt.reportPending'),
      desc: `${ctx.empName(r.empCode)} · ${ctx.slotLabel ? ctx.slotLabel(r.slot) : r.slot}`,
      at: r.at, go: { daily: [r.empCode, r.slot] }, key: `dr:${r.id}:${r.at || ''}` });
  }
};

export const draftPendingRule = (ctx, add) => {
  if (!ctx.isAdmin) return;
  for (const d of ctx.assigns || []) {
    if (d.status !== 'draft') continue;
    add({ lv: 'warn', icon: '🎯', title: ctx.t('nt.draftPending'),
      desc: `${d.scope === 'all' ? ctx.t('nt.allStaff') : ctx.empName(d.scope)} · ${ctx.t('common.items', { n: (d.items || []).length })}`,
      at: d.createdAt, go: 'assign', key: `as:${d.id}` });
  }
};

/** The next few timetable entries today, and planner items due today. Capped at 4 each:
 *  a day with 30 entries would otherwise bury every other notification. */
export const upcomingTodayRule = (ctx, add) => {
  const tt = (ctx.timetable || [])
    .filter((r) => r.date === ctx.today && +r.hour >= ctx.hour
      && (ctx.isAdmin || !r.owner || r.owner === ctx.me?.code))
    .sort((a, b) => a.hour - b.hour).slice(0, 4);
  for (const r of tt) {
    add({ lv: '', icon: '⏱', title: `${ctx.t('nt.todayAt', { h: String(r.hour).padStart(2, '0') })} ${r.type || ''}`,
      desc: r.title + (r.owner ? ` · ${ctx.empName(r.owner)}` : ''), at: '',
      go: { timetable: r.id }, key: `tt:${r.id}:${ctx.today}` });
  }
  const pl = (ctx.planner || [])
    .filter((p) => !p.checked && p.date === ctx.today
      && (ctx.isAdmin || ctx.isMine(p))).slice(0, 4);
  for (const p of pl) {
    add({ lv: '', icon: '🗓', title: ctx.t('nt.dueToday'),
      desc: `${p.title || p.name} · ${p.category || ''}`, at: '',
      go: { planner: p.id }, key: `pl:${p.id}:${ctx.today}` });
  }
};

export const DEFAULT_RULES = [
  adminNoticeRule, pendingApprovalRule, unratedRule, dueRule, newAssignmentRule,
  reportPendingRule, draftPendingRule, missingDailyRule, upcomingTodayRule, unreadCommentRule,
];
