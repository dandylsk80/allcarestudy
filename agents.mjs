/* ===================== 담당 기록 (/dashboard/agents) =====================
   Claude Code 훅(두 컴퓨터)이 담당 시작·끝, 메인 작업 끝, 작업목록 변경을 /api/agentlog 로 보낸다.
   - 보내는 것: 담당 이름·일 제목(100자)·시작/끝 시각·걸린 시간·결과 한 줄·작업목록 제목/상태뿐. 코드·파일 내용·키는 받지 않는다.
   - 받는 쪽 키: 시크릿 AGENTLOG_KEY_HOME(집 컴)·AGENTLOG_KEY_OFFICE(사무실 컴). 어느 키로 왔는지로 컴퓨터를 정한다(본문의 컴퓨터 값은 믿지 않음).
   - 저장: D1 agent_log(기록 한 줄씩)·agent_tasks(작업목록 마지막 모습 1행). 기록은 최근 3,000줄만 남긴다.
   - 화면 데이터: POST /api/agents {pw} — 대시보드와 같은 비밀번호(DASH_PW). */

export const AGENT_LIST = [
  ['main', '메인'], ['planner', '기획'], ['analyst', '분석'],
  ['design', '디자인'], ['marketing', '마케팅'], ['scout', '스킬 추천']
];
const PC_LABEL = { home: '집 컴', office: '사무실 컴' };
const KEEP_ROWS = 3000;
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
    out[k] = arr.slice(0, k === 'done' ? 10 : 40).map(function (x) { return { n: clean(x && x.n, 12), title: clean(x && x.title, 100) }; });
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
  if (raw.length > 30000) return J({ ok: false, error: 'too big' }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return J({ ok: false, error: 'json' }, 400); }
  const now = Date.now();
  const test = b.test ? 1 : 0;
  if (b.ev === 'tasks') {
    const t = cleanTasks(b.tasks || {});
    await env.DB.prepare('INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc, test = excluded.test')
      .bind('list', JSON.stringify(t), now, pc, test).run();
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

export async function agentsData(env) {
  const now = Date.now();
  const rs = await env.DB.prepare('SELECT id, ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test FROM agent_log ORDER BY ts DESC, id DESC LIMIT 400').all();
  const rows = (rs && rs.results) || [];
  const cards = AGENT_LIST.map(function (a) {
    const mine = rows.filter(function (r) { return r.agent === a[0]; });
    const last = mine[0] || null;
    let working = false, doing = null;
    /* 끝 기록이 없는 가장 최근 시작 = 지금 하는 일 */
    const ended = {};
    for (const r of mine) {
      const id = r.aid || ('#' + r.id);
      if (r.ev === 'end') { ended[id] = 1; continue; }
      if (r.ev === 'start' && !ended[id] && now - r.ts < WORKING_MAX_MS) { working = true; doing = r; break; }
    }
    let lastTitle = '';
    for (const r of mine) { if (r.title) { lastTitle = r.title; break; } }
    return {
      agent: a[0], label: a[1], working: working,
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
  return { ok: true, now: now, cards: cards, tasks: tasks, tasks_ts: tasksTs, tasks_pc: tasksPc, log: log };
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
      return J(await agentsData(env));
    } catch (e) { return J({ ok: false, error: 'server' }); }
  }
  if (path === '/dashboard/agents' || path === '/dashboard/agents/') {
    return new Response(AGENTS_PAGE_HTML, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } });
  }
  return null;
}

/* 화면 — 디자인 담당이 채운다. 비밀번호는 대시보드 로그인 때 sessionStorage(dpw)에 남긴 것을 쓰고, 없으면 로그인 칸.
   데이터: POST /api/agents {pw} → { ok, now, cards[6]{agent,label,working,title,result,since,last_ts,pc,test},
     tasks{wait,doing,decide,done:[{n,title}]}, tasks_ts, tasks_pc, log[50]{ts,agent,label,ev(start|end),title,result,dur_ms,pc,test} }
   1분마다 자동 새로고침. 시각은 KST 로 보여 준다(ts 는 밀리초 UTC). */
