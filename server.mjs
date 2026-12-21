/**
 * ============================================================================
 *  Messenger Console 통합 메신저 서버 — 단일 파일 완결판 (코딩 작업 불필요)
 * ============================================================================
 *  실행:  npm i express  →  node server.mjs
 *  의존성: express 단 하나. (DB·네이티브 모듈 없음 / Node 18+ 내장 fetch 사용)
 *
 *  저장소: 기본은 메모리(Map/Array). DB 없이 바로 테스트됩니다.
 *          STORE_FILE 을 지정하면 종료 시 JSON 파일로 저장·기동 시 복구합니다.
 *
 *  프론트엔드(단일 HTML 대시보드)가 요구하는 5개 엔드포인트 + 웹훅을 모두 제공합니다.
 *    1. POST   /api/connectors/sync      Graph API 대화 폴링 · 누락 보정
 *    2. GET    /api/connectors           연결/토큰 상태 조회
 *    3. PUT    /api/channels/:id         자격증명 저장 + 즉시 연결 테스트
 *    4. DELETE /api/channels/:id         자격증명 삭제
 *    5. POST   /api/inquiries/:id/reply  실제 답변 전송
 *    +  POST/GET /webhook                외부 채널 이벤트 수신
 *
 *  모든 오류는 프론트 규격으로 통일:  { error, kind, hint, retryable }
 * ============================================================================
 */

import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* ══════════════════════════════════════════════════════════════════════════
   0. 설정 — 환경변수로 덮어쓸 수 있고, 없으면 아래 기본값으로 그냥 돕니다
   ══════════════════════════════════════════════════════════════════════════ */
const CFG = {
  port: Number(process.env.PORT || 3000),
  publicBase: (process.env.PUBLIC_BASE || '').replace(/\/$/, ''),
  dashboardToken: process.env.DASHBOARD_TOKEN || 'change-me-token',
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean),
  slaMinutes: Number(process.env.SLA_MINUTES || 10),
  storeFile: process.env.STORE_FILE || '',          // 예: ./store.json (비우면 순수 메모리)
  graphBase: (process.env.GRAPH_BASE || 'https://graph.facebook.com').replace(/\/$/, ''),
  syncSec: Math.max(Number(process.env.MESSENGER_SYNC_SEC || 300), 60),
};
const slaLimitMs = () => CFG.slaMinutes * 60000;

/* ══════════════════════════════════════════════════════════════════════════
   1. 메모리 저장소 — DB 없이 동작. 구조는 SQLite 버전과 동일합니다.
   ══════════════════════════════════════════════════════════════════════════ */
const DB = {
  inquiries: new Map(),   // id → inquiry
  msgIndex: new Set(),    // externalId (메시지 단위 중복 차단)
  creds: new Map(),       // KEY → value
  audit: [],              // 감사 로그 (최근 1000건)
};
const THREAD_WINDOW_MS = 24 * 60 * 60 * 1000;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* 선택적 파일 영속화 */
function loadStore() {
  if (!CFG.storeFile || !fs.existsSync(CFG.storeFile)) return;
  try {
    const j = JSON.parse(fs.readFileSync(CFG.storeFile, 'utf8'));
    (j.inquiries || []).forEach((q) => DB.inquiries.set(q.id, q));
    (j.msgIndex || []).forEach((k) => DB.msgIndex.add(k));
    Object.entries(j.creds || {}).forEach(([k, v]) => DB.creds.set(k, v));
    console.log(`[store] 복구 완료 — 문의 ${DB.inquiries.size}건`);
  } catch (e) { console.warn('[store] 복구 실패:', e.message); }
}
function saveStore() {
  if (!CFG.storeFile) return;
  try {
    fs.writeFileSync(CFG.storeFile, JSON.stringify({
      inquiries: [...DB.inquiries.values()],
      msgIndex: [...DB.msgIndex],
      creds: Object.fromEntries(DB.creds),
    }));
  } catch (e) { console.warn('[store] 저장 실패:', e.message); }
}
loadStore();
if (CFG.storeFile) {
  setInterval(saveStore, 30000).unref();
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { saveStore(); process.exit(0); });
}

const audit = (actor, action, target, meta) => {
  DB.audit.push({ at: Date.now(), actor: actor || 'system', action, target, meta });
  if (DB.audit.length > 1000) DB.audit.shift();
};

/* ── SSE 브로드캐스트 ─────────────────────────────────────────────────────── */
const sseClients = new Set();
function emit(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of sseClients) { try { res.write(payload); } catch { sseClients.delete(res); } }
}
setInterval(() => { for (const res of sseClients) { try { res.write(': ping\n\n'); } catch {} } }, 25000).unref();

