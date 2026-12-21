/**
 * Meta Graph API 목(mock) 서버 — 오류 처리 검증용
 * 실행: node test/mock-graph.js  (포트 4599)
 * 시나리오는 access token 값으로 분기합니다.
 */
import http from 'node:http';

const PAGE_ID = '111111111';
let rateLimitHits = 0;

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(obj));
};
const fbError = (message, code, sub) => ({
  error: { message, type: 'OAuthException', code, error_subcode: sub, fbtrace_id: 'Amock123' },
});

http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const path = u.pathname.replace(/^\/v\d+\.\d+\//, '');

  // ── 시나리오 분기 ──────────────────────────────────────────────────────
  if (token === 'EXPIRED') return json(res, 400, fbError('Error validating access token: Session has expired', 190, 463));
  if (token === 'NOPERM')  return json(res, 403, fbError('(#200) Requires pages_messaging permission', 200, 0));
  if (token === 'RATE') {
    rateLimitHits++;
    // 2회 429 후 성공 → 지수 백오프 재시도가 동작하는지 확인
    if (rateLimitHits <= 2) return json(res, 429, fbError('(#4) Application request limit reached', 4, 0));
    return json(res, 200, { id: PAGE_ID, name: 'Company 목페이지' });
  }
  if (token === 'SLOW') return;  // 응답 안 함 → 타임아웃 경로 확인

  // ── 정상 응답 ─────────────────────────────────────────────────────────
  if (path === PAGE_ID) return json(res, 200, { id: PAGE_ID, name: 'Company 목페이지' });

  if (path === `${PAGE_ID}/conversations`) {
    const now = new Date().toISOString();
    return json(res, 200, {
      data: [
        {
          id: 't_1',
          updated_time: now,
          participants: { data: [{ id: PAGE_ID, name: 'Company' }, { id: 'PSID_777', name: '김하늘' }] },
          messages: {
            data: [
              { id: 'm_b2', message: '내일 오전 9시 김포공항 픽업 가능한가요?', from: { id: 'PSID_777' }, created_time: now },
              { id: 'm_b1', message: '안녕하세요', from: { id: 'PSID_777' }, created_time: now },
              { id: 'm_a1', message: '무엇을 도와드릴까요?', from: { id: PAGE_ID }, created_time: now },
            ],
          },
        },
      ],
      paging: {},
    });
  }

  if (path === `${PAGE_ID}/messages`) {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const b = JSON.parse(raw || '{}');
      if (b.sender_action) return json(res, 200, { recipient_id: b.recipient.id });
      if (b.recipient?.id === 'WINDOW_CLOSED') {
        return json(res, 400, fbError('This message is sent outside of allowed window', 10, 2018278));
      }
      json(res, 200, { recipient_id: b.recipient.id, message_id: 'mid.mock.' + Date.now() });
    });
    return;
  }

  json(res, 404, fbError('Unsupported get request', 803, 0));
}).listen(4599, () => console.log('mock graph on :4599'));
