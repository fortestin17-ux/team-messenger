/**
 * 단일 파일 서버 E2E 검증
 * 실행: node test/mock-graph.mjs &  →  node test/e2e.mjs
 */
import crypto from 'node:crypto';

const PORT = 3099, TOKEN = 'e2e-token-1234567890';
const B = `http://localhost:${PORT}`;
const H = { 'Content-Type': 'application/json', Authorization: `Bearer ${TOKEN}` };
const APP_SECRET = 'test_app_secret';

let pass = 0, fail = 0;
const ok = (c, label, extra = '') => { c ? (pass++, console.log('  ✓', label)) : (fail++, console.log('  ✗', label, extra)); };
const j = async (p, o = {}) => {
  const r = await fetch(B + p, { headers: H, ...o, body: o.body ? JSON.stringify(o.body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

// 서버 기동
process.env.PORT = String(PORT);
process.env.DASHBOARD_TOKEN = TOKEN;
process.env.GRAPH_BASE = 'http://localhost:4599';
process.env.MESSENGER_APP_SECRET = APP_SECRET;
process.env.PUBLIC_BASE = 'https://example.ngrok-free.dev';
await import('../server.mjs');
await new Promise((r) => setTimeout(r, 700));

console.log('\n[A] 인증 · CORS');
{
  const r = await fetch(`${B}/api/connectors`);
  ok(r.status === 401, '토큰 없으면 401');
  const d = await r.json();
  ok(d.kind === 'unauthorized' && !!d.hint, '오류 규격 {error,kind,hint} 준수', JSON.stringify(d));

  const pre = await fetch(`${B}/api/channels/messenger`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'http://localhost:5173',
      'Access-Control-Request-Method': 'PUT',
      'Access-Control-Request-Headers': 'authorization,content-type,ngrok-skip-browser-warning',
    },
  });
  ok(pre.status === 204, '프리플라이트 204');
  ok(pre.headers.get('access-control-allow-origin') === 'http://localhost:5173', '5173 오리진 허용');
  const allowH = (pre.headers.get('access-control-allow-headers') || '').toLowerCase();
  ok(allowH.includes('ngrok-skip-browser-warning'), 'ngrok-skip-browser-warning 헤더 허용', allowH);
  ok(allowH.includes('authorization'), 'Authorization 헤더 허용');
  ok((pre.headers.get('access-control-allow-methods') || '').includes('DELETE'), 'DELETE 메서드 허용');
}

console.log('\n[B] 2. GET /api/connectors');
{
  const { data } = await j('/api/connectors');
  ok(Array.isArray(data.connectors) && data.connectors.length >= 6, '채널 목록 반환');
  const m = data.connectors.find((c) => c.id === 'messenger');
  ok(m.enabled === false && m.health.tokenState === 'missing', '미연결 상태 정확', JSON.stringify(m.health));
}

console.log('\n[C] 3. PUT /api/channels/:id — 저장 + 즉시 연결 테스트');
{
  const bad = await j('/api/channels/messenger', {
    method: 'PUT', body: { values: { MESSENGER_PAGE_ID: '111111111', MESSENGER_PAGE_TOKEN: 'EXPIRED' } },
  });
  ok(bad.data.ok === true, '저장 자체는 성공');
  ok(bad.data.test.ok === false && bad.data.test.kind === 'token_invalid', '만료 토큰 자동 감지', JSON.stringify(bad.data.test));
  ok(/재발급/.test(bad.data.test.hint || ''), 'hint 에 조치 안내 포함');

  const good = await j('/api/channels/messenger', {
    method: 'PUT', body: { values: { MESSENGER_PAGE_TOKEN: 'GOOD_TOKEN' }, actor: 'eric' },
  });
  ok(good.data.test.ok === true, '정상 토큰 검증 통과');
  const ch = good.data.channels.find((c) => c.id === 'messenger');
  ok(ch.connected === true, '연결 상태 true');
  const tok = ch.fields.find((f) => f.key === 'MESSENGER_PAGE_TOKEN');
  ok(tok.preview.includes('••••') && !tok.preview.includes('GOOD_TOKEN'), '비밀값 마스킹', tok.preview);
  ok(ch.webhookUrl === 'https://example.ngrok-free.dev/webhook', '웹훅 URL 안내 정확', ch.webhookUrl);
}

console.log('\n[D] 웹훅 수신 — 서명 검증');
{
  const body = JSON.stringify({
    object: 'page',
    entry: [{ id: '111111111', messaging: [{ sender: { id: 'PSID_E2E' }, recipient: { id: '111111111' }, timestamp: Date.now(), message: { mid: 'm_e2e_1', text: '김포공항 픽업 문의드립니다' } }] }],
  });
  const sig = 'sha256=' + crypto.createHmac('sha256', APP_SECRET).update(body).digest('hex');

  const bad = await fetch(`${B}/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': 'sha256=deadbeef' }, body });
  ok(bad.status === 401, '위조 서명 401 거부');

  const good = await fetch(`${B}/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body });
  ok(good.status === 200, '정상 서명 200 수락');

  await new Promise((r) => setTimeout(r, 500));
  const { data } = await j('/api/inquiries?status=open');
  ok(data.inquiries.some((q) => q.subject.includes('김포공항')), '메모리 저장소에 문의 적재');

  // 같은 mid 재전송 → 중복 차단
  await fetch(`${B}/webhook`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Hub-Signature-256': sig }, body });
  await new Promise((r) => setTimeout(r, 400));
  const after = await j('/api/inquiries?status=open');
  ok(after.data.inquiries.length === data.inquiries.length, '동일 mid 재전송 중복 차단');
}

console.log('\n[E] 웹훅 검증 핸드셰이크 (GET)');
{
  const r = await fetch(`${B}/webhook?hub.mode=subscribe&hub.verify_token=my_verify_9911&hub.challenge=CHALLENGE_OK`);
  ok(r.status === 200 && (await r.text()) === 'CHALLENGE_OK', 'hub.challenge 원문 반환 + 토큰 자동 등록');
  const bad = await fetch(`${B}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=X`);
  ok(bad.status === 403, '이후 잘못된 확인 토큰은 403');
}

console.log('\n[F] 1. POST /api/connectors/sync — 대화 폴링');
{
  const { data } = await j('/api/connectors/sync', { method: 'POST', body: {} });
  ok(data.ok === true, '동기화 성공', JSON.stringify(data.results?.messenger));
  ok(data.imported >= 1, `누락 메시지 보정 (imported=${data.imported})`);
  const again = await j('/api/connectors/sync', { method: 'POST', body: {} });
  ok(again.data.imported === 0, '재동기화 시 중복 0건');
}

console.log('\n[G] 5. POST /api/inquiries/:id/reply — 실제 전송');
{
  const { data } = await j('/api/inquiries?status=open');
  const inq = data.inquiries.find((q) => q.channel === 'messenger');
  const r = await j(`/api/inquiries/${inq.id}/reply`, { method: 'POST', body: { text: '네, 예약 도와드리겠습니다.', actor: 'eric' } });
  ok(r.data.ok === true, '전송 성공');
  ok(r.data.inquiry.status === 'answered', '상태 answered 전환');
  ok(r.data.inquiry.firstReplyMs != null, '최초 응답 시간 기록');
  ok(r.data.inquiry.messages.at(-1).from === 'agent', '답변 메시지 적재');

  const nf = await j('/api/inquiries/없는ID/reply', { method: 'POST', body: { text: 'x' } });
  ok(nf.status === 404 && nf.data.kind === 'not_found', '없는 문의 404 + kind', JSON.stringify(nf.data));

  const empty = await j(`/api/inquiries/${inq.id}/reply`, { method: 'POST', body: { text: '  ' } });
  ok(empty.status === 400 && empty.data.kind === 'bad_request', '빈 내용 400 + kind');
}

console.log('\n[H] 전송 실패 시 오류 규격 (토큰 만료)');
{
  await j('/api/channels/messenger', { method: 'PUT', body: { values: { MESSENGER_PAGE_TOKEN: 'EXPIRED' } } });
  await fetch(`${B}/api/manual-inquiry`, { method: 'POST', headers: H, body: JSON.stringify({ customerName: '테스트', text: '문의' }) });
  const { data } = await j('/api/inquiries?status=open');
  const fbq = data.inquiries.find((q) => q.channel === 'messenger') ||
    (await j('/api/inquiries')).data.inquiries.find((q) => q.channel === 'messenger');
  const r = await j(`/api/inquiries/${fbq.id}/reply`, { method: 'POST', body: { text: '답변' } });
  ok(r.status === 409, '토큰 문제는 409 로 구분', String(r.status));
  ok(r.data.kind === 'token_invalid', 'kind=token_invalid', JSON.stringify(r.data));
  ok(!!r.data.hint, 'hint 존재 → 토스트에 조치 안내 표시');
}

console.log('\n[I] 4. DELETE /api/channels/:id');
{
  const { data } = await j('/api/channels/messenger', { method: 'DELETE', body: { keys: ['MESSENGER_PAGE_TOKEN'], actor: 'eric' } });
  ok(data.ok === true, '삭제 성공');
  const ch = data.channels.find((c) => c.id === 'messenger');
  ok(ch.connected === false, '연결 상태 false 로 전환');
  ok(ch.fields.find((f) => f.key === 'MESSENGER_PAGE_TOKEN').filled === false, '토큰 비워짐');
  ok(ch.fields.find((f) => f.key === 'MESSENGER_PAGE_ID').filled === true, '지정한 키만 삭제됨');

  const bad = await j('/api/channels/없는채널', { method: 'DELETE', body: {} });
  ok(bad.status === 400 && bad.data.kind === 'bad_request', '알 수 없는 채널 400 + kind');
}

console.log('\n[J] 미연결 상태 동기화 → 실패가 아닌 "미연결"로 분류');
{
  const { data } = await j('/api/connectors/sync', { method: 'POST', body: {} });
  ok(data.ok === true, 'ok=true 유지 (실패 아님)');
  ok(data.skipped.includes('messenger'), 'skipped 로 분류', JSON.stringify(data.skipped));
}

console.log('\n[K] SSE 실시간 스트림');
{
  const ac = new AbortController();
  const res = await fetch(`${B}/api/stream?token=${TOKEN}`, { signal: ac.signal });
  ok(res.headers.get('content-type').includes('text/event-stream'), 'SSE 헤더 정상');
  const reader = res.body.getReader();
  const got = [];
  const read = (async () => { for (let i = 0; i < 3; i++) { const { value } = await reader.read(); if (value) got.push(new TextDecoder().decode(value)); } })();
  await new Promise((r) => setTimeout(r, 300));
  await fetch(`${B}/api/manual-inquiry`, { method: 'POST', headers: H, body: JSON.stringify({ customerName: 'SSE테스트', text: '실시간 확인' }) });
  await Promise.race([read, new Promise((r) => setTimeout(r, 2000))]);
  ac.abort();
  ok(got.join('').includes('inquiry.created'), 'inquiry.created 이벤트 수신', got.join('').slice(0, 60));
}

console.log('\n[L] 404 / 숨김 처리');
{
  const nf = await j('/api/없는경로');
  ok(nf.status === 404 && nf.data.kind === 'not_found', '알 수 없는 경로도 규격 준수');
  const { data } = await j('/api/inquiries?status=open');
  const ids = data.inquiries.slice(0, 2).map((q) => q.id);
  const h = await j('/api/inquiries/hide', { method: 'POST', body: { ids, hidden: true, actor: 'eric' } });
  ok(h.data.n === ids.length, `안보임 ${ids.length}건 처리`);
  const after = await j('/api/inquiries?status=open');
  ok(!after.data.inquiries.some((q) => ids.includes(q.id)), '숨김 건은 미답변 목록에서 제외');
}

console.log(`\n────────────  통과 ${pass} · 실패 ${fail}  ────────────\n`);
process.exit(fail ? 1 : 0);