/* ── 인바운드 공통 처리기 (모든 채널이 여기로 모입니다) ──────────────────── */
function ingestInbound(m) {
  const now = m.receivedAt || Date.now();

  // 1) 메시지 단위 중복 차단 — 웹훅 재전송·폴링 재수집 대비
  if (m.externalId && DB.msgIndex.has(m.externalId)) {
    return { inquiry: null, isNew: false, duplicated: true };
  }

  // 2) 24시간 내 열린 스레드 찾기
  let inquiry = [...DB.inquiries.values()]
    .filter((q) => q.channel === m.channel && q.customerKey === m.customerKey && q.lastMsgAt > now - THREAD_WINDOW_MS)
    .sort((a, b) => b.lastMsgAt - a.lastMsgAt)[0];

  let isNew = false;
  if (inquiry && inquiry.status !== 'answered') {
    inquiry.lastMsgAt = now;                                  // 이어붙이기 (SLA 타이머 유지)
  } else if (inquiry && inquiry.status === 'answered') {
    Object.assign(inquiry, {                                  // 재문의 → SLA 새로 시작
      status: 'new', createdAt: now, lastMsgAt: now, answeredAt: null,
      slaBreached: false, slaNotified: false, readAt: null,
    });
    isNew = true;
  } else {
    inquiry = {
      id: `${m.channel}_${uid()}`,
      channel: m.channel, channelAccount: m.channelAccount || null,
      customerKey: m.customerKey, customer: m.customerName || m.customerKey,
      phone: m.customerPhone || null,
      subject: m.subject || (m.text || '').slice(0, 60) || '(내용 없음)',
      status: 'new', createdAt: now, lastMsgAt: now,
      readAt: null, answeredAt: null, firstReplyMs: null,
      slaBreached: false, slaNotified: false, hidden: false,
      assignee: null, tags: m.tags || [], messages: [],
    };
    DB.inquiries.set(inquiry.id, inquiry);
    isNew = true;
  }

  // 3) 메시지 적재
  if (m.externalId) DB.msgIndex.add(m.externalId);
  inquiry.messages.push({
    from: 'customer', text: m.text || '', attachments: m.attachments || [],
    at: now, externalId: m.externalId || null,
  });
  if (m.customerName) inquiry.customer = m.customerName;

  emit(isNew ? 'inquiry.created' : 'message.received', inquiry);
  return { inquiry, isNew };
}

function recordOutbound(inquiryId, text, sentBy) {
  const inq = DB.inquiries.get(inquiryId);
  if (!inq) throw httpError('문의를 찾을 수 없습니다', 'not_found', 404);
  const now = Date.now();
  if (inq.firstReplyMs == null) inq.firstReplyMs = now - inq.createdAt;
  Object.assign(inq, {
    status: 'answered', answeredAt: now, lastMsgAt: now,
    readAt: inq.readAt || now, assignee: inq.assignee || sentBy || null,
  });
  inq.messages.push({ from: 'agent', text, by: sentBy || 'agent', at: now });
  audit(sentBy, 'reply.sent', inquiryId, { chars: (text || '').length });
  emit('inquiry.answered', inq);
  return inq;
}

const listInquiries = ({ status, channel } = {}) =>
  [...DB.inquiries.values()]
    .filter((q) => {
      if (status === 'open') return q.status !== 'answered' && !q.hidden;
      if (status === 'hidden') return q.hidden;
      if (status) return q.status === status;
      return true;
    })
    .filter((q) => !channel || q.channel === channel)
    .sort((a, b) => b.createdAt - a.createdAt);

function setHidden(ids, hidden, actor) {
  let n = 0;
  for (const id of ids) { const q = DB.inquiries.get(id); if (q) { q.hidden = !!hidden; n++; } }
  audit(actor, hidden ? 'inquiry.hidden' : 'inquiry.unhidden', ids.join(','));
  emit('inquiry.hidden', { ids, hidden: !!hidden });
  return n;
}

/* SLA 감시 — 10초마다 검사, 숨김 처리된 건은 제외 */
setInterval(() => {
  const cut = Date.now() - slaLimitMs();
  const breached = [...DB.inquiries.values()]
    .filter((q) => q.status !== 'answered' && !q.slaNotified && !q.hidden && q.createdAt <= cut);
  if (!breached.length) return;
  breached.forEach((q) => { q.slaBreached = true; q.slaNotified = true; });
  console.warn(`[sla] 위반 ${breached.length}건`);
  emit('sla.breached', breached);
}, 10000).unref();

/* ══════════════════════════════════════════════════════════════════════════
   2. 자격증명 — 대시보드에서 저장하면 즉시 반영 (서버 재시작 불필요)
   ══════════════════════════════════════════════════════════════════════════ */
const NONE = '__NONE__';
const getCred = (k) => { const v = DB.creds.get(k); return v === NONE ? '' : (v || process.env[k] || ''); };
const setCred = (k, v) => DB.creds.set(k, v);

/**
 * 채널 정의 — 새 메신저를 붙이려면 여기에 한 줄만 추가하면
 * 대시보드의 카드 · 키 입력란 · 웹훅 URL 안내가 모두 자동 생성됩니다.
 *   provider : 대시보드 [API 정보 관리] 의 제공자 값과 매칭되는 키
 *   type/icon/note : 상단 "실시간 정보 수집" 카드에 그대로 표시됩니다
 */
