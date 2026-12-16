/* 올페이스토어 2주 자동 비교(작업목록 [64], 2026-12-16 지시 #39).
   기준: 2026-12-02~12-15(KST) 14일. 기준일 2026-12-16 부터 14일마다(첫 12-30) KST 09:00 크론에서
   지난 14일을 같은 SQL 로 세어 기준값과 "몇 → 몇"으로 메인팀 보고에 한 줄씩 남긴다. SELECT 만. SQL 원본 sites-tools/search/ap-baseline/ */
const DAY = 86400000;
const BASE_START = 1796137200000, BASE_END = 1797346800000; /* 2026-12-02 00:00 ~ 12-16 00:00 KST */
const Q1 = "SELECT COUNT(*) AS views_all, COUNT(DISTINCT COALESCE(ip,'') || '|' || date(ts, '+9 hours')) AS visitors_all, SUM(CASE WHEN source = 'naver' THEN 1 ELSE 0 END) AS views_naver, COUNT(DISTINCT CASE WHEN source = 'naver' THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_naver, SUM(CASE WHEN source = 'daum' THEN 1 ELSE 0 END) AS views_daum, COUNT(DISTINCT CASE WHEN source = 'daum' THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_daum, SUM(CASE WHEN source = 'google' THEN 1 ELSE 0 END) AS views_google, COUNT(DISTINCT CASE WHEN source = 'google' THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_google, SUM(CASE WHEN source = 'bing' OR (source = 'etc' AND lower(COALESCE(ref,'')) LIKE '%bing.com%') THEN 1 ELSE 0 END) AS views_bing, COUNT(DISTINCT CASE WHEN source = 'bing' OR (source = 'etc' AND lower(COALESCE(ref,'')) LIKE '%bing.com%') THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_bing, SUM(CASE WHEN source = 'ai' THEN 1 ELSE 0 END) AS views_ai, COUNT(DISTINCT CASE WHEN source = 'ai' THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_ai, SUM(CASE WHEN COALESCE(source,'') IN ('direct','') AND COALESCE(ref,'') = '' THEN 1 ELSE 0 END) AS views_direct, COUNT(DISTINCT CASE WHEN COALESCE(source,'') IN ('direct','') AND COALESCE(ref,'') = '' THEN ip || '|' || date(ts, '+9 hours') END) AS visitors_direct, SUM(CASE WHEN COALESCE(source,'') IN ('direct','internal') AND COALESCE(ref,'') <> '' THEN 1 ELSE 0 END) AS views_internal FROM events WHERE site = 'allpaystore' AND ts >= strftime('%Y-%m-%dT%H:%M:%fZ', ?1 / 1000.0, 'unixepoch') AND ts < strftime('%Y-%m-%dT%H:%M:%fZ', ?2 / 1000.0, 'unixepoch') AND COALESCE(ip,'') NOT IN ('175.198.190.81','1.214.33.210','121.143.127.135','121.140.73.245') AND COALESCE(ua,'') NOT LIKE '%optest%' AND COALESCE(ua,'') NOT LIKE '%yttest%' AND COALESCE(ua,'') NOT LIKE '%cctest%' AND COALESCE(page,'') NOT LIKE '%cctest%' AND COALESCE(bot,'') = '' AND NOT (type = 'view' AND COALESCE(ua,'') LIKE '%X11; Linux x86_64%Chrome/156.0.0.0%') AND NOT (type = 'view' AND COALESCE(ua,'') LIKE '%Windows NT%' AND (COALESCE(ip,'') LIKE '223.62.225.%' OR COALESCE(ip,'') LIKE '223.62.226.%' OR COALESCE(ip,'') LIKE '223.62.233.%' OR COALESCE(ip,'') LIKE '223.33.161.%' OR (COALESCE(source,'') = 'youtube' AND COALESCE(ref,'') = ''))) AND type = 'view'";
const Q2 = "SELECT SUM(CASE WHEN e.type = 'tel' THEN 1 ELSE 0 END) AS tel_clicks, SUM(CASE WHEN e.type = 'sms' THEN 1 ELSE 0 END) AS sms_clicks, SUM(CASE WHEN e.type = 'contact' THEN 1 ELSE 0 END) AS form_submits, SUM(CASE WHEN NOT EXISTS (SELECT 1 FROM events p WHERE p.site = e.site AND COALESCE(e.ip,'') <> '' AND p.ip = e.ip AND p.type IN ('tel','sms','contact') AND COALESCE(p.bot,'') = '' AND p.ts < e.ts AND p.ts >= strftime('%Y-%m-%dT%H:%M:%fZ', e.ts, '-30 minutes')) THEN 1 ELSE 0 END) AS inquiries_30m FROM events e WHERE e.site = 'allpaystore' AND e.ts >= strftime('%Y-%m-%dT%H:%M:%fZ', ?1 / 1000.0, 'unixepoch') AND e.ts < strftime('%Y-%m-%dT%H:%M:%fZ', ?2 / 1000.0, 'unixepoch') AND COALESCE(e.ip,'') NOT IN ('175.198.190.81','1.214.33.210','121.143.127.135','121.140.73.245') AND COALESCE(e.ua,'') NOT LIKE '%optest%' AND COALESCE(e.ua,'') NOT LIKE '%yttest%' AND COALESCE(e.ua,'') NOT LIKE '%cctest%' AND COALESCE(e.page,'') NOT LIKE '%cctest%' AND COALESCE(e.bot,'') = '' AND NOT (e.type = 'view' AND COALESCE(e.ua,'') LIKE '%X11; Linux x86_64%Chrome/156.0.0.0%') AND NOT (e.type = 'view' AND COALESCE(e.ua,'') LIKE '%Windows NT%' AND (COALESCE(e.ip,'') LIKE '223.62.225.%' OR COALESCE(e.ip,'') LIKE '223.62.226.%' OR COALESCE(e.ip,'') LIKE '223.62.233.%' OR COALESCE(e.ip,'') LIKE '223.33.161.%' OR (COALESCE(e.source,'') = 'youtube' AND COALESCE(e.ref,'') = ''))) AND e.type IN ('tel','sms','contact')";
const Q3 = "SELECT SUM(CASE WHEN prev LIKE '%올페이스토어%' THEN 1 ELSE 0 END) AS calls8282_allpaystore, COUNT(*) AS calls8282_all, MIN(ts) AS first_call_in_range FROM calls WHERE ts >= strftime('%Y-%m-%dT%H:%M:%fZ', ?1 / 1000.0, 'unixepoch') AND ts < strftime('%Y-%m-%dT%H:%M:%fZ', ?2 / 1000.0, 'unixepoch') AND COALESCE(test,0) = 0 AND COALESCE(dup,0) = 0";
const Q4 = "SELECT eng, SUM(impr) AS impr, SUM(clicks) AS clicks, COUNT(*) AS days_with_data, MIN(day) AS first_day, MAX(day) AS last_day FROM search_daily WHERE site = 'allpaystore' AND eng IN ('g','b') AND day >= date(?1 / 1000, 'unixepoch', '+9 hours') AND day < date(?2 / 1000, 'unixepoch', '+9 hours') GROUP BY eng";
const Q5 = "SELECT eng, COUNT(*) AS days, SUM(hit) AS hit_sum, SUM(n) AS n_sum, (SELECT s.hit || '/' || s.n || ' (' || s.day || ')' FROM search_idx s WHERE s.site = 'allpaystore' AND s.eng = x.eng AND s.day >= date(?1 / 1000, 'unixepoch', '+9 hours') AND s.day < date(?2 / 1000, 'unixepoch', '+9 hours') ORDER BY s.day DESC LIMIT 1) AS latest, MAX(sitemap) AS sitemap_urls FROM search_idx x WHERE site = 'allpaystore' AND eng IN ('d','n') AND day >= date(?1 / 1000, 'unixepoch', '+9 hours') AND day < date(?2 / 1000, 'unixepoch', '+9 hours') GROUP BY eng";
/* 프라임페이 2주 자동 비교(작업목록 [99], 2026-12-16) — 올페이 SQL 을 사이트만 바꿔 쓴다. 차이 3가지: 사무실 컴 IP 211.54.64.179 추가 제외,
   UA 에 Collector 가 든 수집기(12-04 BizFinderCollector) 제외, 페이지 종류별 방문(Q6). 원본·기준값 sites-tools/search/pp-baseline/README.md */
