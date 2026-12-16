import { COMPANY_ICON_PNG } from './company-icons.mjs';
/* ===================== 나의 회사 (/dashboard/company, 옛 /dashboard/agents 는 301) =====================
   2026-12-15 지시 #2: 탭 이름 "담당"→"나의 회사", 주소 변경, 홈 화면 추가(manifest·아이콘 180/192/512).
   Claude Code 훅(두 컴퓨터)이 담당 시작·끝, 메인 작업 끝, 작업목록 변경을 /api/agentlog 로 보낸다.
   - 보내는 것: 담당 이름·일 제목(100자)·시작/끝 시각·걸린 시간·결과 한 줄·작업목록 제목/상태뿐. 코드·파일 내용·키는 받지 않는다.
   - 받는 쪽 키: 시크릿 AGENTLOG_KEY_HOME(집 컴)·AGENTLOG_KEY_OFFICE(사무실 컴). 어느 키로 왔는지로 컴퓨터를 정한다(본문의 컴퓨터 값은 믿지 않음).
   - 저장: D1 agent_log(기록 한 줄씩)·agent_tasks(작업목록 마지막 모습 1행). 기록은 최근 3,000줄만 남긴다.
   - 화면 데이터: POST /api/agents {pw} — 대시보드와 같은 비밀번호(DASH_PW).
   - 지시함(2026-12-15 [35]): 화면에서 POST /api/agents {pw, op:'send', text} → D1 agent_inbox(보냄).
     컴퓨터의 채널(sites-tools/agentlog/inbox-channel.mjs)이 /api/agentlog {ev:'inbox-claim'} 으로 한 건씩 가져가고(먼저 온 컴퓨터만),
     {ev:'inbox-update', id, status: doing|done|decide, result} 로 상태·결과 한 줄을 돌려준다. */

/* 대시보드 공통 탭 줄(2026-12-15 지시 #9): 나의 회사(/dashboard) · 통계(/dashboard/stats) · 검색 노출(/dashboard/search).
   세 화면의 CSS 클래스와 겹치지 않게 인라인 style 만 쓴다. 백슬래시·백틱 금지(템플릿 리터럴 안에 들어감). */
export function dashTabs(active) {
  const T = [['company', '/dashboard', '나의 회사'], ['stats', '/dashboard/stats', '통계'], ['search', '/dashboard/search', '검색 노출·색인']];
  return '<nav aria-label="대시보드 탭" style="display:flex;gap:6px;flex-wrap:wrap;margin:0 0 14px;padding:4px;background:#e2e8f0;border-radius:12px;width:fit-content;max-width:100%">' +
    T.map(function (t) {
      const on = t[0] === active;
      return '<a href="' + t[1] + '"' + (on ? ' aria-current="page"' : '') + ' style="display:inline-flex;align-items:center;min-height:36px;padding:6px 14px;border-radius:9px;font-size:14px;font-weight:800;text-decoration:none;' +
        (on ? 'background:#fff;color:#4338ca;box-shadow:0 1px 3px rgba(15,23,42,.12)' : 'color:#475569') + '">' + t[2] + '</a>';
    }).join('') + '</nav>';
}

export const AGENT_LIST = [
  ['main', '메인팀'], ['planner', '기획팀'], ['analyst', '분석팀'],
  ['design', '디자인팀'], ['marketing', '마케팅팀'], ['scout', '스킬팀']
];
const PC_LABEL = { home: '집 컴', office: '사무실 컴' };
export const INBOX_STATUS = { sent: '대기', taken: '받음', wait: '대기(앞 일 뒤)', answered: '답함', doing: '진행 중', done: '끝', decide: '결정 필요', cancel: '취소' };
const CHAT_MAX_TEXT = 500, CHAT_KEEP = 2000;
const FILE_MAX_B64 = 1900000; /* 결정 시안 사진 한 장(base64) 최대 — D1 한 칸 2MB 아래 */
/* 결정 필요 내용 정리: { what:[3줄], options:[{key,title,desc,rec,files:[id]}] } — 글자만 남기고 길이 제한 */
function cleanDecide(d) {
  if (!d || typeof d !== 'object') return null;
  const what = (Array.isArray(d.what) ? d.what : [d.what]).map(function (x) { return clean(x, 200); }).filter(Boolean).slice(0, 5);
  const seen = {};
  const options = (Array.isArray(d.options) ? d.options : []).slice(0, 6).map(function (o) {
    const key = clean(o && o.key, 8).toUpperCase().replace(/[^A-Z0-9가-힣]/g, '');
    if (!key || seen[key] || key === '보류') return null; seen[key] = 1;
    return { key: key, title: clean(o.title, 80), desc: clean(o.desc, 600), rec: !!o.rec,
      files: (Array.isArray(o.files) ? o.files : []).map(num).filter(Boolean).slice(0, 4) };
  }).filter(Boolean);
  if (!what.length || !options.length) return null;
  return { what: what, options: options };
}
/* 메인팀 보고(채팅) 한 줄 — agent_chat 표가 없으면 조용히 넘어간다(지시·기록 처리는 막지 않음) */
async function chatAdd(env, who, inboxId, text, pc, test) {
  try {
    await env.DB.prepare('INSERT INTO agent_chat (ts, pc, who, inbox_id, text, test) VALUES (?1, ?2, ?3, ?4, ?5, ?6)')
      .bind(Date.now(), pc || '', who, inboxId || null, cleanLines(text, CHAT_MAX_TEXT), test ? 1 : 0).run();
    if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM agent_chat WHERE id <= (SELECT id FROM agent_chat ORDER BY id DESC LIMIT 1 OFFSET ?1)').bind(CHAT_KEEP).run();
  } catch (e) {}
}
const INBOX_MAX_TEXT = 500, INBOX_MAX_OPEN = 20;
const KEEP_ROWS = 3000;
const BUSY_MS = 3 * 60 * 1000; // 도구 신호가 3분 안에 있었으면 '일하는 중'
const ONLINE_MS = 60 * 1000; // 채널 세션이 1분 안에 왔으면 '켜짐'
const WORKING_MAX_MS = 3 * 3600 * 1000; // 시작 기록만 있고 3시간 넘게 끝 기록이 없으면 '쉬는 중'으로 본다