const CHANNEL_SPEC = [
  { id: 'messenger', name: '페이스북 메신저', provider: 'FACEBOOK',
    type: '메신저', icon: 'MessagesSquare', note: 'DM 고객 문의 수신', webhook: '/webhook',
    keys: ['MESSENGER_PAGE_ID', 'MESSENGER_PAGE_TOKEN', 'MESSENGER_VERIFY_TOKEN', 'MESSENGER_APP_SECRET', 'MESSENGER_PAGE_NAME'],
    required: ['MESSENGER_PAGE_ID', 'MESSENGER_PAGE_TOKEN'] },
  { id: 'whatsapp', name: 'WhatsApp Business', provider: 'WHATSAPP',
    type: '메신저', icon: 'Phone', note: '동남아 · 호주 고객 응대', webhook: '/webhook',
    keys: ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET'],
    required: ['WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_ACCESS_TOKEN'] },
  { id: 'naver_talk', name: '네이버 톡톡', provider: 'TALKTALK',
    type: '메신저', icon: 'MessageCircle', note: '톡톡 상담 · 예약 문의', webhook: '/webhook/naver-talk',
    keys: ['NAVER_TALK_AUTH_KEY'], required: ['NAVER_TALK_AUTH_KEY'] },
  { id: 'line', name: 'LINE 공식계정', provider: 'LINE',
    type: '메신저', icon: 'MessagesSquare', note: '일본 고객 문의 수신', webhook: '/webhook/line',
    keys: ['LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET'],
    required: ['LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET'] },
  { id: 'kakao_consult', name: '카카오톡 상담톡', provider: 'KAKAO',
    type: '메신저', icon: 'MessageCircle', note: '알림톡 · 상담톡 수신', webhook: '/webhook/kakao-consult',
    keys: ['KAKAO_PARTNER_SEND_URL', 'KAKAO_PARTNER_API_KEY', 'KAKAO_PARTNER_WEBHOOK_SECRET'],
    required: ['KAKAO_PARTNER_SEND_URL', 'KAKAO_PARTNER_API_KEY'] },
  { id: 'smartstore', name: '네이버 스마트스토어', provider: 'NAVER',
    type: '커머스', icon: 'ShoppingBag', note: '주문 · 문의 · 리뷰 수집', webhook: null,
    keys: ['NAVER_COMMERCE_CLIENT_ID', 'NAVER_COMMERCE_CLIENT_SECRET'],
    required: ['NAVER_COMMERCE_CLIENT_ID', 'NAVER_COMMERCE_CLIENT_SECRET'] },
];

/** 채널별 누적 수집 건수 · 마지막 수신 시각 */
function channelStats() {
  const out = {};
  for (const q of DB.inquiries.values()) {
    const s = (out[q.channel] ||= { records: 0, lastAt: 0, open: 0 });
    s.records++;
    if (q.status !== 'answered') s.open++;
    if (q.lastMsgAt > s.lastAt) s.lastAt = q.lastMsgAt;
  }
  return out;
}

const IS_SECRET = /TOKEN|SECRET|KEY(?!.*ID)/i;
const mask = (v) => (!v ? '' : v.length <= 8 ? '••••' : v.slice(0, 4) + '••••••••' + v.slice(-4));

const channelStatus = () => CHANNEL_SPEC.map((c) => ({
  id: c.id, name: c.name,
  webhookUrl: c.webhook ? (CFG.publicBase || `http://localhost:${CFG.port}`) + c.webhook : null,
  connected: c.required.every((k) => !!getCred(k)),
  fields: c.keys.map((k) => ({
    key: k, secret: IS_SECRET.test(k), required: c.required.includes(k),
    filled: !!getCred(k), preview: IS_SECRET.test(k) ? mask(getCred(k)) : getCred(k),
  })),
}));

function saveCreds(channelId, values, actor) {
  const spec = CHANNEL_SPEC.find((c) => c.id === channelId);
  if (!spec) throw httpError('알 수 없는 채널: ' + channelId, 'bad_request', 400, '채널 ID를 확인하세요.');
  const saved = [];
  for (const k of spec.keys) {
    const v = values?.[k];
    if (v === undefined || v === '') continue;
    setCred(k, v === '__CLEAR__' ? NONE : String(v).trim());
    saved.push(k);
  }
  audit(actor, 'creds.saved', channelId, { keys: saved });   // 값은 절대 기록하지 않습니다
  return saved;
}

function clearCreds(channelId, keys, actor) {
  const spec = CHANNEL_SPEC.find((c) => c.id === channelId);
  if (!spec) throw httpError('알 수 없는 채널: ' + channelId, 'bad_request', 400);
  const target = Array.isArray(keys) && keys.length ? spec.keys.filter((k) => keys.includes(k)) : spec.keys;
  target.forEach((k) => setCred(k, NONE));
  audit(actor, 'creds.cleared', channelId, { keys: target });
  return target;
}

/* ══════════════════════════════════════════════════════════════════════════
   3. 오류 규격 — 프론트가 kind / hint 를 그대로 토스트에 씁니다
   ══════════════════════════════════════════════════════════════════════════ */
class AppError extends Error {
  constructor(message, kind = 'unknown', status = 500, hint = '', retryable = false) {
    super(message);
    Object.assign(this, { kind, status, hint, retryable });
  }
  toJSON() { return { error: this.message, kind: this.kind, hint: this.hint, retryable: this.retryable }; }
}
const httpError = (m, kind, status, hint, retryable) => new AppError(m, kind, status, hint, retryable);

/* ══════════════════════════════════════════════════════════════════════════
   4. Meta Graph API 클라이언트 — 타임아웃 · 재시도 · 오류 분류
   ══════════════════════════════════════════════════════════════════════════ */
const GRAPH_VERSION = () => getCred('GRAPH_VERSION') || 'v23.0';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const backoff = (n) => Math.min(500 * 2 ** n, 4000) + Math.floor(Math.random() * 250);