export const AGENTS_PAGE_HTML = String.raw`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>담당</title>
<style>*{box-sizing:border-box;margin:0;padding:0}
body{font-family:-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;background:#f1f5f9;color:#1e293b;padding:16px;line-height:1.5}
.login{max-width:340px;margin:80px auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;box-shadow:0 4px 20px rgba(0,0,0,.06)}
.login h1{font-size:18px;margin-bottom:18px;text-align:center;color:#0f172a}
.login input{width:100%;padding:12px;border-radius:10px;border:1px solid #cbd5e1;background:#f8fafc;color:#0f172a;font-size:16px;margin-bottom:12px}
.login button{width:100%;padding:12px;border-radius:10px;border:0;background:#4338ca;color:#fff;font-size:15px;font-weight:700;cursor:pointer}
.login .err{color:#dc2626;font-size:12px;text-align:center;margin-top:10px}
.ag-wrap{max-width:1180px;margin:0 auto}
.ag-top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px 12px;padding:14px 0 18px}
.ag-top h1{font-size:20px;color:#0f172a}
.ag-top h1 a{font-size:13px;color:#2563eb;text-decoration:none;margin-right:10px;font-weight:600}
.ag-ref{display:flex;align-items:center;gap:8px;font-size:12px;color:#64748b}
.ag-ref button{background:#fff;border:1px solid #e2e8f0;color:#334155;padding:7px 12px;border-radius:8px;cursor:pointer;font-size:12px;font-weight:700}
.ag-ref button:hover{border-color:#4338ca;color:#4338ca}
.ag-msg{background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:13px;padding:10px 12px;border-radius:10px;margin-bottom:12px}
.ag-sec{margin-bottom:22px}
.ag-sec h2{font-size:15px;color:#0f172a;margin:0 2px 10px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.ag-sec h2 small{font-size:12px;color:#64748b;font-weight:400}
/* 담당 카드 */
.ag-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.ag-card{background:#fff;border:1px solid #e2e8f0;border-left:4px solid #cbd5e1;border-radius:12px;padding:14px 14px 12px;min-width:0;display:flex;flex-direction:column;gap:8px}
.ag-card.on{border-color:#bbf7d0;border-left-color:#16a34a;background:#fbfefc;box-shadow:0 2px 10px rgba(22,163,74,.08)}
.ag-head{display:flex;align-items:center;gap:9px;min-width:0}
.ag-av{flex:0 0 auto;width:30px;height:30px;border-radius:50%;color:#fff;font-size:13px;font-weight:800;display:flex;align-items:center;justify-content:center}
.ag-name{font-size:15px;font-weight:800;color:#0f172a;min-width:0}
.ag-test{display:inline-block;font-size:10px;font-weight:700;color:#92400e;background:#fef3c7;border:1px solid #fde68a;border-radius:5px;padding:0 5px;margin-left:5px;vertical-align:2px;line-height:16px}
.ag-st{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px}
.ag-badge{display:inline-flex;align-items:center;gap:5px;font-weight:700;border-radius:999px;padding:2px 9px;line-height:18px}
.ag-badge.on{background:#dcfce7;color:#15803d}
.ag-badge.off{background:#f1f5f9;color:#64748b}
.ag-dot{width:7px;height:7px;border-radius:50%;background:currentColor}
.ag-badge.on .ag-dot{animation:agp 1.6s ease-in-out infinite}
@keyframes agp{0%,100%{opacity:1}50%{opacity:.25}}
@media(prefers-reduced-motion:reduce){.ag-badge.on .ag-dot{animation:none}}
.ag-el{color:#15803d;font-weight:700}
.ag-k{font-size:11px;color:#94a3b8;margin-bottom:1px}
.ag-title{font-size:14px;color:#1e293b;font-weight:600;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ag-card.off .ag-title{color:#475569;font-weight:500}
.ag-res{font-size:12px;color:#64748b;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ag-none{font-size:13px;color:#94a3b8}
.ag-foot{margin-top:auto;padding-top:8px;border-top:1px dashed #e2e8f0;font-size:12px;color:#64748b;display:flex;justify-content:space-between;gap:4px 8px;flex-wrap:wrap}
.ag-foot b{color:#334155;font-weight:700}
/* 작업목록 */
.ag-cols{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.ag-col{background:#fff;border:1px solid #e2e8f0;border-radius:12px;min-width:0;overflow:hidden}
.ag-col h3{font-size:13px;font-weight:800;padding:10px 12px;display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid #eef2f7;background:#f8fafc;color:#334155}
.ag-col h3 span{font-size:12px;border-radius:999px;padding:0 8px;line-height:20px;background:#e2e8f0;color:#334155}
.ag-col.doing h3{background:#eff6ff;color:#1d4ed8}.ag-col.doing h3 span{background:#dbeafe;color:#1d4ed8}
.ag-col.done h3{background:#f0fdf4;color:#15803d}.ag-col.done h3 span{background:#dcfce7;color:#15803d}
.ag-col.decide{border-color:#fde68a}
.ag-col.decide h3{background:#fffbeb;color:#b45309}.ag-col.decide h3 span{background:#fef3c7;color:#b45309}
.ag-col ul{list-style:none;max-height:340px;overflow-y:auto}
.ag-col li{padding:8px 12px;border-bottom:1px solid #f1f5f9;font-size:13px;color:#1e293b;overflow-wrap:anywhere;display:flex;gap:7px;align-items:baseline}
.ag-col li:last-child{border-bottom:0}
.ag-n{flex:0 0 auto;font-size:11px;font-weight:800;color:#475569;background:#f1f5f9;border-radius:5px;padding:0 5px;line-height:18px}
.ag-col.done li{color:#64748b}
.ag-col .ag-empty{color:#94a3b8;font-size:12px;display:block}
.ag-tfoot{font-size:12px;color:#64748b;margin:8px 2px 0}
/* 최근 기록 */
.ag-log{background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden}
.ag-row{display:grid;grid-template-columns:96px 92px 58px minmax(0,1.4fr) minmax(0,1fr);gap:10px;align-items:baseline;padding:9px 14px;border-bottom:1px solid #f1f5f9;font-size:13px}
.ag-row:last-child{border-bottom:0}
.ag-row.hd{background:#f8fafc;color:#475569;font-size:12px;font-weight:700;border-bottom:1px solid #e2e8f0}
.ag-t{color:#64748b;font-variant-numeric:tabular-nums;white-space:nowrap}
.ag-who{font-weight:700;display:flex;align-items:center;gap:6px;white-space:nowrap;min-width:0}
.ag-who i{flex:0 0 auto;width:8px;height:8px;border-radius:50%;display:inline-block}
.ag-ev{font-size:11px;font-weight:700;border-radius:5px;padding:0 6px;line-height:18px;justify-self:start;white-space:nowrap}
.ag-ev.s{background:#eff6ff;color:#1d4ed8}
.ag-ev.e{background:#f0fdf4;color:#15803d}
.ag-lt{color:#1e293b;overflow-wrap:anywhere}
.ag-lr{color:#475569;overflow-wrap:anywhere}
.ag-lr .ag-dur{color:#0f172a;font-weight:700;white-space:nowrap;margin-right:6px}
.ag-row.test{background:#fffdf5}
.ag-logempty{padding:18px 14px;font-size:13px;color:#94a3b8}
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
.ag-row .ag-t{grid-area:t;font-size:12px}.ag-row .ag-who{grid-area:who}.ag-row .ag-ev{grid-area:ev;justify-self:end}
.ag-row .ag-lt{grid-area:lt}.ag-row .ag-lr{grid-area:lr;font-size:12px}
.ag-row .ag-lr:empty{display:none}
}
</style></head><body>
<div id="login" class="login" style="display:none">
  <h1>담당</h1>
  <input id="pw" type="password" placeholder="대시보드 비밀번호">
  <button id="go">보기</button>
  <p id="err" class="err" style="display:none">비밀번호가 맞지 않습니다</p>
</div>
<div id="main" class="ag-wrap" style="display:none">
  <div class="ag-top">
    <h1><a href="/dashboard">← 대시보드</a>담당</h1>
    <div class="ag-ref"><span id="refAt"></span><button id="refBtn" type="button">지금 새로고침</button></div>
  </div>
  <div id="msg" class="ag-msg" style="display:none"></div>
  <section class="ag-sec"><h2>담당 <small>지금 누가 무엇을 하고 있는지</small></h2><div id="cards" class="ag-cards"></div></section>
  <section class="ag-sec"><h2>작업목록 <small id="tasksAt"></small></h2><div id="cols" class="ag-cols"></div></section>
  <section class="ag-sec"><h2>최근 기록 <small>새 기록이 위, 최근 50줄</small></h2><div id="log" class="ag-log"></div></section>
</div>
<script>
var PW='';
var COLORS={main:'#334155',planner:'#7c3aed',analyst:'#0e7490',design:'#be185d',marketing:'#c2410c',scout:'#4d7c0f'};
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=String(x);return e;}
function p2(n){return (n<10?'0':'')+n;}
function kst(ts){if(!ts)return '';var d=new Date(Number(ts)+9*3600000);return (d.getUTCMonth()+1)+'/'+d.getUTCDate()+' '+p2(d.getUTCHours())+':'+p2(d.getUTCMinutes());}
function ago(ms){if(ms<0)ms=0;var m=Math.floor(ms/60000);if(m<1)return '방금';if(m<60)return m+'분 전';var h=Math.floor(m/60);if(h<24)return h+'시간 전';return Math.floor(h/24)+'일 전';}
function span(ms){var m=Math.floor(ms/60000);if(m<1)return '';var h=Math.floor(m/60);if(!h)return m+'분';return h+'시간'+(m%60?' '+(m%60)+'분':'');}
function dur(ms){ms=Number(ms);if(!(ms>0))return '';var s=Math.round(ms/1000);if(s<60)return s+'초';var m=Math.floor(s/60);s=s%60;if(m<60)return m+'분'+(s?' '+s+'초':'');var h=Math.floor(m/60);m=m%60;return h+'시간'+(m?' '+m+'분':'');}
function color(a){return COLORS[a]||'#64748b';}
function testTag(){return el('span','ag-test','시험');}
function card(c,now){
  var w=el('div','ag-card '+(c.working?'on':'off'));
  var h=el('div','ag-head');var av=el('span','ag-av',(c.label||c.agent||'?').charAt(0));av.style.background=color(c.agent);h.appendChild(av);
  var nm=el('span','ag-name',c.label||c.agent);if(c.test)nm.appendChild(testTag());h.appendChild(nm);w.appendChild(h);
  var st=el('div','ag-st');var b=el('span','ag-badge '+(c.working?'on':'off'));b.appendChild(el('i','ag-dot'));b.appendChild(document.createTextNode(c.working?'일하는 중':'쉬는 중'));st.appendChild(b);
  if(c.working&&c.since){var sp=span(now-c.since);st.appendChild(el('span','ag-el',sp?sp+'째':'방금 시작'));}
  w.appendChild(st);
  if(!c.last_ts&&!c.title){w.appendChild(el('div','ag-none','아직 기록이 없습니다'));return w;}
  var bx=el('div');bx.appendChild(el('div','ag-k',c.working?'하고 있는 일':'마지막 일'));bx.appendChild(el('div','ag-title',c.title||'(제목 없음)'));w.appendChild(bx);
  if(!c.working&&c.result)w.appendChild(el('div','ag-res','결과: '+c.result));
  var f=el('div','ag-foot');var t=el('span');t.appendChild(el('b',null,ago(now-c.last_ts)));t.appendChild(document.createTextNode(' '+kst(c.last_ts)));f.appendChild(t);
  if(c.pc)f.appendChild(el('span',null,c.pc));w.appendChild(f);
  return w;
}
function col(key,name,arr){
  var w=el('div','ag-col '+key);var h=el('h3',null,name);h.appendChild(el('span',null,(arr||[]).length+'건'));w.appendChild(h);
  var ul=el('ul');
  if(!arr||!arr.length){var li=el('li');li.appendChild(el('span','ag-empty','없음'));ul.appendChild(li);}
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
function render(d){
  var now=Number(d.now)||Date.now();
  var cs=document.getElementById('cards');cs.textContent='';(d.cards||[]).forEach(function(c){cs.appendChild(card(c,now));});
  var t=d.tasks||{};var cl=document.getElementById('cols');cl.textContent='';
  cl.appendChild(col('wait','대기',t.wait));cl.appendChild(col('doing','진행 중',t.doing));cl.appendChild(col('done','완료 (최근 10)',t.done));cl.appendChild(col('decide','결정 필요',t.decide));
  document.getElementById('tasksAt').textContent=d.tasks_ts?('갱신 '+kst(d.tasks_ts)+' ('+ago(now-d.tasks_ts)+')'+(d.tasks_pc?', '+d.tasks_pc:'')):'아직 받은 작업목록이 없습니다';
  var lg=document.getElementById('log');lg.textContent='';var log=d.log||[];
  if(!log.length){lg.appendChild(el('div','ag-logempty','아직 기록이 없습니다. 담당이 일을 시작하면 여기에 쌓입니다.'));}
  else{var hd=el('div','ag-row hd');['시각','담당','구분','일','결과'].forEach(function(x){hd.appendChild(el('span',null,x));});lg.appendChild(hd);log.forEach(function(r){lg.appendChild(logRow(r));});}
}
function msg(s){var m=document.getElementById('msg');m.textContent=s||'';m.style.display=s?'block':'none';}
function load(){fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW})}).then(function(r){return r.json();}).then(function(d){
  if(!d.ok&&!d.error){try{sessionStorage.removeItem('dpw');}catch(e){}document.getElementById('main').style.display='none';document.getElementById('login').style.display='block';if(PW)document.getElementById('err').style.display='block';return;}
  try{sessionStorage.setItem('dpw',PW);}catch(e){}document.getElementById('login').style.display='none';document.getElementById('main').style.display='block';
  if(!d.ok){msg('자료를 읽지 못했습니다('+d.error+'). 1분 뒤 다시 읽습니다.');return;}
  msg('');render(d);document.getElementById('refAt').textContent='마지막 새로고침 '+kst(Date.now())+', 1분마다 자동';
}).catch(function(){msg('서버에 연결하지 못했습니다. 1분 뒤 다시 읽습니다.');});}
document.getElementById('go').onclick=function(){PW=document.getElementById('pw').value;load();};
document.getElementById('pw').onkeydown=function(e){if(e.key==='Enter'){PW=this.value;load();}};
document.getElementById('refBtn').onclick=function(){if(PW)load();};
setInterval(function(){if(PW)load();},60000);
(function(){var s='';try{s=sessionStorage.getItem('dpw')||'';}catch(e){}if(s){PW=s;load();}else document.getElementById('login').style.display='block';})();
</script></body></html>`;