function J(o, st) {
  return new Response(JSON.stringify(o), { status: st || 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' } });
}
function same(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || !b || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
/* 글자 정리: 줄바꿈·연속 공백을 하나로, 메일·긴 토큰 모양은 가린다, 길이 제한 */
/* 줄바꿈은 살리는 clean(메인팀 보고용): 줄마다 clean, 빈 줄은 하나까지 */
function cleanLines(s, max) {
  const out = [];
  String(s == null ? '' : s).replace(/\r/g, '').split('\n').forEach(function (l) {
    l = clean(l, max);
    if (l || (out.length && out[out.length - 1])) out.push(l);
  });
  while (out.length && !out[out.length - 1]) out.pop();
  return out.slice(0, 20).join('\n').slice(0, max);
}
export function clean(s, max) {
  s = String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '(메일)');
  s = s.replace(/[A-Za-z0-9_\-+/=]{32,}/g, '(가림)');
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}
function num(v) { v = Number(v); return Number.isFinite(v) && v > 0 ? Math.floor(v) : null; }
function cleanTasks(t) {
  const out = {};
  for (const k of ['wait', 'doing', 'decide', 'done']) {
    const arr = Array.isArray(t && t[k]) ? t[k] : [];
    out[k] = arr.slice(0, k === 'done' ? 10 : 40).map(function (x) { const o = { n: clean(x && x.n, 12), title: clean(x && x.title, 100) }; if (k === 'decide' && x && x.d) o.d = cleanLines(x.d, 700); return o; });
  }
  return out;
}

async function handleLog(request, env) {
  const key = request.headers.get('X-Agentlog-Key') || '';
  let pc = '';
  if (env.AGENTLOG_KEY_HOME && same(key, env.AGENTLOG_KEY_HOME)) pc = 'home';
  else if (env.AGENTLOG_KEY_OFFICE && same(key, env.AGENTLOG_KEY_OFFICE)) pc = 'office';
  if (!pc) return J({ ok: false }, 403);
  if (!env.DB) return J({ ok: false, error: 'no DB' }, 500);
  const raw = await request.text();
  if (raw.length > 30000 && !(raw.length < FILE_MAX_B64 + 2000 && raw.indexOf('"ev":"file"') >= 0)) return J({ ok: false, error: 'too big' }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return J({ ok: false, error: 'json' }, 400); }
  const now = Date.now();
  const test = b.test ? 1 : 0;
  if (b.ev === 'tasks') {
    const t = cleanTasks(b.tasks || {});
    await env.DB.prepare('INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc, test = excluded.test')
      .bind('list', JSON.stringify(t), now, pc, test).run();
    return J({ ok: true });
  }
  /* 지시함 — 가장 오래된 '보냄' 1건을 한 문장으로 가져간다(두 컴퓨터가 동시에 와도 한쪽만 성공) */
  /* 일하는 중 신호(지시 #30): 도구를 쓰는 동안 30초마다 on=1, 응답이 끝나면 on=0 */
  if (b.ev === 'busy') {
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind('busy-' + pc, b.on ? '1' : '0', now, pc).run();
    return J({ ok: true });
  }
  if (b.ev === 'inbox-claim') {
    /* 켜짐 표시(지시 #29): 채널 세션이 15초마다 가져가러 오므로 그 시각을 컴퓨터별로 남긴다 */
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc").bind('hb-' + pc, now, pc).run();
    const r = await env.DB.prepare("UPDATE agent_inbox SET status = 'taken', pc = ?1, taken_ts = ?2 WHERE id = (SELECT id FROM agent_inbox WHERE status = 'sent' ORDER BY id LIMIT 1) AND status = 'sent' RETURNING id, text, ts, test")
      .bind(pc, now).first();
    return J({ ok: true, item: r || null, pc: pc });
  }
  /* 결정 시안 사진 올리기(decide.mjs) — 그 지시를 가져간 컴퓨터만 */
  if (b.ev === 'file') {
    const iid = num(b.inbox_id), mime = String(b.mime || '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return J({ ok: false, error: 'mime' }, 400);
    const data = String(b.data || '');
    if (!data || data.length > FILE_MAX_B64 || /[^A-Za-z0-9+\/=]/.test(data)) return J({ ok: false, error: 'data' }, 400);
    if (iid) { const cur = await env.DB.prepare('SELECT pc FROM agent_inbox WHERE id = ?1').bind(iid).first(); if (!cur || cur.pc !== pc) return J({ ok: false, error: 'inbox' }, 409); }
    const r = await env.DB.prepare('INSERT INTO agent_file (ts, inbox_id, mime, data) VALUES (?1, ?2, ?3, ?4) RETURNING id').bind(now, iid, mime, data).first();
    return J({ ok: true, id: r && r.id });
  }
  /* 결정 답 가져가기 — 이 컴퓨터가 맡았던 지시의 답 중 아직 안 넘긴 것 1건 */
  if (b.ev === 'answers-claim') {
    const r = await env.DB.prepare("UPDATE agent_inbox SET answer_sent = 1 WHERE id = (SELECT id FROM agent_inbox WHERE pc = ?1 AND status = 'answered' AND answer_sent = 0 ORDER BY answer_ts LIMIT 1) AND answer_sent = 0 RETURNING id, text, decide_json, answer, answer_note, result, test")
      .bind(pc).first();
    return J({ ok: true, item: r || null, pc: pc });
  }
  /* 메인팀 보고 한 줄(채널 도구 inbox_say) */
  if (b.ev === 'say') {
    const text = cleanLines(b.text, CHAT_MAX_TEXT);
    if (!text) return J({ ok: false, error: 'text' }, 400);
    await chatAdd(env, 'main', num(b.inbox_id), text, pc, test);
    return J({ ok: true });
  }
  /* 지시함 — 가져간 컴퓨터만 상태를 바꿀 수 있다. 진행 중·끝·결정 필요는 담당 기록(메인)에도 한 줄 남긴다 */
  if (b.ev === 'inbox-update') {
    const id = num(b.id), st = INBOX_STATUS[b.status] ? b.status : '';
    if (!id || !st || st === 'sent' || st === 'cancel') return J({ ok: false, error: 'id/status' }, 400);
    const cur = await env.DB.prepare('SELECT id, text, pc, status, taken_ts, test FROM agent_inbox WHERE id = ?1').bind(id).first();
    if (!cur) return J({ ok: false, error: 'none' }, 404);
    if (cur.pc !== pc) return J({ ok: false, error: 'other pc' }, 409);
    if (cur.status === 'cancel') return J({ ok: false, error: 'cancelled' }, 409);
    const result = clean(b.result, 100), fin = st === 'done' || st === 'decide';
    await env.DB.prepare('UPDATE agent_inbox SET status = ?1, result = CASE WHEN ?2 = \'\' THEN result ELSE ?2 END, done_ts = CASE WHEN ?3 = 1 THEN ?4 ELSE done_ts END WHERE id = ?5')
      .bind(st, result, fin ? 1 : 0, now, id).run();
    /* 결정 필요 + 펼침 내용(decide.mjs): 새 결정이면 이전 답은 지운다 */
    if (st === 'decide' && b.decide) {
      const dj = cleanDecide(b.decide);
      if (dj) await env.DB.prepare('UPDATE agent_inbox SET decide_json = ?1, answer = NULL, answer_note = NULL, answer_ts = NULL, answer_sent = 0 WHERE id = ?2').bind(JSON.stringify(dj), id).run();
    }
    if (cur.status !== st) {
      const lb = '지시 #' + id + ' ';
      await chatAdd(env, 'main', id, st === 'doing' ? lb + '시작했어요.' : st === 'wait' ? lb + '앞 일이 끝나면 이어서 할게요.' + (result ? ' (' + result + ')' : '') : st === 'done' ? lb + '끝났어요. ' + result : st === 'decide' ? lb + '결정이 필요해요. ' + result : lb + st, pc, cur.test);
    }
    if (st === 'doing' || fin) {
      await env.DB.prepare('INSERT INTO agent_log (ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
        .bind(now, pc, 'main', fin ? 'end' : 'start', 'inbox-' + id, clean('지시 #' + id + ' ' + cur.text, 100), fin ? (st === 'decide' ? '결정 필요: ' : '') + result : '', cur.taken_ts || null, fin && cur.taken_ts ? now - cur.taken_ts : null, cur.test ? 1 : 0).run();
    }
    return J({ ok: true });
  }
  if (b.ev !== 'start' && b.ev !== 'end') return J({ ok: false, error: 'ev' }, 400);
  const agent = String(b.agent || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
  if (!agent) return J({ ok: false, error: 'agent' }, 400);
  const ts = num(b.ts) && Math.abs(num(b.ts) - now) < 86400000 ? num(b.ts) : now;
  await env.DB.prepare('INSERT INTO agent_log (ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)')
    .bind(ts, pc, agent, b.ev, clean(b.aid, 60), clean(b.title, 100), clean(b.result, 100), num(b.start_ts), num(b.dur_ms), test).run();
  /* 오래된 기록 정리 — 대략 50번에 1번만 */
  if (Math.random() < 0.02) {
    await env.DB.prepare('DELETE FROM agent_log WHERE id <= (SELECT id FROM agent_log ORDER BY id DESC LIMIT 1 OFFSET ?1)').bind(KEEP_ROWS).run();
  }
  return J({ ok: true });
}

async function chatRows(env, after) {
  try {
    const r = after
      ? await env.DB.prepare('SELECT id, ts, who, inbox_id, text, pc, test FROM agent_chat WHERE id > ?1 ORDER BY id LIMIT 100').bind(after).all()
      : await env.DB.prepare('SELECT * FROM (SELECT id, ts, who, inbox_id, text, pc, test FROM agent_chat ORDER BY id DESC LIMIT 200) ORDER BY id').all();
    return ((r && r.results) || []).map(function (x) { return { id: x.id, ts: x.ts, who: x.who, inbox_id: x.inbox_id, text: x.text || '', pc: x.pc ? (PC_LABEL[x.pc] || x.pc) : '', test: !!x.test }; });
  } catch (e) { return []; }
}

export async function agentsData(env) {
  const now = Date.now();
  const rs = await env.DB.prepare('SELECT id, ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test FROM agent_log ORDER BY ts DESC, id DESC LIMIT 400').all();
  const rows = (rs && rs.results) || [];
  const cards = AGENT_LIST.map(function (a) {
    const mine = rows.filter(function (r) { return r.agent === a[0]; });
    const last = mine[0] || null;
    let working = false, doing = null;
    /* 끝 기록이 없는 시작 = 지금 하는 일(동시에 여러 건일 수 있음, 최근 것이 먼저) */
    const ended = {}, works = [];
    for (const r of mine) {
      const id = r.aid || ('#' + r.id);
      if (r.ev === 'end') { ended[id] = 1; continue; }
      if (r.ev === 'start' && !ended[id] && now - r.ts < WORKING_MAX_MS) { ended[id] = 1; if (/^<channel/.test(r.title || '')) continue; /* 지시함 일은 inbox-번호 기록이 따로 있음 */ works.push({ title: r.title || '', since: r.ts, pc: PC_LABEL[r.pc] || r.pc }); }
    }
    if (works.length) { working = true; doing = { title: works[0].title, ts: works[works.length - 1].since }; }
    let lastTitle = '';
    for (const r of mine) { if (r.title) { lastTitle = r.title; break; } }
    return {
      agent: a[0], label: a[1], working: working, works: works.slice(0, 5),
      title: working ? (doing.title || lastTitle) : lastTitle,
      result: last && last.ev === 'end' ? (last.result || '') : '',
      since: working ? doing.ts : null,
      last_ts: last ? last.ts : null,
      pc: last ? (PC_LABEL[last.pc] || last.pc) : '',
      test: last ? !!last.test : false
    };
  });
  const log = rows.slice(0, 50).map(function (r) {
    const label = (AGENT_LIST.find(function (a) { return a[0] === r.agent; }) || [r.agent, r.agent])[1];
    return { ts: r.ts, agent: r.agent, label: label, ev: r.ev, title: r.title || '', result: r.result || '', dur_ms: r.dur_ms, pc: PC_LABEL[r.pc] || r.pc, test: !!r.test };
  });
  let tasks = { wait: [], doing: [], decide: [], done: [] }, tasksTs = null, tasksPc = '';
  const tr = await env.DB.prepare('SELECT v, ts, pc FROM agent_tasks WHERE k = ?1').bind('list').first();
  if (tr) { try { tasks = JSON.parse(tr.v); } catch (e) {} tasksTs = tr.ts; tasksPc = PC_LABEL[tr.pc] || tr.pc; }
  const ir = await env.DB.prepare('SELECT id, ts, text, status, pc, taken_ts, done_ts, result, test, decide_json, answer, answer_note, answer_ts FROM agent_inbox ORDER BY id DESC LIMIT 20').all();
  /* 대기 순서: 아직 안 가져간 지시(sent)를 오래된 것부터 1, 2, 3… (컴퓨터는 이 순서대로 한 건씩 가져간다) */
  const qr = await env.DB.prepare("SELECT id FROM agent_inbox WHERE status = 'sent' ORDER BY id").all();
  const qpos = {}; ((qr && qr.results) || []).forEach(function (r, i) { qpos[r.id] = i + 1; });
  const inbox = ((ir && ir.results) || []).map(function (r) {
    let dj = null; if (r.decide_json) { try { dj = JSON.parse(r.decide_json); } catch (e) {} }
    return { decide: dj, answer: r.answer || '', answer_note: r.answer_note || '', answer_ts: r.answer_ts || null, q: qpos[r.id] || 0, id: r.id, ts: r.ts, text: r.text || '', status: r.status, status_label: INBOX_STATUS[r.status] || r.status, pc: r.pc ? (PC_LABEL[r.pc] || r.pc) : '', taken_ts: r.taken_ts, done_ts: r.done_ts, result: r.result || '', test: !!r.test };
  });
  const chat = await chatRows(env, null);
  const hr = await env.DB.prepare("SELECT k, v, ts, pc FROM agent_tasks WHERE k LIKE 'hb-%' OR k LIKE 'busy-%'").all();
  const hrs = (hr && hr.results) || [];
  const busyPc = {}; hrs.forEach(function (r) { if (r.k.indexOf('busy-') === 0 && r.v === '1' && now - r.ts < BUSY_MS) busyPc[r.pc] = r.ts; });
  const online = hrs.filter(function (r) { return r.k.indexOf('hb-') === 0; }).map(function (r) { return { pc: PC_LABEL[r.pc] || r.pc, ts: r.ts, on: now - r.ts < ONLINE_MS || !!busyPc[r.pc] }; });
  const mainCard = cards.find(function (c) { return c.agent === 'main'; });
  if (mainCard) {
    mainCard.online = online.some(function (o) { return o.on; });
    /* 기록상 끝났어도 도구를 쓰고 있으면 일하는 중 */
    Object.keys(busyPc).forEach(function (p) {
      const lab = PC_LABEL[p] || p;
      if (!mainCard.works.some(function (x) { return x.pc === lab; })) mainCard.works.push({ title: mainCard.title || '작업 중', since: busyPc[p], pc: lab });
    });
    if (mainCard.works.length && !mainCard.working) { mainCard.working = true; mainCard.since = mainCard.works[0].since; }
  }
  return { ok: true, now: now, online: online, cards: cards, tasks: tasks, tasks_ts: tasksTs, tasks_pc: tasksPc, log: log, inbox: inbox, chat: chat };
}

/* 라우터: 처리했으면 Response, 아니면 null */
export async function agentsRoute(request, env, path) {
  if (path === '/api/agentlog' && request.method === 'POST') {
    try { return await handleLog(request, env); } catch (e) { return J({ ok: false, error: 'server' }, 500); }
  }
  if (path === '/api/agents' && request.method === 'POST') {
    try {
      const b = await request.json();
      const pw = (env && env.DASH_PW) || '';
      if (!pw || !same(b.pw, pw)) return J({ ok: false });
      if (!env.DB) return J({ ok: false, error: 'no DB' });
      /* 지시 보내기: 글자만 받는다(500자). 아직 안 끝난 지시가 20건 넘으면 거절 */
      if (b.op === 'send') {
        const text = String(b.text == null ? '' : b.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim();
        if (!text) return J({ ok: false, error: '지시가 비어 있습니다' });
        if (text.length > INBOX_MAX_TEXT) return J({ ok: false, error: INBOX_MAX_TEXT + '자까지 보낼 수 있습니다' });
        const open = await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status IN ('sent','taken','doing')").first();
        if (open && open.n >= INBOX_MAX_OPEN) return J({ ok: false, error: '끝나지 않은 지시가 너무 많습니다' });
        const r = await env.DB.prepare("INSERT INTO agent_inbox (ts, text, status, test) VALUES (?1, ?2, 'sent', 0) RETURNING id").bind(Date.now(), text).first();
        if (r) await chatAdd(env, 'me', r.id, text, '', 0);
        return J({ ok: true, id: r && r.id });
      }
      /* 지시 취소: 아직 컴퓨터가 가져가지 않은 '대기'만 취소할 수 있다(2026-12-15 지시 #4) */
      if (b.op === 'cancel') {
        const id = num(b.id);
        if (!id) return J({ ok: false, error: '지시 번호가 없습니다' });
        const r = await env.DB.prepare("UPDATE agent_inbox SET status = 'cancel', done_ts = ?1 WHERE id = ?2 AND status IN ('sent', 'wait') RETURNING id").bind(Date.now(), id).first();
        if (!r) return J({ ok: false, error: '이미 시작해서 취소할 수 없습니다' });
        await chatAdd(env, 'me', id, '지시 #' + id + ' 취소', '', 0);
        return J({ ok: true, id: r.id });
      }
      if (b.op === 'chat') return J({ ok: true, chat: await chatRows(env, num(b.after)) });
      /* 결정 시안 사진 한 장(base64) */
      if (b.op === 'file') {
        const f = await env.DB.prepare('SELECT mime, data FROM agent_file WHERE id = ?1').bind(num(b.id)).first();
        return J(f ? { ok: true, mime: f.mime, data: f.data } : { ok: false, error: '사진이 없습니다' });
      }
      /* 결정 답: 선택지 키 또는 '보류' + 한 줄 메모 → 채널이 가져가 Claude Code 로 넘긴다 */
      if (b.op === 'answer') {
        const id = num(b.id), note = clean(b.note, 200);
        const cur = id ? await env.DB.prepare('SELECT status, decide_json, answer FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
        if (!cur || cur.status !== 'decide') return J({ ok: false, error: '결정을 기다리는 지시가 아닙니다' });
        let keys = []; try { keys = (JSON.parse(cur.decide_json || '{}').options || []).map(function (o) { return o.key; }); } catch (e) {}
        const choice = String(b.choice || '');
        if (choice !== '보류' && keys.indexOf(choice) < 0) return J({ ok: false, error: '선택지가 맞지 않습니다' });
        const r = await env.DB.prepare("UPDATE agent_inbox SET status = 'answered', answer = ?1, answer_note = ?2, answer_ts = ?3, answer_sent = 0 WHERE id = ?4 AND status = 'decide' RETURNING id").bind(choice, note, Date.now(), id).first();
        if (!r) return J({ ok: false, error: '이미 답했습니다' });
        await chatAdd(env, 'me', id, '결정: ' + (choice === '보류' ? '보류' : choice + '안') + (note ? ' — ' + note : ''), '', 0);
        return J({ ok: true });
      }
      return J(await agentsData(env));
    } catch (e) { return J({ ok: false, error: 'server' }); }
  }
  /* 옛 주소는 새 주소로 넘긴다 */
  if (path.indexOf('/dashboard/agents') === 0) {
    return new Response(null, { status: 301, headers: { 'Location': '/dashboard/company', 'Cache-Control': 'no-store' } });
  }
  /* 홈 화면 추가: 앱 이름·아이콘 */
  if (path === '/dashboard/company/manifest.webmanifest') {
    return new Response(JSON.stringify({
      name: '나의 회사', short_name: '나의 회사', lang: 'ko', id: '/dashboard/company',
      start_url: '/dashboard', scope: '/dashboard', display: 'standalone',
      background_color: '#f1f5f9', theme_color: '#4338ca',
      icons: [
        { src: '/dashboard/company/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
        { src: '/dashboard/company/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
        { src: '/dashboard/company/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
      ]
    }), { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public, max-age=86400' } });
  }
  const __im = path.match(/^\/dashboard\/company\/icon-(180|192|512)\.png$/);
  if (__im) {
    const bin = Uint8Array.from(atob(COMPANY_ICON_PNG[__im[1]]), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': 'image/png', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public, max-age=604800' } });
  }
  if (path === '/dashboard' || path === '/dashboard/' || path === '/dashboard/company' || path === '/dashboard/company/') {
    return new Response(AGENTS_PAGE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } });
  }
  return null;
}

/* 화면 — 디자인 담당이 채운다. 비밀번호는 대시보드 로그인 때 sessionStorage(dpw)에 남긴 것을 쓰고, 없으면 로그인 칸.
   데이터: POST /api/agents {pw} → { ok, now, cards[6]{agent,label,working,title,result,since,last_ts,pc,test},
     tasks{wait,doing,decide,done:[{n,title}]}, tasks_ts, tasks_pc, log[50]{ts,agent,label,ev(start|end),title,result,dur_ms,pc,test} }
   1분마다 자동 새로고침. 시각은 KST 로 보여 준다(ts 는 밀리초 UTC). */
export const AGENTS_PAGE_HTML = String.raw`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>나의 회사</title>
<link rel="manifest" href="/dashboard/company/manifest.webmanifest">
<link rel="apple-touch-icon" sizes="180x180" href="/dashboard/company/icon-180.png">
<link rel="icon" type="image/png" sizes="192x192" href="/dashboard/company/icon-192.png">
<meta name="theme-color" content="#4338ca">
<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="나의 회사"><meta name="application-name" content="나의 회사">
<style>*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;background:#eef1f5;color:#0f172a;padding:16px;line-height:1.5}
.login{max-width:340px;margin:80px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(0,0,0,.06)}
.login h1{font-size:18px;margin-bottom:18px;text-align:center;color:#0f172a}
.login input{width:100%;padding:12px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:16px;margin-bottom:12px}
.login button{width:100%;padding:12px;border-radius:10px;border:0;background:#4338ca;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
.login .err{color:#b91c1c;font-size:13px;text-align:center;margin-top:10px}
.ag-wrap{max-width:1180px;margin:0 auto}
.ag-top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:14px 0 18px}
.ag-top h1{font-size:20px;color:#0f172a}
.ag-top h1 a{font-size:13px;color:#2563eb;text-decoration:none;margin-right:10px;font-weight:600}
.ag-ref{display:flex;align-items:center;gap:8px;font-size:13px;color:#334155}
.ag-ref button{background:#fff;border:1px solid #94a3b8;color:#0f172a;padding:7px 12px;border-radius:8px;cursor:pointer;font-size:13px;font-weight:700}
.ag-ref button:hover{border-color:#4338ca;color:#4338ca}
.ag-msg{background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:13px;padding:10px 12px;border-radius:10px;margin-bottom:12px}
.ag-sec{margin-bottom:22px}
.ag-sec h2{font-size:16px;color:#0f172a;margin:0 2px 10px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.ag-sec h2 small{font-size:13px;color:#475569;font-weight:500}
/* 담당 카드 */
.ag-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.ag-card{background:#fff;border:1px solid #cbd5e1;border-left:6px solid #64748b;border-radius:12px;padding:14px 14px 12px;min-width:0;display:flex;flex-direction:column;gap:8px}
.ag-card.on{border-color:#15803d;border-left-color:#15803d;background:#fff;box-shadow:0 0 0 2px #16a34a,0 4px 14px rgba(22,163,74,.18)}
.ag-model{align-self:flex-start;font-size:13px;font-weight:700;color:#1e293b;background:#f1f5f9;border:1px solid #cbd5e1;border-radius:6px;padding:1px 8px}
.ag-head{display:flex;align-items:center;gap:9px;min-width:0}
.ag-av{flex:0 0 auto;width:30px;height:30px;border-radius:50%;color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center}
.ag-name{font-size:15px;font-weight:800;color:#0f172a;min-width:0}
.ag-test{display:inline-block;font-size:12px;font-weight:700;color:#fff;background:#b45309;border:1px solid #b45309;border-radius:5px;padding:0 5px;margin-left:5px;vertical-align:2px;line-height:16px}
.ag-st{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:13px}
.ag-badge{display:inline-flex;align-items:center;gap:5px;font-weight:700;border-radius:999px;padding:2px 9px;line-height:18px}
.ag-badge.on{background:#15803d;color:#fff}
.ag-badge.off{background:#475569;color:#fff}
.ag-badge.wait{background:#1d4ed8;color:#fff}
.pc-bar{display:flex;flex-direction:column;gap:6px;margin:0 0 12px}
.pc-row{border-radius:10px;padding:10px 12px;font-size:14px;font-weight:700;line-height:1.5;border:2px solid}
.pc-row small{display:block;font-weight:500;font-size:13px}
.pc-row.work{background:#dcfce7;border-color:#15803d;color:#14532d}
.pc-row.wait{background:#dbeafe;border-color:#1d4ed8;color:#1e3a8a}
.pc-row.off{background:#f1f5f9;border-color:#94a3b8;color:#334155}
.ag-dot{width:7px;height:7px;border-radius:50%;background:currentColor}
.ag-badge.on .ag-dot{animation:agp 1.6s ease-in-out infinite}
@keyframes agp{0%,100%{opacity:1}50%{opacity:.25}}
@media(prefers-reduced-motion:reduce){.ag-badge.on .ag-dot{animation:none}}
.ag-el{color:#15803d;font-weight:700}
.ag-k{font-size:13px;color:#475569;font-weight:600;margin-bottom:1px}
.ag-title{font-size:15px;color:#0f172a;font-weight:600;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ag-card.off .ag-title{color:#1e293b;font-weight:600}
.ag-res{font-size:13px;color:#334155;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ag-none{font-size:14px;color:#475569}
.ag-foot{margin-top:auto;padding-top:8px;border-top:1px solid #cbd5e1;font-size:13px;color:#475569;display:flex;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
.ag-foot b{color:#0f172a;font-weight:700}
/* 작업목록 */
.ag-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.ag-col{background:#fff;border:1px solid #cbd5e1;border-radius:12px;min-width:0;overflow:hidden}
.ag-col h3{font-size:14px;font-weight:800;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:0;background:#475569;color:#fff}
.ag-col h3 span{font-size:13px;border-radius:999px;padding:0 9px;line-height:22px;background:#fff;color:#334155}
.ag-col.doing{border-color:#1d4ed8}.ag-col.doing h3{background:#1d4ed8;color:#fff}.ag-col.doing h3 span{background:#fff;color:#1d4ed8}
.ag-col.done{border-color:#15803d}.ag-col.done h3{background:#15803d;color:#fff}.ag-col.done h3 span{background:#fff;color:#15803d}
.ag-col.decide{border-color:#c2410c}
.ag-col.decide h3{background:#c2410c;color:#fff}.ag-col.decide h3 span{background:#fff;color:#c2410c}
.ag-col ul{list-style:none;max-height:340px;overflow-y:auto}
.ag-col li{padding:9px 12px;border-bottom:1px solid #e2e8f0;font-size:14px;color:#0f172a;overflow-wrap:anywhere;display:flex;gap:7px;align-items:baseline}
.ag-col li:last-child{border-bottom:0}
.ag-n{flex:0 0 auto;font-size:12px;font-weight:800;color:#1e293b;background:#e2e8f0;border-radius:5px;padding:0 5px;line-height:18px}
.ag-col.done li{color:#334155}
.ag-col .ag-empty{color:#475569;font-size:13px;display:block}
.ag-tfoot{font-size:13px;color:#475569;margin:8px 2px 0}
/* 최근 기록 */
.ag-log{background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden}
.ag-row{display:grid;grid-template-columns:96px 92px 58px minmax(0,1.4fr) minmax(0,1fr);gap:10px;align-items:baseline;padding:9px 14px;border-bottom:1px solid #e2e8f0;font-size:14px}
.ag-row:last-child{border-bottom:0}
.ag-row.hd{background:#e2e8f0;color:#1e293b;font-size:13px;font-weight:800;border-bottom:1px solid #cbd5e1}
.ag-t{color:#334155;font-variant-numeric:tabular-nums;white-space:nowrap}
.ag-who{font-weight:700;display:flex;align-items:center;gap:6px;white-space:nowrap;min-width:0}
.ag-who i{flex:0 0 auto;width:8px;height:8px;border-radius:50%;display:inline-block}
.ag-ev{font-size:12px;font-weight:800;border-radius:5px;padding:0 7px;line-height:20px;justify-self:start;white-space:nowrap}
.ag-ev.s{background:#1d4ed8;color:#fff}
.ag-ev.e{background:#15803d;color:#fff}
.ag-lt{color:#0f172a;overflow-wrap:anywhere}
.ag-lr{color:#0f172a;font-weight:600;overflow-wrap:anywhere}
.ag-lr:not(:empty){background:#f0fdf4;border-left:4px solid #15803d;border-radius:6px;padding:3px 8px}
.ag-lr .ag-dur{color:#0f172a;font-weight:700;white-space:nowrap;margin-right:6px}
.ag-row.test{background:#fffbeb}
.ag-logempty{padding:18px 14px;font-size:14px;color:#475569}
/* 지시 보내기 */
.ib-box{background:#fff;border:1px solid #94a3b8;border-left:6px solid #4338ca;border-radius:12px;padding:12px 14px;box-shadow:0 2px 10px rgba(67,56,202,.06)}
.ib-box textarea{display:block;width:100%;min-height:76px;resize:vertical;border:1px solid #94a3b8;border-radius:10px;background:#fff;color:#0f172a;font:inherit;font-size:15px;line-height:1.55;padding:10px 12px}
.ib-box textarea:focus{outline:2px solid #4338ca;outline-offset:0;border-color:#4338ca;background:#fff}
.ib-bar{display:flex;align-items:center;gap:8px 12px;margin-top:10px;flex-wrap:wrap}
.ib-hint{flex:1 1 260px;min-width:0;font-size:13px;color:#475569}
.ib-right{display:flex;align-items:center;gap:10px;margin-left:auto}
.ib-cnt{font-size:13px;color:#475569;font-variant-numeric:tabular-nums;white-space:nowrap}
.ib-cnt.low{color:#c2410c;font-weight:700}
.ib-send{border:0;border-radius:10px;background:#4338ca;color:#fff;font-size:14px;font-weight:700;padding:9px 20px;cursor:pointer;white-space:nowrap}
.ib-send:hover{background:#3730a3}
.ib-send:focus-visible{outline:2px solid #312e81;outline-offset:2px}
.ib-send:disabled{background:#cbd5e1;color:#334155;cursor:default}
.ib-key{font-size:12px;color:#475569;white-space:nowrap}
.ib-err{color:#b91c1c;font-size:13px;font-weight:600;margin-top:8px}
.ib-list{background:#fff;border:1px solid #cbd5e1;border-radius:12px;overflow:hidden}
.ib-item{padding:12px 14px;border-bottom:1px solid #e2e8f0;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;align-items:baseline}
.ib-item:last-child{border-bottom:0}
.ib-item.test{background:#fffbeb}
.ib-item.open{background:#fff;box-shadow:inset 4px 0 0 #1d4ed8}
.ib-id{font-size:12px;font-weight:800;color:#fff;background:#334155;border-radius:5px;padding:0 6px;line-height:18px;font-variant-numeric:tabular-nums}
.ib-main{min-width:0}
.ib-text{font-size:15px;color:#0f172a;font-weight:600;white-space:pre-line;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ib-meta{display:flex;align-items:center;gap:4px 10px;flex-wrap:wrap;font-size:13px;color:#475569;margin-top:5px}
.ib-st{font-size:13px;font-weight:800;border-radius:999px;padding:0 10px;line-height:24px;white-space:nowrap;display:inline-flex;align-items:center;gap:5px}
.ib-st.sent{background:#475569;color:#fff}
.ib-st.taken{background:#0e7490;color:#fff}
.ib-st.wait{background:#7e22ce;color:#fff}
.ib-st.answered{background:#4338ca;color:#fff}
/* 결정 필요 펼침 */
.dc-tg{margin-top:8px;display:inline-flex;align-items:center;gap:6px;background:#ea580c;color:#fff;border:0;border-radius:10px;padding:8px 14px;min-height:38px;font-size:14px;font-weight:800;cursor:pointer}
.dc-tg.done{background:#4338ca;color:#fff}
.dc-tg:hover{filter:brightness(1.05)}
.dc{margin-top:10px;border:2px solid #ea580c;background:#fff;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:14px}
.dc h4{font-size:14px;font-weight:800;color:#9a3412;margin-bottom:6px}
.dc-what{list-style:none;display:flex;flex-direction:column;gap:4px}
.dc-what li{font-size:15px;line-height:1.55;color:#0f172a;padding-left:14px;position:relative}
.dc-what li:before{content:"";position:absolute;left:2px;top:.7em;width:6px;height:6px;border-radius:50%;background:#ea580c}
.dc-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.dc-op{background:#fff;border:1px solid #94a3b8;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.dc-op.rec{border:2px solid #16a34a;box-shadow:0 4px 14px rgba(22,163,74,.12)}
.dc-op.pick{outline:3px solid #4338ca}
.dc-oh{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dc-k{font-size:15px;font-weight:900;color:#fff;background:#334155;border-radius:8px;padding:2px 9px}
.dc-op.rec .dc-k{background:#16a34a}
.dc-t{font-size:15px;font-weight:800;color:#0f172a}
.dc-rec{font-size:13px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 8px}
.dc-d{font-size:14px;line-height:1.6;color:#1e293b;white-space:pre-line;overflow-wrap:anywhere}
.dc-imgs{display:flex;flex-direction:column;gap:6px}
.dc-img{width:100%;max-height:300px;object-fit:cover;object-position:top;border:1px solid #e5e7eb;border-radius:8px;background:#f1f5f9;min-height:60px;cursor:zoom-in;display:block}
.dc-imgs:after{content:"사진을 누르면 크게 보입니다";font-size:13px;color:#475569}
.dc-noimg{font-size:13px;color:#475569}
.dc-ans{display:flex;flex-direction:column;gap:8px}
.dc-note{width:100%;padding:10px 12px;border:1px solid #94a3b8;border-radius:10px;font:inherit;font-size:15px;background:#fff}
.dc-btns{display:flex;gap:8px;flex-wrap:wrap}
.dc-btn{min-height:42px;padding:8px 16px;border-radius:10px;border:2px solid #4338ca;background:#fff;color:#4338ca;font-size:15px;font-weight:800;cursor:pointer}
.dc-btn.rec{background:#4338ca;color:#fff}
.dc-btn.hold{border-color:#475569;color:#1e293b}
.dc-btn:disabled{opacity:.5;cursor:default}
.dc-done{font-size:15px;font-weight:700;color:#312e81;background:#fff;border:2px solid #4338ca;border-radius:10px;padding:10px 12px}
.lb{position:fixed;inset:0;background:rgba(15,23,42,.85);z-index:50;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:16px;cursor:zoom-out}
.lb img{max-width:100%;height:auto;border-radius:8px}
/* 메인팀 보고(채팅) */
.ch-box{background:#f1f5f9;border-top:1px solid #cbd5e1;padding:12px;display:flex;flex-direction:column;gap:10px}
.ch-new-tag{color:#b91c1c}
.dt-item{display:block!important}
.dt-hd{display:flex;flex-wrap:wrap;gap:4px;width:100%;text-align:left;background:none;border:0;padding:0;font:inherit;color:inherit;cursor:pointer;min-height:32px;align-items:center}
.dt-arrow{color:#9a3412;font-weight:700;font-size:13px}
.dt-body{margin:8px 0;padding:8px 10px;background:#fff7ed;border-left:4px solid #c2410c;border-radius:6px;font-size:14px;line-height:1.6;white-space:pre-line;color:#1c1917;overflow-wrap:anywhere}
.dt-btns{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.dt-btn{background:#fff;border:2px solid #c2410c;color:#9a3412;font-weight:800;font-size:14px;border-radius:8px;padding:8px 12px;min-height:40px;cursor:pointer}
.dt-btn.dt-go{background:#c2410c;color:#fff}
.dt-note{flex:1;min-width:160px;border:1px solid #94a3b8;border-radius:8px;padding:8px;font-size:14px;min-height:40px}
.dt-help{font-size:12px;color:#57534e;margin-top:6px}
.rp{margin-top:10px;border-left:4px solid #334155;background:#f8fafc;border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:8px}
.rp-row{font-size:14px;line-height:1.6;color:#0f172a;white-space:pre-line;overflow-wrap:anywhere}
.rp-row .rp-t{display:block;font-size:12px;font-weight:700;color:#475569;margin-bottom:2px}
.rp-row+.rp-row{border-top:1px dashed #cbd5e1;padding-top:8px}
.rp-row.new{background:#fef9c3;border-radius:6px;padding:4px 6px}
.rp-tg{align-self:flex-start;background:#fff;border:1px solid #94a3b8;color:#1e293b;font-size:13px;font-weight:700;border-radius:8px;padding:6px 12px;min-height:34px;cursor:pointer}
.ch-empty{margin:auto;font-size:14px;color:#475569;text-align:center}
.ch-row{display:flex;flex-direction:column;max-width:82%}
.ch-row.main{align-self:flex-start}.ch-row.me{align-self:flex-end;align-items:flex-end}
.ch-who{font-size:13px;font-weight:800;color:#0f172a;margin:0 4px 3px;display:flex;align-items:center;gap:6px}
.ch-who i{width:22px;height:22px;border-radius:50%;background:#334155;color:#fff;font-style:normal;font-size:12px;display:inline-flex;align-items:center;justify-content:center}
.ch-b{font-size:15px;line-height:1.55;padding:9px 13px;border-radius:16px;overflow-wrap:anywhere;white-space:pre-line}
.ch-row.main .ch-b{background:#fff;color:#0f172a;border:1px solid #94a3b8;border-top-left-radius:4px}
.ch-row.me .ch-b{background:#4338ca;color:#fff;border-top-right-radius:4px}
.ch-b .ch-id{font-size:13px;font-weight:800;opacity:.85;margin-right:6px}
.ch-t{font-size:12px;color:#475569;margin:3px 6px 0}
.ch-new{animation:chin .35s ease-out}
@keyframes chin{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.ch-new{animation:none}}
/* 팀 카드 동시 작업 */
.ag-works{list-style:none;display:flex;flex-direction:column;gap:5px;margin-top:2px}
.ag-works li{font-size:14px;font-weight:600;color:#0f172a;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:5px 8px;overflow-wrap:anywhere}
.ag-works li span{font-size:12px;font-weight:700;color:#15803d;margin-right:6px}
.ag-multi{font-size:12px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 8px}
.ib-st.doing{background:#1d4ed8;color:#fff}
.ib-st.doing .ag-dot{animation:agp 1.6s ease-in-out infinite}
.ib-st.done{background:#15803d;color:#fff}
.ib-st.decide{background:#c2410c;color:#fff}
.ib-st.cancel{background:#e2e8f0;color:#475569;text-decoration:line-through}
.ib-q{font-size:13px;font-weight:800;color:#fff;background:#4338ca;border-radius:6px;padding:1px 8px}
.ib-cancel{margin-left:auto;background:#fff;border:1px solid #b91c1c;color:#b91c1c;font-size:13px;font-weight:700;border-radius:8px;padding:6px 12px;min-height:32px;cursor:pointer}
.ib-cancel:hover{background:#fef2f2}.ib-cancel:disabled{opacity:.5;cursor:default}
.ib-pc{color:#0f172a;font-weight:600}
.ib-res{font-size:15px;font-weight:600;line-height:1.55;color:#0f172a;margin-top:8px;padding:10px 12px;background:#fff;border:2px solid #15803d;border-left:6px solid #15803d;border-radius:10px;overflow-wrap:anywhere}
.ib-res b{display:inline-block;font-size:13px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 9px;margin:0 8px 2px 0;white-space:nowrap;vertical-align:1px}
.ib-item.decide .ib-res{background:#fff;border-color:#c2410c;border-left-color:#c2410c;color:#0f172a}
.ib-item.decide .ib-res b{background:#c2410c;color:#fff}
.ib-empty{padding:16px 14px;font-size:14px;color:#475569}
.ib-more{display:block;width:100%;border:0;border-top:1px solid #cbd5e1;background:#eef2ff;color:#312e81;font-size:14px;font-weight:800;padding:11px;min-height:44px;cursor:pointer}
.ib-tog{border-top:0;text-align:left;padding:13px 14px}
.ib-more:hover{background:#e0e7ff}
@media(prefers-reduced-motion:reduce){.ib-st.doing .ag-dot{animation:none}}
@media(max-width:900px){.ag-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.ag-cols{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:600px){
body{padding:10px}
.ag-top{padding:10px 0 14px}.ag-top h1{font-size:18px}
.ag-cards{gap:8px}
.ag-card{padding:11px 10px 10px;gap:7px}
.ag-av{width:26px;height:26px;font-size:12px}.ag-name{font-size:14px}.ag-head{gap:7px}
.ag-title{font-size:13px}
.ag-foot{flex-direction:column;gap:1px}
.ag-cols{grid-template-columns:minmax(0,1fr);gap:10px}
.ag-col ul{max-height:none}
.ag-row.hd{display:none}
.ag-row{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"who t ev" "lt lt lt" "lr lr lr";gap:3px 8px;padding:10px 12px}
.ag-row .ag-t{grid-area:t;font-size:13px}.ag-row .ag-who{grid-area:who}.ag-row .ag-ev{grid-area:ev;justify-self:end}
.ag-row .ag-lt{grid-area:lt}.ag-row .ag-lr{grid-area:lr;font-size:13px}
.ag-row .ag-lr:empty{display:none}
.ib-box{padding:10px}
.ib-box textarea{font-size:16px;min-height:84px}
.ib-hint{flex-basis:100%;order:2}
.ib-right{width:100%;justify-content:space-between}
.ib-key{display:none}
.ib-item{padding:10px 12px;gap:4px 8px}
.ag-top h1 a{display:inline-block;padding:8px 10px 8px 0}
.ag-ref button{min-height:36px;font-size:13px}
.ib-send{min-height:40px}
.ib-more{min-height:46px;font-size:14px}
}
</style></head><body>
<div id="login" class="login" style="display:none">
  <h1>나의 회사</h1>
  <input id="pw" type="password" placeholder="대시보드 비밀번호">
  <button id="go">보기</button>
  <p id="err" class="err" style="display:none">비밀번호가 맞지 않습니다</p>
</div>
<div id="main" class="ag-wrap" style="display:none">
  ${dashTabs('company')}
  <div class="ag-top">
    <h1>나의 회사</h1>
    <div class="ag-ref"><span id="refAt"></span><button id="refBtn" type="button">지금 새로고침</button></div>
  </div>
  <div id="msg" class="ag-msg" style="display:none"></div>
  <section class="ag-sec"><h2>지시 <small>목표를 한 줄로 보내면 기획팀이 나눠서 각 팀에 넘깁니다</small></h2>
    <div class="ib-box">
      <textarea id="ibText" maxlength="500" rows="3" aria-label="지시" placeholder="한 줄로 목표를 적어 주세요. 예: 점검해 줘"></textarea>
      <div class="ib-bar">
        <span class="ib-hint">켜져 있는 Claude Code(채널 켠 세션)가 15초 안에 가져갑니다. 두 컴퓨터가 켜져 있으면 먼저 가져간 쪽만 처리합니다.</span>
        <span class="ib-right"><span id="ibCount" class="ib-cnt">남은 글자 500</span><span id="ibKey" class="ib-key">Ctrl+Enter</span><button id="ibSend" class="ib-send" type="button" disabled>보내기</button></span>
      </div>
      <p id="ibErr" class="ib-err" style="display:none"></p>
    </div>
  </section>
  <section class="ag-sec"><h2>지시와 보고 <small>지시마다 메인팀 보고가 아래에 붙습니다. 눌러서 펼치고 접습니다(새 것이 위, 보고는 5초마다 새로 읽음)</small></h2><div id="inbox" class="ib-list"></div></section>
  <section class="ag-sec"><h2>팀 <small>지금 어느 팀이 무엇을 하고 있는지</small></h2><div id="pcbar" class="pc-bar"></div><div id="cards" class="ag-cards"></div></section>
  <section class="ag-sec"><h2>작업목록 <small id="tasksAt"></small></h2><div id="cols" class="ag-cols"></div></section>
  <section class="ag-sec"><h2>최근 기록 <small>최근 5줄이 보이고, 아래 "더 보기"를 누르면 50줄까지 펼쳐집니다. 새 기록이 위</small></h2><div id="log" class="ag-log"></div></section>
</div>
<script>
var PW='';
var COLORS={main:'#334155',planner:'#7c3aed',analyst:'#0e7490',design:'#be185d',marketing:'#c2410c',scout:'#4d7c0f'};
/* 팀 박스(배경, 테두리): 2026-12-16 파스텔 대신 흰 바탕+회색 테두리, 왼쪽 띠만 팀 색 */
var PASTEL={main:['#fff','#cbd5e1'],planner:['#fff','#cbd5e1'],analyst:['#fff','#cbd5e1'],design:['#fff','#cbd5e1'],marketing:['#fff','#cbd5e1'],scout:['#fff','#cbd5e1']};
/* 담당별 모델·생각 깊이(원본 sites-tools/agents/*.md, 메인은 merge-settings.mjs — 바꾸면 여기도) */
var MODEL={main:'Opus · 높음',planner:'Opus · 높음',design:'Opus · 높음',analyst:'Opus · 높음',marketing:'Sonnet · 중간',scout:'Haiku · 낮음'};
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=String(x);return e;}
function p2(n){return (n<10?'0':'')+n;}
function kst(ts){if(!ts)return '';var d=new Date(Number(ts)+9*3600000);return (d.getUTCMonth()+1)+'/'+d.getUTCDate()+' '+p2(d.getUTCHours())+':'+p2(d.getUTCMinutes());}
function ago(ms){if(ms<0)ms=0;var m=Math.floor(ms/60000);if(m<1)return '방금';if(m<60)return m+'분 전';var h=Math.floor(m/60);if(h<24)return h+'시간 전';return Math.floor(h/24)+'일 전';}
function span(ms){var m=Math.floor(ms/60000);if(m<1)return '';var h=Math.floor(m/60);if(!h)return m+'분';return h+'시간'+(m%60?' '+(m%60)+'분':'');}
function dur(ms){ms=Number(ms);if(!(ms>0))return '';var s=Math.round(ms/1000);if(s<60)return s+'초';var m=Math.floor(s/60);s=s%60;if(m<60)return m+'분'+(s?' '+s+'초':'');var h=Math.floor(m/60);m=m%60;return h+'시간'+(m?' '+m+'분':'');}
function color(a){return COLORS[a]||'#64748b';}
function testTag(){return el('span','ag-test','시험');}
/* 컴퓨터별 켜짐·일하는 중(지시 #29): 코드 창 상태와 같게 */
function drawPcBar(d,now){
  var w=document.getElementById('pcbar');if(!w)return;w.textContent='';
  var mc=(d.cards||[]).find(function(c){return c.agent==='main';})||{};
  var busy={};(d.cards||[]).forEach(function(c){var seen={};(c.working?(c.works||[]):[]).forEach(function(x){if(x.pc&&!seen[x.pc]){seen[x.pc]=1;(busy[x.pc]=busy[x.pc]||[]).push(c.label||c.agent);}});});
  (d.online||[]).forEach(function(o){
    var bl=busy[o.pc]||[],n=bl.length,cls=o.on?(n?'work':'wait'):'off';
    var r=el('div','pc-row '+cls,o.pc+' — '+(o.on?(n?'일하는 중 — '+bl.join('·')+' (코드 창 끄지 마세요)':'켜짐 · 지시 기다리는 중'):'꺼짐 (마지막 '+ago(now-o.ts)+')'));
    r.appendChild(el('small',null,o.on?(n?'끄면 하던 일이 멈춥니다':'지금 하던 일 없음. 끄면 새 지시를 못 받으니 켜 두세요'):'지시를 보내도 켜질 때까지 대기합니다'));
    w.appendChild(r);
  });
}
function card(c,now){
  var w=el('div','ag-card '+(c.working?'on':'off'));
  var pc=PASTEL[c.agent];if(pc){w.style.background=pc[0];w.style.borderColor=pc[1];w.style.borderLeftColor=color(c.agent);}
  var h=el('div','ag-head');var av=el('span','ag-av',(c.label||c.agent||'?').charAt(0));av.style.background=color(c.agent);h.appendChild(av);
  var nm=el('span','ag-name',c.label||c.agent);if(c.test)nm.appendChild(testTag());h.appendChild(nm);w.appendChild(h);
  if(MODEL[c.agent])w.appendChild(el('div','ag-model',MODEL[c.agent]));
  var st=el('div','ag-st');var b=el('span','ag-badge '+(c.working?'on':'off'));b.appendChild(el('i','ag-dot'));if(!c.working&&c.online)b.className='ag-badge wait';b.appendChild(document.createTextNode(c.working?'일하는 중':(c.online?'켜짐 · 지시 기다리는 중':(c.agent==='main'?'꺼짐':'쉬는 중'))));st.appendChild(b);
  if(c.working&&c.since){var sp=span(now-c.since);st.appendChild(el('span','ag-el',sp?sp+'째':'방금 시작'));}
  var wk=c.works||[];if(wk.length>1)st.appendChild(el('span','ag-multi','동시에 '+wk.length+'건'));
  w.appendChild(st);
  if(!c.last_ts&&!c.title){w.appendChild(el('div','ag-none','아직 기록이 없습니다'));return w;}
  var bx=el('div');bx.appendChild(el('div','ag-k',c.working?'하고 있는 일':'마지막 일'));
  if(wk.length>1){var ul=el('ul','ag-works');wk.forEach(function(x){var li=el('li');var sp2=span(now-x.since);li.appendChild(el('span',null,sp2?sp2+'째':'방금'));li.appendChild(document.createTextNode(x.title||'(제목 없음)'));ul.appendChild(li);});bx.appendChild(ul);}
  else bx.appendChild(el('div','ag-title',c.title||'(제목 없음)'));
  w.appendChild(bx);
  if(!c.working&&c.result)w.appendChild(el('div','ag-res','결과: '+c.result));
  var f=el('div','ag-foot');var t=el('span');t.appendChild(el('b',null,ago(now-c.last_ts)));t.appendChild(document.createTextNode(' '+kst(c.last_ts)));f.appendChild(t);
  if(c.pc)f.appendChild(el('span',null,c.pc));w.appendChild(f);
  return w;
}
/* 결정 필요(작업목록): 누르면 내용이 펼쳐지고, 고르면 메인팀에 지시로 보내고 목록에서 사라짐(지시 #31) */
var DT_HIDE={};try{DT_HIDE=JSON.parse(localStorage.getItem('dcHide')||'{}');}catch(e){}
var DT_OPEN={};
function dcSend(x,choice,note,li){
  var n=String(x.n||'').replace(/^\[|\]$/g,'');
  var text='[결정] 작업목록 ['+n+'] '+(x.title||'')+' → '+choice+(note?' / 메모: '+note:'');
  li.style.opacity='.5';
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'send',text:text.slice(0,500)})}).then(function(r){return r.json();}).then(function(d){
    if(d&&d.ok){DT_HIDE[n]=Date.now();try{localStorage.setItem('dcHide',JSON.stringify(DT_HIDE));}catch(e){}load();return;}
    li.style.opacity='1';alert('보내지 못했습니다'+(d&&d.error?': '+d.error:''));
  }).catch(function(){li.style.opacity='1';alert('서버에 연결하지 못했습니다');});
}
function dcTaskItem(x){
  var n=String(x.n==null?'':x.n).replace(/^\[|\]$/g,'');
  var li=el('li','dt-item');
  var hd=el('button','dt-hd');hd.type='button';
  hd.appendChild(el('span','ag-n','['+n+']'));hd.appendChild(el('span',null,x.title||''));hd.appendChild(el('span','dt-arrow',DT_OPEN[n]?' ▲ 접기':' ▼ 눌러서 보기'));
  hd.onclick=function(){DT_OPEN[n]=!DT_OPEN[n];render(LAST_D);};
  li.appendChild(hd);
  if(!DT_OPEN[n])return li;
  li.appendChild(el('div','dt-body',x.d||'(자세한 내용 없음 — 메모로 알려 주세요)'));
  var row=el('div','dt-btns');
  [['추천대로 진행','추천대로 진행'],['하지 않음','하지 않음(목록에서 빼기)'],['보류','보류']].forEach(function(b){var bt=el('button','dt-btn',b[0]);bt.type='button';bt.onclick=function(){dcSend(x,b[1],nt.value.trim(),li);};row.appendChild(bt);});
  li.appendChild(row);
  var nt=el('input','dt-note');nt.placeholder='다른 선택이나 메모 (예: B안으로)';nt.maxLength=200;
  var ns=el('button','dt-btn dt-go','메모로 보내기');ns.type='button';ns.onclick=function(){if(nt.value.trim())dcSend(x,'메모대로',nt.value.trim(),li);else nt.focus();};
  var r2=el('div','dt-btns');r2.appendChild(nt);r2.appendChild(ns);li.appendChild(r2);
  li.appendChild(el('div','dt-help','고르면 메인팀에 지시로 가고, 이 목록에서 사라집니다.'));
  return li;
}
function col(key,name,arr){
  if(key==='decide'){var live={};(arr||[]).forEach(function(x){live[String(x.n||'').replace(/^\[|\]$/g,'')]=1;});Object.keys(DT_HIDE).forEach(function(k){if(!live[k]||Date.now()-DT_HIDE[k]>86400000)delete DT_HIDE[k];});arr=(arr||[]).filter(function(x){return !DT_HIDE[String(x.n||'').replace(/^\[|\]$/g,'')];});}
  var w=el('div','ag-col '+key);var h=el('h3',null,name);h.appendChild(el('span',null,(arr||[]).length+'건'));w.appendChild(h);
  var ul=el('ul');
  if(!arr||!arr.length){var li=el('li');li.appendChild(el('span','ag-empty','없음'));ul.appendChild(li);}
  else if(key==='decide')arr.forEach(function(x){ul.appendChild(dcTaskItem(x));});
  else arr.forEach(function(x){var li=el('li');var n=String(x.n==null?'':x.n).replace(/^\[|\]$/g,'');if(n)li.appendChild(el('span','ag-n','['+n+']'));li.appendChild(el('span',null,x.title||''));ul.appendChild(li);});
  w.appendChild(ul);return w;
}
function logRow(r){
  var w=el('div','ag-row'+(r.test?' test':''));
  w.appendChild(el('span','ag-t',kst(r.ts)));
  var who=el('span','ag-who');var dot=el('i');dot.style.background=color(r.agent);who.appendChild(dot);who.appendChild(document.createTextNode(r.label||r.agent||''));who.style.color=color(r.agent);w.appendChild(who);
  w.appendChild(el('span','ag-ev '+(r.ev==='end'?'e':'s'),r.ev==='end'?'■ 끝':'▶ 시작'));
  var lt=el('span','ag-lt',r.title||'');if(r.test)lt.appendChild(testTag());w.appendChild(lt);
  var lr=el('span','ag-lr');
  if(r.ev==='end'){var d=dur(r.dur_ms);if(d)lr.appendChild(el('span','ag-dur',d));}
  if(r.result)lr.appendChild(document.createTextNode(r.result));
  w.appendChild(lr);return w;
}
var IB_LABEL={sent:'대기',taken:'받음',wait:'대기(앞 일 뒤)',answered:'답함',doing:'진행 중',done:'끝',decide:'결정 필요',cancel:'취소'};
var IB_SHOW=5,LOG_SHOW=5,IB_LAST=[],LOG_LAST=[],IB_MORE=false,LOG_MORE=false;
/* 접기·펼치기 버튼(스크롤 대신): 앞 n개만 보이고 나머지는 눌러서 펼침 */
function moreBtn(open,hidden,word,fn){var b=el('button','ib-more',open?'▲ 접기':'▼ 지난 '+word+' '+hidden+'건 더 보기');b.type='button';b.setAttribute('aria-expanded',open?'true':'false');b.onclick=fn;return b;}
function ibCancel(id,btn){
  if(!confirm('지시 #'+id+'을(를) 취소할까요? 아직 시작하지 않은 지시만 취소됩니다.'))return;
  btn.disabled=true;
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'cancel',id:id})}).then(function(r){return r.json();}).then(function(d){
    if(!d.ok){alert(d.error||'취소하지 못했습니다');}
    load();
  }).catch(function(){alert('서버에 연결하지 못했습니다');btn.disabled=false;});
}
var CH_LAST=0,CH_T=null;
function chRow(m,isNew){
  var r=el('div','ch-row '+(m.who==='me'?'me':'main')+(isNew?' ch-new':''));
  if(m.who!=='me'){var wh=el('div','ch-who');wh.appendChild(el('i',null,'메'));wh.appendChild(document.createTextNode('메인팀'+(m.pc?' · '+m.pc:'')));r.appendChild(wh);}
  var b=el('div','ch-b');if(m.inbox_id&&m.who==='me')b.appendChild(el('span','ch-id','#'+m.inbox_id));b.appendChild(document.createTextNode(m.text||''));r.appendChild(b);
  r.appendChild(el('div','ch-t',kst(m.ts)+(m.test?' · 시험':'')));return r;
}
var CH_ALL=[],CH_OPEN=false,CH_SEEN=-1;
/* 메인팀 보고: 기본은 접힘(스크롤 없음). 펼치면 새 보고가 위 */
function renderChat(arr,append){
  arr=arr||[];if(!append){CH_ALL=[];CH_LAST=0;}
  var got=0;
  arr.forEach(function(m){if(m.id<=CH_LAST)return;CH_ALL.push(m);CH_LAST=m.id;got++;});
  if(CH_ALL.length>200)CH_ALL=CH_ALL.slice(-200);
  if(CH_SEEN<0)CH_SEEN=CH_LAST;
  if(append&&got){var ae=document.activeElement;if(!(ae&&ae.className==='dc-note'))renderInbox(IB_LAST);}
}
/* 지시별 보고(메인팀) — 마지막 1건만 보이고 나머지는 펼침 */
var RP_OPEN={};
function rpFor(id){return CH_ALL.filter(function(m){return m.inbox_id==id&&m.who!=='me';});}
function rpBlock(x){
  var rs=rpFor(x.id);if(!rs.length)return null;
  var b=el('div','rp'),open=!!RP_OPEN[x.id];
  var shown=open?rs.slice().reverse():[rs[rs.length-1]];
  shown.forEach(function(m){var r=el('div','rp-row'+(m.id>CH_SEEN?' new':''));r.appendChild(el('span','rp-t','메인팀 보고 · '+kst(m.ts)+(m.pc?' · '+m.pc:'')));r.appendChild(document.createTextNode(m.text||''));b.appendChild(r);});
  if(rs.length>1){var t=el('button','rp-tg',open?'▲ 보고 접기':'▼ 보고 '+rs.length+'건 모두 보기');t.type='button';t.onclick=function(){RP_OPEN[x.id]=!RP_OPEN[x.id];renderInbox(IB_LAST);};b.appendChild(t);}
  return b;
}
function chatPoll(){clearTimeout(CH_T);CH_T=setTimeout(function(){
  if(!PW||document.hidden){chatPoll();return;}
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'chat',after:CH_LAST})}).then(function(r){return r.json();}).then(function(d){if(d.ok&&d.chat&&d.chat.length)renderChat(d.chat,true);chatPoll();}).catch(function(){chatPoll();});
},5000);}
function ibOpen(x){return x.status==='sent'||x.status==='taken'||x.status==='wait'||x.status==='answered'||x.status==='doing';}
function ibItem(x){
  var st=IB_LABEL[x.status]?x.status:'sent';
  var w=el('div','ib-item '+st+(ibOpen(x)?' open':'')+(x.test?' test':''));
  w.appendChild(el('span','ib-id','#'+(x.id==null?'':x.id)));
  var m=el('div','ib-main');
  m.appendChild(el('div','ib-text',x.text||''));
  var meta=el('div','ib-meta');
  var b=el('span','ib-st '+st);if(st==='doing')b.appendChild(el('i','ag-dot'));b.appendChild(document.createTextNode(x.status_label||IB_LABEL[st]));meta.appendChild(b);
  if(x.test)meta.appendChild(testTag());
  if(st==='sent'&&x.q)meta.appendChild(el('span','ib-q',x.q+'번째'));
  meta.appendChild(el('span',null,kst(x.ts)+' 보냄'));
  if(x.pc)meta.appendChild(el('span','ib-pc',x.pc+'에서 처리'));
  else if(st==='sent')meta.appendChild(el('span',null,x.q>1?'앞 지시를 컴퓨터가 가져간 뒤 차례로':'곧 컴퓨터가 가져갑니다'));
  else if(st==='cancel')meta.appendChild(el('span',null,'취소함'));
  if((st==='sent'||st==='wait')&&x.id!=null){var cb=el('button','ib-cancel','취소');cb.type='button';cb.onclick=function(){ibCancel(x.id,cb);};meta.appendChild(cb);}
  m.appendChild(meta);
  var fin=st==='done'||st==='decide';
  if(fin||x.result){
    var r=el('div','ib-res');
    var d=(x.taken_ts&&x.done_ts)?dur(Number(x.done_ts)-Number(x.taken_ts)):'';
    var lb=st==='decide'?'결정 필요':('답변'+(d?' · '+d+' 걸림':''));
    if(fin&&lb)r.appendChild(el('b',null,lb));
    r.appendChild(document.createTextNode(x.result||(fin?'결과 없음':'')));
    m.appendChild(r);
  }
  if(x.decide&&(st==='decide'||x.answer))m.appendChild(dcBlock(x));
  var rpb=rpBlock(x);if(rpb)m.appendChild(rpb);
  w.appendChild(m);return w;
}
/* 결정 필요 펼침: 정할 것·선택지(시안 사진)·추천·선택 버튼+메모. 펼침·메모·사진은 새로고침해도 유지 */
var DC_OPEN={},DC_NOTE={},IMG={};
function dcImg(fid,wrap){
  var im=el('img','dc-img');im.alt='시안 사진';im.loading='lazy';wrap.appendChild(im);
  var show=function(u){im.src=u;im.onclick=function(){var o=el('div','lb');var b=el('img');b.src=u;b.alt='시안 크게';o.appendChild(b);o.onclick=function(){document.body.removeChild(o);};document.body.appendChild(o);};};
  if(IMG[fid]){show(IMG[fid]);return;}
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'file',id:fid})}).then(function(r){return r.json();}).then(function(d){
    if(d.ok){IMG[fid]='data:'+d.mime+';base64,'+d.data;show(IMG[fid]);}else{im.replaceWith(el('div','dc-noimg','사진을 불러오지 못했습니다'));}
  }).catch(function(){});
}
function dcBlock(x){
  var D=x.decide,box=el('div');var open=!!DC_OPEN[x.id];var ans=x.answer;
  var tg=el('button','dc-tg'+(ans?' done':''),ans?((ans==='보류'?'보류':ans+'안')+' 선택함 '+(open?'▲ 접기':'▼ 내용 보기')):(open?'▲ 접기':'▼ 결정하기 — 눌러서 펼치기'));tg.type='button';
  tg.onclick=function(){DC_OPEN[x.id]=!DC_OPEN[x.id];renderInbox(IB_LAST);};box.appendChild(tg);
  if(!open)return box;
  var p=el('div','dc');
  var s1=el('div');s1.appendChild(el('h4',null,'무엇을 정해야 하나요'));var ul=el('ul','dc-what');(D.what||[]).forEach(function(t){ul.appendChild(el('li',null,t));});s1.appendChild(ul);p.appendChild(s1);
  var s2=el('div');s2.appendChild(el('h4',null,'선택지'));var g=el('div','dc-opts');
  (D.options||[]).forEach(function(o){
    var c=el('div','dc-op'+(o.rec?' rec':'')+(ans===o.key?' pick':''));
    var h=el('div','dc-oh');h.appendChild(el('span','dc-k',o.key));h.appendChild(el('span','dc-t',o.title||''));if(o.rec)h.appendChild(el('span','dc-rec','추천'));c.appendChild(h);
    if(o.desc)c.appendChild(el('div','dc-d',o.desc));
    var iw=el('div','dc-imgs');if(o.files&&o.files.length)o.files.forEach(function(f){dcImg(f,iw);});else iw.appendChild(el('div','dc-noimg','시안 사진 없음'));c.appendChild(iw);
    g.appendChild(c);
  });
  s2.appendChild(g);p.appendChild(s2);
  var s3=el('div','dc-ans');
  if(ans){s3.appendChild(el('div','dc-done','내 답: '+(ans==='보류'?'보류':ans+'안')+(x.answer_note?' — '+x.answer_note:'')+(x.answer_ts?' ('+kst(x.answer_ts)+')':'')+' · Claude Code 로 보냈습니다'));}
  else{
    s3.appendChild(el('h4',null,'선택하기'));
    var note=el('input','dc-note');note.type='text';note.maxLength=200;note.placeholder='한 줄 메모(선택) — 예: 철거 문구는 빼 주세요';note.value=DC_NOTE[x.id]||'';note.oninput=function(){DC_NOTE[x.id]=note.value;};s3.appendChild(note);
    var bs=el('div','dc-btns');
    (D.options||[]).concat([{key:'보류'}]).forEach(function(o){
      var b=el('button','dc-btn'+(o.rec?' rec':'')+(o.key==='보류'?' hold':''),o.key==='보류'?'보류':o.key+'안으로'+(o.rec?' (추천)':''));b.type='button';
      b.onclick=function(){
        var lab=o.key==='보류'?'보류':o.key+'안';if(!confirm(lab+'(으)로 보낼까요? 바로 Claude Code 로 전달됩니다.'))return;
        [].forEach.call(bs.querySelectorAll('button'),function(z){z.disabled=true;});
        fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'answer',id:x.id,choice:o.key,note:note.value})}).then(function(r){return r.json();}).then(function(d){
          if(!d.ok){alert(d.error||'보내지 못했습니다');[].forEach.call(bs.querySelectorAll('button'),function(z){z.disabled=false;});return;}
          delete DC_NOTE[x.id];load();
        }).catch(function(){alert('서버에 연결하지 못했습니다');[].forEach.call(bs.querySelectorAll('button'),function(z){z.disabled=false;});});
      };bs.appendChild(b);
    });
    s3.appendChild(bs);
  }
  p.appendChild(s3);box.appendChild(p);return box;
}
function renderInbox(arr){
  IB_LAST=arr||[];var box=document.getElementById('inbox');box.textContent='';
  if(!IB_LAST.length){box.appendChild(el('div','ib-empty','보낸 지시가 없습니다. 위 칸에 목표를 적어 보내 보세요.'));return;}
  /* 기본은 통째로 접힘. 접힌 버튼에 건수와 진행 중·결정 필요 수를 보여 준다 */
  var nDo=IB_LAST.filter(ibOpen).length,nDc=IB_LAST.filter(function(x){return x.status==='decide';}).length;
  if(IB_MORE)CH_SEEN=CH_LAST;
  var unseen=CH_ALL.filter(function(m){return m.id>CH_SEEN&&m.who!=='me';}).length;
  var lab=(IB_MORE?'▲ 지시와 보고 접기':'▼ 지시 '+IB_LAST.length+'건과 보고 펼치기')+(nDo?' · 진행 중 '+nDo:'')+(nDc?' · 결정 필요 '+nDc:'');
  var tog=function(){IB_MORE=!IB_MORE;renderInbox(IB_LAST);if(!IB_MORE)box.scrollIntoView({block:'nearest'});};
  var b=el('button','ib-more ib-tog',lab);if(!IB_MORE&&unseen)b.appendChild(el('span','ch-new-tag',' · 새 보고 '+unseen+'건'));b.type='button';b.setAttribute('aria-expanded',IB_MORE?'true':'false');b.onclick=tog;box.appendChild(b);
  if(!IB_MORE)return;
  IB_LAST.forEach(function(x){box.appendChild(ibItem(x));});
  box.appendChild(moreBtn(true,0,'지시',tog));
}
var LAST_D=null;
function render(d){
  LAST_D=d;
  var now=Number(d.now)||Date.now();
  if(!CH_LAST)renderChat(d.chat,false);else{var a0=IB_LAST;IB_LAST=d.inbox||[];renderChat(d.chat,true);IB_LAST=a0;}chatPoll();
  var ae=document.activeElement;if(ae&&ae.className==='dc-note'){IB_LAST=d.inbox||[];}else renderInbox(d.inbox);
  drawPcBar(d,now);
  var cs=document.getElementById('cards');cs.textContent='';(d.cards||[]).forEach(function(c){cs.appendChild(card(c,now));});
  var t=d.tasks||{};var cl=document.getElementById('cols');var ae2=document.activeElement;
  if(!(ae2&&ae2.className==='dt-note')){cl.textContent='';
  cl.appendChild(col('wait','대기',t.wait));cl.appendChild(col('doing','진행 중',t.doing));cl.appendChild(col('done','완료 (최근 10)',t.done));cl.appendChild(col('decide','결정 필요',t.decide));}
  document.getElementById('tasksAt').textContent=d.tasks_ts?('갱신 '+kst(d.tasks_ts)+' ('+ago(now-d.tasks_ts)+')'+(d.tasks_pc?', '+d.tasks_pc:'')):'아직 받은 작업목록이 없습니다';
  renderLog(d.log);
}
function renderLog(log){
  LOG_LAST=log||[];var lg=document.getElementById('log');lg.textContent='';
  if(!LOG_LAST.length){lg.appendChild(el('div','ag-logempty','아직 기록이 없습니다. 팀이 일을 시작하면 여기에 쌓입니다.'));return;}
  var hd=el('div','ag-row hd');['시각','팀','구분','일','결과'].forEach(function(x){hd.appendChild(el('span',null,x));});lg.appendChild(hd);
  var shown=LOG_MORE?LOG_LAST:LOG_LAST.slice(0,LOG_SHOW);shown.forEach(function(r){lg.appendChild(logRow(r));});
  if(LOG_LAST.length>LOG_SHOW)lg.appendChild(moreBtn(LOG_MORE,LOG_LAST.length-LOG_SHOW,'기록',function(){LOG_MORE=!LOG_MORE;renderLog(LOG_LAST);if(!LOG_MORE)lg.scrollIntoView({block:'nearest'});}));
}
function msg(s){var m=document.getElementById('msg');m.textContent=s||'';m.style.display=s?'block':'none';}
/* 자동 새로고침: 끝나지 않은 지시가 있으면 15초, 없으면 1분 */
var TIMER=null;
function sched(ms){if(TIMER)clearTimeout(TIMER);TIMER=setTimeout(function(){if(PW)load();},ms);}
function toLogin(){try{sessionStorage.removeItem('dpw');}catch(e){}if(TIMER)clearTimeout(TIMER);document.getElementById('main').style.display='none';document.getElementById('login').style.display='block';if(PW)document.getElementById('err').style.display='block';}
function load(){fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW})}).then(function(r){return r.json();}).then(function(d){
  if(!d.ok&&!d.error){toLogin();return;}
  try{sessionStorage.setItem('dpw',PW);}catch(e){}document.getElementById('login').style.display='none';document.getElementById('main').style.display='block';
  if(!d.ok){msg('자료를 읽지 못했습니다('+d.error+'). 1분 뒤 다시 읽습니다.');sched(60000);return;}
  var open=(d.inbox||[]).some(ibOpen);
  msg('');render(d);document.getElementById('refAt').textContent='마지막 새로고침 '+kst(Date.now())+', '+(open?'15초':'1분')+'마다 자동';
  sched(open?15000:60000);
}).catch(function(){msg('서버에 연결하지 못했습니다. 1분 뒤 다시 읽습니다.');sched(60000);});}
document.getElementById('go').onclick=function(){PW=document.getElementById('pw').value;load();};
document.getElementById('pw').onkeydown=function(e){if(e.key==='Enter'){PW=this.value;load();}};
document.getElementById('refBtn').onclick=function(){if(PW)load();};
/* 지시 보내기 */
var IB_MAX=500,IB_BUSY=false;
var ibT=document.getElementById('ibText'),ibB=document.getElementById('ibSend'),ibC=document.getElementById('ibCount'),ibE=document.getElementById('ibErr');
function ibErr(s){ibE.textContent=s||'';ibE.style.display=s?'block':'none';}
function ibSync(){var left=IB_MAX-ibT.value.length;ibC.textContent='남은 글자 '+left;ibC.className='ib-cnt'+(left<=50?' low':'');ibB.disabled=IB_BUSY||!ibT.value.trim();}
function ibSend(){
  var text=ibT.value.trim();if(IB_BUSY||!text||!PW)return;
  if(text.length>IB_MAX){ibErr(IB_MAX+'자까지 보낼 수 있습니다');return;}
  IB_BUSY=true;ibB.textContent='보내는 중';ibErr('');ibSync();
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'send',text:text})}).then(function(r){return r.json();}).then(function(d){
    IB_BUSY=false;ibB.textContent='보내기';
    if(d&&d.ok){ibT.value='';ibSync();load();return;}
    if(d&&d.error){ibErr('보내지 못했습니다: '+d.error);ibSync();return;}
    ibSync();toLogin();
  }).catch(function(){IB_BUSY=false;ibB.textContent='보내기';ibSync();ibErr('서버에 연결하지 못했습니다. 글은 그대로 두었으니 다시 보내 주세요.');});
}
ibT.oninput=function(){ibSync();if(ibE.style.display!=='none')ibErr('');};
ibT.onkeydown=function(e){if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();ibSend();}};
ibB.onclick=ibSend;
if(/Mac|iPhone|iPad/.test(navigator.platform||''))document.getElementById('ibKey').textContent='Cmd+Enter';
ibSync();
(function(){var s='';try{s=sessionStorage.getItem('dpw')||'';}catch(e){}if(s){PW=s;load();}else document.getElementById('login').style.display='block';})();
</script></body></html>`;