function classifyGraph(status, data) {
  const e = data?.error || {};
  const code = Number(e.code || 0), sub = Number(e.error_subcode || 0), msg = e.message || `HTTP ${status}`;

  if (code === 190 || code === 102 || status === 401) {
    const why = sub === 463 ? '토큰이 만료되었습니다.'
      : sub === 460 ? '비밀번호 변경으로 토큰이 무효화되었습니다.'
      : sub === 458 ? '앱이 페이지에서 제거되었습니다.'
      : '토큰이 유효하지 않습니다.';
    return httpError(`페이스북 토큰 오류: ${why}`, 'token_invalid', 409,
      '커넥터 · API 센터 → 페이스북 메신저에서 페이지 액세스 토큰을 재발급해 저장하세요.');
  }
  if (code === 10 && sub === 2018278) {
    return httpError('24시간 응답 창이 만료되어 일반 메시지를 보낼 수 없습니다.', 'window_closed', 409,
      '메시지 태그(HUMAN_AGENT) 승인이 필요하거나 고객의 새 메시지를 기다려야 합니다.');
  }
  if ([4, 17, 32, 613, 80004].includes(code) || status === 429) {
    return httpError(`페이스북 호출량 제한: ${msg}`, 'rate_limit', 429,
      '잠시 후 자동 재시도됩니다. 반복되면 동기화 주기를 늘리세요.', true);
  }
  if (code === 10 || (code >= 200 && code <= 299) || status === 403) {
    return httpError(`페이스북 권한 부족: ${msg}`, 'permission', 409,
      'Meta 앱에서 pages_messaging · pages_read_engagement 권한과 페이지 연결 상태를 확인하세요.');
  }
  if ([1, 2, 341].includes(code) || status >= 500) {
    return httpError(`페이스북 일시 오류: ${msg}`, 'temporary', 502, '메타 서버 일시 장애입니다. 자동 재시도됩니다.', true);
  }
  return httpError(msg, status >= 400 && status < 500 ? 'bad_request' : 'unknown', status || 502);
}