const PP_SITE = (s) => s.replace(/'allpaystore'/g, "'primepaykorea'").replace(/올페이스토어/g, '프라임페이코리아')
  .replace("'121.140.73.245')", "'121.140.73.245','211.54.64.179')")
  .replace(/COALESCE\((e\.)?page,''\) NOT LIKE '%cctest%'/, (m, p) => m + " AND COALESCE(" + (p || '') + "ua,'') NOT LIKE '%Collector%'");
const PP_N = "(length(page) - length(replace(page,'/','')))";
const PP_Q1 = PP_SITE(Q1);
const PP_Q6 = "SELECT SUM(CASE WHEN COALESCE(page,'') IN ('/','') THEN 1 ELSE 0 END) AS pv_home, SUM(CASE WHEN page NOT LIKE '/post/%' AND " + PP_N + " = 2 AND page LIKE '%/' THEN 1 ELSE 0 END) AS pv_equip, SUM(CASE WHEN page NOT LIKE '/post/%' AND " + PP_N + " >= 3 THEN 1 ELSE 0 END) AS pv_area, SUM(CASE WHEN page LIKE '/post/%' THEN 1 ELSE 0 END) AS pv_post" + PP_Q1.slice(PP_Q1.indexOf(' FROM events WHERE'));
const AP = { name: '올페이스토어', base: '12/2~12/15', q: [Q1, Q2, Q3, Q4, Q5] };
const PP = { name: '프라임페이코리아', base: '12/2~12/15', q: [PP_Q1, PP_SITE(Q2), PP_SITE(Q3), PP_SITE(Q4), PP_SITE(Q5), PP_Q6] };