async function graph(path, opt = {}) {
  const { token, method = 'GET', query = {}, body, timeoutMs = 10000, retries = 2, label = 'graph' } = opt;
  if (!token) {
    throw httpError('액세스 토큰이 설정되지 않았습니다', 'token_missing', 409,
      '커넥터 · API 센터에서 페이지 액세스 토큰을 등록하세요.');
  }
  const url = new URL(`${CFG.graphBase}/${GRAPH_VERSION()}/${String(path).replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(query)) if (v != null && v !== '') url.searchParams.set(k, String(v));

  let last = null;
  for (let i = 0; i <= retries; i++) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
        signal: ac.signal,
      });
      const text = await res.text();
      let data; try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
      if (res.ok) return data;
      const err = classifyGraph(res.status, data);
      if (err.retryable && i < retries) { last = err; await sleep(backoff(i)); continue; }
      throw err;
    } catch (e) {
      if (e instanceof AppError) throw e;
      const timedOut = e.name === 'AbortError';
      const err = httpError(
        timedOut ? `${label} 응답 시간 초과 (${timeoutMs}ms)` : `${label} 네트워크 오류: ${e.message}`,
        timedOut ? 'timeout' : 'network', 502,
        '서버의 아웃바운드 네트워크와 터널(ngrok) 상태를 확인하세요.', true
      );
      if (i < retries) { last = err; await sleep(backoff(i)); continue; }
      throw err;
    } finally { clearTimeout(timer); }
  }
  throw last || httpError('알 수 없는 오류', 'unknown', 502);
}

/* ══════════════════════════════════════════════════════════════════════════
   5. 페이스북 메신저 채널
   ══════════════════════════════════════════════════════════════════════════ */
const FB = {
  get pageId()      { return getCred('MESSENGER_PAGE_ID'); },
  get pageToken()   { return getCred('MESSENGER_PAGE_TOKEN'); },
  get verifyToken() { return getCred('MESSENGER_VERIFY_TOKEN'); },
  get appSecret()   { return getCred('MESSENGER_APP_SECRET') || getCred('WHATSAPP_APP_SECRET'); },
  get pageName()    { return getCred('MESSENGER_PAGE_NAME') || 'Facebook 페이지'; },
};
const messengerEnabled = () => !!(FB.pageId && FB.pageToken);

const fbHealth = { lastOkAt: 0, lastSyncAt: 0, lastError: null, tokenState: 'unknown' };
const noteOk = () => { fbHealth.lastOkAt = Date.now(); fbHealth.lastError = null; fbHealth.tokenState = 'valid'; };
function noteErr(e) {
  fbHealth.lastError = { kind: e.kind, message: e.message, hint: e.hint, at: Date.now() };
  if (e.kind === 'token_invalid') fbHealth.tokenState = 'invalid';
  if (e.kind === 'token_missing') fbHealth.tokenState = 'missing';
  return e;
}
const messengerHealth = () => ({
  enabled: messengerEnabled(), pageId: FB.pageId || null, pageName: FB.pageName,
  tokenState: messengerEnabled() ? fbHealth.tokenState : 'missing',
  lastOkAt: fbHealth.lastOkAt, lastSyncAt: fbHealth.lastSyncAt, lastError: fbHealth.lastError,
});

/** 웹훅 등록 검증 (GET) — 확인 토큰 미설정 시 Meta가 보낸 값을 자동 채택 */
function verifyWebhook(req, res) {
  const got = req.query['hub.verify_token'];
  const mode = req.query['hub.mode'];
  if (mode === 'subscribe' && !FB.verifyToken && got) {
    setCred('MESSENGER_VERIFY_TOKEN', String(got));
    console.log('[webhook] 확인 토큰 자동 등록:', got);
    return res.type('text/plain').status(200).send(String(req.query['hub.challenge']));
  }
  if (mode === 'subscribe' && got === FB.verifyToken) {
    console.log('[webhook] 검증 성공');
    return res.type('text/plain').status(200).send(String(req.query['hub.challenge']));
  }
  console.warn('[webhook] 검증 실패 — 확인 토큰 불일치');
  res.sendStatus(403);
}

/** X-Hub-Signature-256 검증 — 앱 시크릿이 없으면 통과(개발용) */
function signatureValid(req) {
  if (!FB.appSecret) return true;
  const header = req.get('X-Hub-Signature-256') || '';
  const expected = 'sha256=' + crypto.createHmac('sha256', FB.appSecret).update(req.rawBody || '').digest('hex');
  const a = Buffer.from(header), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** 메시지 수신 (POST) */
function handleWebhook(req, res) {
  if (!signatureValid(req)) {
    console.warn('[webhook] 서명 불일치 — 거부');
    return res.status(401).json(httpError('서명 검증 실패', 'bad_signature', 401,
      '앱 시크릿이 Meta 콘솔의 값과 일치하는지 확인하세요.').toJSON());
  }
  res.status(200).send('EVENT_RECEIVED');    // Meta 는 20초 내 200 을 기대합니다

  setImmediate(() => {
    try {
      const body = req.body || {};
      if (body.object !== 'page') return;    // WhatsApp 등은 아래 확장 지점에서 분기하세요

      for (const entry of body.entry || []) {
        for (const ev of entry.messaging || []) {
          if (ev.message?.is_echo) continue;                    // 내가 보낸 메시지 에코 제외
          const psid = ev.sender?.id;
          if (!psid) continue;

          const text = ev.message?.text ?? ev.postback?.title ?? ev.message?.attachments?.[0]?.type ?? '';
          if (!text && !ev.message?.attachments) continue;

          const { inquiry, isNew, duplicated } = ingestInbound({
            channel: 'messenger',
            channelAccount: FB.pageName,
            customerKey: psid,
            customerName: `Messenger ${String(psid).slice(-6)}`,
            text: String(text),
            attachments: (ev.message?.attachments || []).map((a) => ({ type: a.type, url: a.payload?.url })),
            externalId: `messenger:${ev.message?.mid || `${psid}:${ev.timestamp}`}`,
            receivedAt: ev.timestamp || Date.now(),
          });
          if (duplicated) continue;

          console.log(`[webhook] ${isNew ? '신규' : '추가'} 문의 → ${inquiry.id}`);
          if (isNew) { markSeenAndType(psid); enrichProfile(psid, inquiry.id); }
        }
      }
    } catch (e) { console.error('[webhook] 처리 실패', e); }
  });
}

/** 답변 전송 */
async function sendMessenger(psid, text) {
  if (!messengerEnabled()) {
    throw noteErr(httpError('페이스북 메신저가 연결되지 않았습니다', 'token_missing', 409,
      '커넥터 · API 센터에서 페이지 ID와 액세스 토큰을 저장하세요.'));
  }
  try {
    const d = await graph(`${FB.pageId}/messages`, {
      method: 'POST', token: FB.pageToken, label: 'messenger.send', timeoutMs: 12000,
      body: { messaging_type: 'RESPONSE', recipient: { id: String(psid) }, message: { text: String(text).slice(0, 2000) } },
    });
    noteOk();
    return { ok: true, messageId: d.message_id };
  } catch (e) { throw noteErr(e); }
}

/** 대화 폴링 — 웹훅 누락분 보정 */
async function syncMessenger({ sinceMs } = {}) {
  if (!messengerEnabled()) {
    return { ok: false, skipped: true, reason: 'PAGE_ID / PAGE_TOKEN 미설정', imported: 0, scanned: 0 };
  }
  const since = sinceMs ?? Date.now() - 24 * 60 * 60 * 1000;
  try {
    const page = await graph(`${FB.pageId}/conversations`, {
      token: FB.pageToken, label: 'messenger.sync', timeoutMs: 15000,
      query: { platform: 'messenger', limit: 25, fields: 'id,updated_time,participants,messages.limit(15){id,message,from,created_time}' },
    });

    let imported = 0, scanned = 0, threads = 0;
    for (const conv of page.data || []) {
      const customer = (conv.participants?.data || []).find((p) => String(p.id) !== String(FB.pageId));
      if (!customer) continue;
      threads++;
      for (const m of [...(conv.messages?.data || [])].reverse()) {   // 시간순 복원
        scanned++;
        if (String(m.from?.id) === String(FB.pageId)) continue;       // 우리가 보낸 것 제외
        const ts = Date.parse(m.created_time || '') || 0;
        if (ts && ts < since) continue;
        const text = (m.message || '').trim();
        if (!text) continue;

        const { isNew } = ingestInbound({
          channel: 'messenger', channelAccount: FB.pageName,
          customerKey: String(customer.id),
          customerName: customer.name || `Messenger ${String(customer.id).slice(-6)}`,
          text, externalId: `messenger:${m.id}`, receivedAt: ts || Date.now(),
        });
        if (isNew) imported++;
      }
    }
    noteOk();
    fbHealth.lastSyncAt = Date.now();
    console.log(`[sync] 대화 ${threads}건 · 메시지 ${scanned}건 검사 · 신규 ${imported}건`);
    return { ok: true, imported, scanned, threads, at: fbHealth.lastSyncAt };
  } catch (e) {
    noteErr(e);
    return { ok: false, imported: 0, scanned: 0, error: e.toJSON() };
  }
}

/** 자격증명 유효성 검사 (저장 직후 자동 호출) */
async function testMessenger() {
  if (!messengerEnabled()) return { ok: false, kind: 'token_missing', message: 'PAGE_ID / PAGE_TOKEN 이 비어 있습니다' };
  try {
    const me = await graph(FB.pageId, { token: FB.pageToken, query: { fields: 'id,name' }, label: 'messenger.test', timeoutMs: 8000, retries: 1 });
    if (String(me.id) !== String(FB.pageId)) {
      return { ok: false, kind: 'bad_request', message: `토큰이 다른 페이지(${me.id})의 것입니다` };
    }
    if (me.name) setCred('MESSENGER_PAGE_NAME', me.name);
    noteOk();
    return { ok: true, pageId: me.id, pageName: me.name };
  } catch (e) { noteErr(e); return { ok: false, message: e.message, ...e.toJSON() }; }
}

function markSeenAndType(psid) {
  if (!messengerEnabled()) return;
  for (const action of ['mark_seen', 'typing_on']) {
    graph(`${FB.pageId}/messages`, {
      method: 'POST', token: FB.pageToken, retries: 0, timeoutMs: 5000, label: 'messenger.action',
      body: { recipient: { id: String(psid) }, sender_action: action },
    }).catch(() => {});
  }
}

async function enrichProfile(psid, inquiryId) {
  if (!messengerEnabled()) return;
  try {
    const p = await graph(String(psid), { token: FB.pageToken, query: { fields: 'first_name,last_name' }, retries: 0, timeoutMs: 6000, label: 'messenger.profile' });
    const name = [p.last_name, p.first_name].filter(Boolean).join(' ').trim();
    const q = DB.inquiries.get(inquiryId);
    if (name && q) { q.customer = name; emit('message.received', q); }
  } catch { /* 프로필 권한 없으면 PSID 표시 유지 */ }
}

/* 다른 채널 전송 — 키를 넣으면 자동 활성화됩니다 */
async function sendLine(userId, text) {
  const token = getCred('LINE_CHANNEL_ACCESS_TOKEN');
  if (!token) throw httpError('LINE 채널 액세스 토큰 미설정', 'token_missing', 409, '커넥터 · API 센터에서 LINE 키를 등록하세요.');
  const r = await fetch('https://api.line.me/v2/bot/message/push', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ to: userId, messages: [{ type: 'text', text }] }),
  });
  if (!r.ok) throw httpError(`LINE 전송 실패 (${r.status})`, 'bad_request', 502, 'LINE 채널 설정을 확인하세요.');
  return { ok: true };
}

async function sendWhatsApp(to, text) {
  const id = getCred('WHATSAPP_PHONE_NUMBER_ID'), token = getCred('WHATSAPP_ACCESS_TOKEN');
  if (!id || !token) throw httpError('WhatsApp 자격증명 미설정', 'token_missing', 409, '커넥터 · API 센터에서 WhatsApp 키를 등록하세요.');
  return graph(`${id}/messages`, {
    method: 'POST', token, label: 'whatsapp.send',
    body: { messaging_product: 'whatsapp', to, type: 'text', text: { body: text } },
  });
}

/* ══════════════════════════════════════════════════════════════════════════
   6. Express 앱
   ══════════════════════════════════════════════════════════════════════════ */
const app = express();
app.disable('x-powered-by');

// 서명 검증을 위해 원본 바디를 보관합니다 (express.json 은 기본적으로 원본을 버립니다)
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => { req.rawBody = buf.toString('utf8'); } }));
app.use(express.urlencoded({ extended: true }));

/* ── CORS — 다른 포트(5173 등) + ngrok 터널 대응 ─────────────────────────── */
app.use((req, res, next) => {
  const origin = req.get('Origin');
  if (origin && (CFG.allowedOrigins.length === 0 || CFG.allowedOrigins.includes(origin))) {
    res.set('Access-Control-Allow-Origin', origin);
    res.set('Vary', 'Origin');
    res.set('Access-Control-Allow-Credentials', 'true');
  } else if (!origin) {
    res.set('Access-Control-Allow-Origin', '*');    // file:// 로 대시보드를 여는 경우
  }
  // 프리플라이트가 요청한 헤더를 그대로 되돌려 줍니다 (커스텀 헤더 누락으로 인한 CORS 실패 방지)
  res.set('Access-Control-Allow-Headers',
    req.get('Access-Control-Request-Headers') || 'Content-Type, Authorization, ngrok-skip-browser-warning');
  res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  res.set('Access-Control-Expose-Headers', 'Content-Type');
  res.set('Access-Control-Max-Age', '600');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

/* ── 대시보드 인증 (공유 토큰, 타이밍 공격 방지 비교) ────────────────────── */
function auth(req, res, next) {
  const bearer = (req.get('Authorization') || '').replace(/^Bearer\s+/i, '');
  const token = bearer || req.query.token;
  if (!CFG.dashboardToken) return next();
  const a = Buffer.from(String(token || '')), b = Buffer.from(CFG.dashboardToken);
  if (a.length === b.length && crypto.timingSafeEqual(a, b)) return next();
  console.warn('[auth] 인증 실패', req.ip, req.path);
  return res.status(401).json(httpError('인증 실패', 'unauthorized', 401,
    '대시보드의 SB_SERVER.token 값과 서버의 DASHBOARD_TOKEN 이 같은지 확인하세요.').toJSON());
}

/* async 라우트에서 던진 오류를 아래 공통 핸들러로 넘겨 줍니다 */
const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/* ══════════ 웹훅 수신 (외부 → 서버) ══════════════════════════════════════ */
app.get('/webhook', verifyWebhook);
app.post('/webhook', handleWebhook);
app.get('/webhook/messenger', verifyWebhook);      // 하위 경로로 등록한 경우도 지원
app.post('/webhook/messenger', handleWebhook);

/* ══════════ 1. POST /api/connectors/sync ═════════════════════════════════ */
app.post('/api/connectors/sync', auth, wrap(async (req, res) => {
  const only = req.body?.connector || null;
  const at = Date.now();
  const results = {};

  if (!only || only === 'messenger') {
    results.messenger = await syncMessenger({ sinceMs: req.body?.sinceMs });
  }
  // 스마트스토어 등 폴링 채널을 추가하려면 여기에 한 줄씩 붙이면 됩니다.

  const imported = Object.values(results).reduce((s, r) => s + (r?.imported || 0), 0);
  const failed = Object.entries(results).filter(([, r]) => r?.ok === false && !r.skipped).map(([k]) => k);
  const skipped = Object.entries(results).filter(([, r]) => r?.skipped).map(([k]) => k);

  emit('connector.synced', { at, results, imported, failed, skipped });
  audit(req.body?.actor, 'connectors.sync', only || 'all', { imported, failed, skipped });
  res.json({ ok: failed.length === 0, at, imported, failed, skipped, results });
}));

/* ══════════ 2. GET /api/connectors ═══════════════════════════════════════ */
app.get('/api/connectors', auth, (req, res) => {
  const stats = channelStats();
  const lastSyncAt = fbHealth.lastSyncAt || fbHealth.lastOkAt || 0;

  res.json({
    connectors: CHANNEL_SPEC.map((c) => {
      const s = stats[c.id] || { records: 0, lastAt: 0, open: 0 };
      const enabled = c.required.every((k) => !!getCred(k));
      const err = c.id === 'messenger' ? fbHealth.lastError : null;

      // connected(연결됨) / idle(대기) / warning(점검 필요)
      const status = err ? 'warning' : enabled ? 'connected' : 'idle';

      return {
        id: c.id,
        provider: c.provider,          // 대시보드 [API 정보 관리] 제공자 값과 매칭
        name: c.name,
        type: c.type,
        icon: c.icon,
        note: c.note,
        realtime: !!c.webhook && enabled,
        enabled,
        status,
        records: s.records,            // 누적 수집 건수
        open: s.open,                  // 미답변 건수
        lastSync: s.lastAt || (c.id === 'messenger' ? lastSyncAt : 0) || null,
        webhookUrl: c.webhook ? (CFG.publicBase || `http://localhost:${CFG.port}`) + c.webhook : null,
        ...(c.id === 'messenger' ? { health: messengerHealth() } : {}),
      };
    }),
    slaLimitMs: slaLimitMs(),
    sseClients: sseClients.size,
    serverTime: Date.now(),
  });
});

/* ══════════ 3. PUT /api/channels/:id (저장 + 즉시 연결 테스트) ═══════════ */
app.put('/api/channels/:id', auth, wrap(async (req, res) => {
  const saved = saveCreds(req.params.id, req.body?.values || {}, req.body?.actor);
  const test = req.params.id === 'messenger' ? await testMessenger() : null;
  res.json({ ok: true, saved, test, channels: channelStatus() });
}));

/* 채널 상태 조회 (비밀값은 마스킹) */
app.get('/api/channels', auth, (req, res) => {
  res.json({ publicBase: CFG.publicBase, channels: channelStatus() });
});

/* 연결 테스트 단독 호출 */
app.post('/api/channels/:id/test', auth, wrap(async (req, res) => {
  if (req.params.id !== 'messenger') {
    throw httpError('현재 연결 테스트는 페이스북 메신저만 지원합니다', 'unsupported', 400);
  }
  const r = await testMessenger();
  res.status(r.ok ? 200 : 400).json(r);
}));

/* ══════════ 4. DELETE /api/channels/:id ══════════════════════════════════ */
app.delete('/api/channels/:id', auth, (req, res) => {
  const cleared = clearCreds(req.params.id, req.body?.keys, req.body?.actor);
  res.json({ ok: true, cleared, channels: channelStatus() });
});