async function measure(env, s, e, S) {
  S = S || AP;
  const one = async (sql) => { const r = await env.DB.prepare(sql).bind(s, e).all(); return (r && r.results) || []; };
  const [a, b, c, d, f, h] = await Promise.all(S.q.map(one).concat(S.q[5] ? [] : [Promise.resolve([])]));
  const v = a[0] || {}, k = b[0] || {}, t = c[0] || {}, pg = (h && h[0]) || {};
  const g = d.find(x => x.eng === 'g') || {}, bi = d.find(x => x.eng === 'b') || {}, dm = f.find(x => x.eng === 'd') || {};
  return {
    visitors: v.visitors_all || 0, ai: v.visitors_ai || 0, naver: v.visitors_naver || 0, daum: v.visitors_daum || 0,
    google: v.visitors_google || 0, bing: v.visitors_bing || 0,
    tel: k.tel_clicks || 0, sms: k.sms_clicks || 0, inq: k.inquiries_30m || 0, call: t.calls8282_allpaystore || 0,
    home: pg.pv_home || 0, equip: pg.pv_equip || 0, area: pg.pv_area || 0, post: pg.pv_post || 0,
    gImpr: g.impr || 0, bImpr: bi.impr || 0, clicks: (g.clicks || 0) + (bi.clicks || 0),
    daumIdx: (dm.hit_sum || 0) + '/' + (dm.n_sum || 0)
  };
}
function arrow(a, b) { return a === b ? a + '→' + b : a + '→' + b + (b > a ? ' ↑' : ' ↓'); }
export function apCompareDue(nowMs) {
  const kstMid = Math.floor((nowMs + 9 * 3600000) / DAY) * DAY - 9 * 3600000; /* 오늘 00:00 KST */
  const n = Math.round((kstMid - BASE_END) / DAY);
  return n >= 14 && n % 14 === 0 ? kstMid : 0;
}
export async function apCompare(env, nowMs, force, S) {
  S = S || AP;
  const end = force ? Math.floor((nowMs + 9 * 3600000) / DAY) * DAY - 9 * 3600000 : apCompareDue(nowMs);
  if (!end) return null;
  const start = end - 14 * DAY;
  const [b, n] = await Promise.all([measure(env, BASE_START, BASE_END, S), measure(env, start, end, S)]);
  const md = (ms) => { const d = new Date(ms + 9 * 3600000); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
  const text = '[자동 비교] ' + S.name + ' 2주(' + md(start) + '~' + md(end - DAY) + ') vs 기준(' + S.base + ')\n' +
    '- 사람 방문자 ' + arrow(b.visitors, n.visitors) + ' (AI ' + arrow(b.ai, n.ai) + ', 네이버 ' + arrow(b.naver, n.naver) + ', 다음 ' + arrow(b.daum, n.daum) + ', 구글 ' + arrow(b.google, n.google) + ', 빙 ' + arrow(b.bing, n.bing) + ')\n' +
    '- 연락: 문의 ' + arrow(b.inq, n.inq) + '건 (전화 버튼 ' + arrow(b.tel, n.tel) + ', 문자 ' + arrow(b.sms, n.sms) + '), 8282 연결 ' + arrow(b.call, n.call) + '\n' +
    '- 검색 노출: 구글 ' + arrow(b.gImpr, n.gImpr) + ', 빙 ' + arrow(b.bImpr, n.bImpr) + ', 클릭 ' + arrow(b.clicks, n.clicks) + ' · 다음 색인 표본 ' + b.daumIdx + '→' + n.daumIdx + '(참고)' +
    (S.q[5] ? '\n- 본 쪽(조회 수): 홈 ' + arrow(b.home, n.home) + ', 장비 안내 ' + arrow(b.equip, n.equip) + ', 동네 ' + arrow(b.area, n.area) + ', 글 ' + arrow(b.post, n.post) : '');
  return { text: text, base: b, now: n };
}
export function ppCompare(env, nowMs, force) { return apCompare(env, nowMs, force, PP); }