/* ══════════ 5. POST /api/inquiries/:id/reply ═════════════════════════════ */
app.post('/api/inquiries/:id/reply', auth, wrap(async (req, res) => {
  const text = (req.body?.text || '').trim();
  const actor = req.body?.actor || 'agent';
  if (!text) throw httpError('내용이 비어 있습니다', 'bad_request', 400, '답변 내용을 입력하세요.');

  const inq = DB.inquiries.get(req.params.id);
  if (!inq) throw httpError('문의를 찾을 수 없습니다', 'not_found', 404, '목록을 새로고침해 주세요.');

  switch (inq.channel) {
    case 'messenger': await sendMessenger(inq.customerKey, text); break;
    case 'whatsapp':  await sendWhatsApp(inq.customerKey, text); break;
    case 'line':      await sendLine(inq.customerKey, text); break;
    case 'manual':    break;                       // 개인 카톡 등 수동 채널: 기록만
    default:
      throw httpError(`지원하지 않는 채널: ${inq.channel}`, 'unsupported', 400,
        '해당 채널의 전송 API를 서버에 연결해야 합니다.');
  }
  res.json({ ok: true, inquiry: recordOutbound(inq.id, text, actor) });
}));

/* ══════════ 보조 API — 대시보드가 함께 사용하는 것들 ═════════════════════ */
app.get('/api/stream', auth, (req, res) => {
  res.set({
    'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();
  res.write(`event: hello\ndata: ${JSON.stringify({ slaLimitMs: slaLimitMs() })}\n\n`);
  sseClients.add(res);
  req.on('close', () => sseClients.delete(res));
  console.log(`[sse] 연결 (총 ${sseClients.size})`);
});

app.get('/api/inquiries', auth, (req, res) =>
  res.json({ inquiries: listInquiries({ status: req.query.status, channel: req.query.channel }) }));

app.get('/api/inquiries/:id', auth, (req, res) => {
  const q = DB.inquiries.get(req.params.id);
  if (!q) return res.status(404).json(httpError('없음', 'not_found', 404).toJSON());
  res.json(q);
});

app.patch('/api/inquiries/:id/read', auth, (req, res) => {
  const q = DB.inquiries.get(req.params.id);
  if (!q) return res.status(404).json(httpError('없음', 'not_found', 404).toJSON());
  q.readAt = q.readAt || Date.now();
  if (q.status === 'new') q.status = 'open';
  res.json(q);
});

app.post('/api/inquiries/hide', auth, (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
  if (!ids.length) return res.status(400).json(httpError('ids 가 비어 있습니다', 'bad_request', 400).toJSON());
  res.json({ ok: true, n: setHidden(ids, req.body?.hidden !== false, req.body?.actor) });
});

/** 수동 문의 등록 — 개인 카카오톡·전화·이메일 문의도 같은 SLA 감시를 받게 합니다 */
app.post('/api/manual-inquiry', auth, (req, res) => {
  const { customerName, text, phone, channelAccount, tags } = req.body || {};
  if (!customerName || !text) {
    return res.status(400).json(httpError('customerName, text 는 필수입니다', 'bad_request', 400).toJSON());
  }
  const { inquiry } = ingestInbound({
    channel: 'manual', channelAccount: channelAccount || '개인 카카오톡',
    customerKey: `manual:${customerName}:${Date.now()}`, customerName,
    customerPhone: phone, text, tags: tags || ['수동등록'],
    externalId: `manual:${Date.now()}:${Math.random()}`, receivedAt: Date.now(),
  });
  res.json({ ok: true, inquiry });
});

app.get('/api/stats', auth, (req, res) => {
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const rows = [...DB.inquiries.values()].filter((q) => q.createdAt > since);
  const replied = rows.filter((q) => q.firstReplyMs != null);
  res.json({
    total: rows.length,
    open: rows.filter((q) => q.status !== 'answered').length,
    breached: rows.filter((q) => q.slaBreached).length,
    avgFirstReplyMs: replied.length ? Math.round(replied.reduce((s, q) => s + q.firstReplyMs, 0) / replied.length) : null,
    byChannel: Object.entries(rows.reduce((a, q) => ((a[q.channel] = (a[q.channel] || 0) + 1), a), {}))
      .map(([channel, n]) => ({ channel, n })),
  });
});

app.get('/health', (req, res) =>
  res.json({ ok: true, at: Date.now(), sse: sseClients.size, slaLimitMs: slaLimitMs(), inquiries: DB.inquiries.size }));

/* ══════════ 공통 오류 핸들러 — 프론트 규격 { error, kind, hint } 로 통일 ══ */
// Console UI: static allowlist only, so server code, config and data files are never exposed.
const UI_ROOT = path.dirname(fileURLToPath(import.meta.url));
const UI_FILES = /^\/(skills-runtime\.js|skills-ui\.jsx|skills\.json|skill-(labels|i18n)-[a-z-]+\.json)$/;
app.use('/dash-backgrounds', express.static(path.join(UI_ROOT, 'dash-backgrounds')));
app.use('/Skills', express.static(path.join(UI_ROOT, 'Skills'), { index: false, extensions: ['js'] }));
app.use('/brand', express.static(path.join(UI_ROOT, 'brand')));
app.get('/env.js', (_req, res) => {
  res.type('application/javascript').send('window.__ENV=' + JSON.stringify({
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_ANON_KEY: process.env.SUPABASE_ANON_KEY || '',
  }) + ';');
});
app.get(UI_FILES, (req, res) => res.sendFile(path.join(UI_ROOT, req.path)));
app.get(/^\/(?!api\/|webhook|health)/, (req, res) => res.sendFile(path.join(UI_ROOT, 'index.html')));

app.use((req, res) => res.status(404).json(httpError(`경로를 찾을 수 없습니다: ${req.path}`, 'not_found', 404).toJSON()));

app.use((err, req, res, _next) => {
  if (err instanceof AppError) {
    if (err.status >= 500) console.error('[error]', err.message);
    return res.status(err.status).json(err.toJSON());
  }
  console.error('[error] 처리되지 않은 오류', err);
  res.status(500).json(httpError(err.message || '서버 내부 오류', 'unknown', 500,
    '서버 로그를 확인하세요.').toJSON());
});

/* ══════════════════════════════════════════════════════════════════════════
   7. 기동
   ══════════════════════════════════════════════════════════════════════════ */
app.listen(CFG.port, () => {
  const base = CFG.publicBase || `http://localhost:${CFG.port}`;
  console.log(`
  Messenger Console server (single file, in-memory store by default)
   Server        http://localhost:${CFG.port}
   Public URL    ${base}
   Webhook URL   ${base}/webhook   <- register this in the channel provider console
   SLA target    ${CFG.slaMinutes} min
   Store         ${CFG.storeFile ? `file (${CFG.storeFile})` : 'memory (cleared on restart)'}

   Channel status:`);
  if (CFG.dashboardToken === 'change-me-token') {
    console.warn('\n   WARNING: DASHBOARD_TOKEN is the default value. Set DASHBOARD_TOKEN before exposing this server.\n');
  }
  for (const c of channelStatus()) console.log(`    · ${c.name.padEnd(16)} ${c.connected ? '연결됨' : '미연결 (대시보드에서 키 입력)'}`);
  console.log('');

  // 웹훅 누락 보정 — 터널 재시작·서버 재배포 구간에서 문의가 사라지는 것을 방지
  setInterval(() => {
    if (!messengerEnabled()) return;
    syncMessenger({ sinceMs: Date.now() - CFG.syncSec * 3000 })
      .then((r) => { if (r.imported) console.log(`[sync] 누락 보정 ${r.imported}건`); })
      .catch(() => {});
  }, CFG.syncSec * 1000).unref();
});
