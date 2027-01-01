import { COMPANY_ICON_PNG } from './company-icons.mjs';
import { TEAM_PHOTOS } from './team-photos.mjs';
/* ===================== 나의 회사 (/dashboard/company, 옛 /dashboard/agents 는 301) =====================
   2026-12-15 지시 #2: 탭 이름 "담당"→"나의 회사", 주소 변경, 홈 화면 추가(manifest·아이콘 180/192/512).
   Claude Code 훅(두 컴퓨터)이 담당 시작·끝, 본부팀 작업 끝, 작업목록 변경을 /api/agentlog 로 보낸다.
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

/* [128] 본부팀 2개: 키 'main' 은 그대로 두고 이름만 본부1팀(사진 tphoto-main·색·옛 기록이 'main' 키에 묶여 있음), 본부2팀 키 'bonbu2' */
export const AGENT_LIST = [
  ['main', '본부1팀'], ['bonbu2', '본부2팀'], ['planner', '기획팀'], ['analyst', '분석팀'],
  ['design', '디자인팀'], ['marketing', '마케팅팀'], ['scout', '스킬팀'], ['qa', '검수팀'], ['secretary', '비서실장']
];
const PC_LABEL = { home: '집 컴', office: '사무실 컴' };
export const INBOX_STATUS = { sent: '대기', taken: '받음', wait: '대기(앞 일 뒤)', answered: '답함', doing: '진행 중', done: '끝', decide: '결정 필요', cancel: '취소', stop: '멈춤', moved: '옮김' }; /* [132] stop·moved 는 스위치(items-on)가 켜진 뒤에만 생긴다 */
const CHAT_MAX_TEXT = 500, CHAT_KEEP = 2000;
const FILE_MAX_B64 = 1900000; /* 결정 시안 사진 한 장(base64) 최대 — D1 한 칸 2MB 아래 */
/* [163] 지시에 붙이는 사진: 한 지시 4장까지, 한 장은 결정 시안과 같은 한도(FILE_MAX_B64). 화면이 긴 변 1600px·JPEG 로 줄여 1.4MB 아래로 올린다.
   먼저 op 'upimg' 로 한 장씩 올리면 agent_file.inbox_id = -1(아직 지시 없음)로 두고, op 'send' 의 files 로 지시에 묶는다(inbox_id = 지시 번호, agent_inbox.att = 번호 목록 JSON).
   하루 넘게 안 묶인 사진은 다음 올리기 때 지운다. 채널은 ev 'inbox-file' 로 한 장씩 받아 로컬 파일로 둔다 */
const INBOX_IMG_MAX = 4, IMG_PENDING = -1, IMG_PENDING_HOUR_MAX = 40;
function attOf(s) { let a = []; try { a = JSON.parse(s || '[]'); } catch (e) { a = []; } return (Array.isArray(a) ? a : []).map(num).filter(Boolean).slice(0, INBOX_IMG_MAX); }
/* base64 앞머리로 실제 형식 확인(이름표만 바꾼 파일 막기) */
function imgHeadOk(mime, data) {
  let h = ''; try { h = atob(String(data).slice(0, 16)); } catch (e) { return false; }
  return mime === 'image/jpeg' ? h.charCodeAt(0) === 0xff && h.charCodeAt(1) === 0xd8 : mime === 'image/png' ? h.slice(1, 4) === 'PNG' : mime === 'image/webp' ? h.slice(0, 4) === 'RIFF' && h.slice(8, 12) === 'WEBP' : false;
}
const TPHOTO_MAX_B64 = 400000; /* 팀 사진 한 장(base64) 최대 — 지시 #67 화질. 원본 약 290KB 까지 */
/* [137] 팀 카드 영상(mp4, 사장님이 자르고 반복 처리한 것 그대로) — D1 한 칸 2MB 아래라 원본 약 1.4MB 까지. 올리기는 sites-tools/agentlog/team-video.mjs */
const TVIDEO_MAX_B64 = 1900000;
/* [137] 팀 카드 목소리(유튜브와 같은 SunHi). 글자 200자까지, 무료 등급 60초 20회라 서버는 60초 15회까지만 부른다(같은 글은 캐시) */
const TTS_MAX = 200, TTS_RL_N = 15, TTS_RL_MS = 60000;
/* [162] 팀마다 다른 목소리(대표님 "담당 목소리가 다 똑같아"). 팀 사진이 모두 20~30대 여성이라 한국어 여성 목소리 셋(선히·지민·유진)에
   빠르기(r)·높낮이(p)를 달리해 9팀이 겹치지 않게. 서현(어린이)·순복(어르신)은 사진과 안 맞아 뺌. HD 목소리는 무료 한도 밖이라 안 씀.
   표에 없는 팀은 본부1팀 목소리. 서버 캐시 열쇠에 목소리·빠르기·높낮이를 넣어 예전(모두 선히) 캐시와 섞이지 않는다 */
/* 2026-12-20 [169] 대표님 "말을 20~25% 빠르게, 팀마다 다른 여자 목소리". 한국어 여성 목소리 다섯(선히·지민·서현·유진·순복)을 다 쓰고
   9팀은 높낮이로 가른다. 팀마다 후보 3개(빠르기는 모두 +20~25%) — 첫 후보가 기본값. 본부1팀·본부2팀·비서실장은 첫 후보 목소리가 서로 다르다.
   고른 값은 agent_tasks 'tts-pick' {팀:{v,r,p}} 에 있고 기본값보다 먼저 쓰인다. 고르는 창은 [241] 에서 없앰(op 'tts-pick' 은 남김) */
const TV_SUN = 'ko-KR-SunHiNeural', TV_JI = 'ko-KR-JiMinNeural', TV_SEO = 'ko-KR-SeoHyeonNeural', TV_YU = 'ko-KR-YuJinNeural', TV_SOON = 'ko-KR-SoonBokNeural';
/* 2026-12-21 [182] 대표님 "목소리가 너무 기계 같아, 대화하듯 자연스럽게". 기계 같은 원인은 한국어 목소리가 문장마다 0.9초 넘게 쉬는 것(+예전 강제 0.25초),
   높낮이 ±20% 크게 바꾼 것, 빠른 속도. → 다국어(Multilingual) 목소리(같은 일반 요금, 한국어로 말하고 문장 사이 쉼 0.4~0.5초, 원래 높이가 서로 달라 팀이 갈림)를 쓰고,
   한국어 목소리 5개도 후보에 섞어 둠([206] 부터는 5팀에 1개씩, 외국 목소리 발음이 어색하면 바로 고르게, 쉼 0.35초 고정 — ttsSsml).
   높낮이는 모두 ±8% 안, 빠르기 +5~+12%. 팀 안 후보끼리 반음 2.5개 이상, 첫 후보(기본값) 9개는 서로 다른 목소리. HD 목소리는 요금이 더 들어 안 씀 */
const ML_AVA = 'en-US-AvaMultilingualNeural', ML_EMMA = 'en-US-EmmaMultilingualNeural', ML_JENNY = 'en-US-JennyMultilingualNeural',
  ML_EVE = 'en-US-EvelynMultilingualNeural', ML_PHO = 'en-US-PhoebeMultilingualNeural', ML_SER = 'en-US-SerenaMultilingualNeural',
  ML_CORA = 'en-US-CoraMultilingualNeural', ML_LOLA = 'en-US-LolaMultilingualNeural', ML_AMA = 'en-US-AmandaMultilingualNeural',
  ML_SERA = 'de-DE-SeraphinaMultilingualNeural', ML_VIV = 'fr-FR-VivienneMultilingualNeural', ML_ISA = 'it-IT-IsabellaMultilingualNeural',
  ML_XX = 'zh-CN-XiaoxiaoMultilingualNeural', ML_XC = 'zh-CN-XiaochenMultilingualNeural',
  /* 2026-12-22 [206] 같은 요금의 어른 여자 목소리를 모두(27개) 쓰려고 8개 추가. 샤오솽·샤오유는 아이 목소리, Turbo 둘은 요금을 확인 못 해 뺌 */
  ML_ADA = 'en-GB-AdaMultilingualNeural', ML_NAN = 'en-US-NancyMultilingualNeural', ML_ARA = 'es-ES-ArabellaMultilingualNeural',
  ML_ISI = 'es-ES-IsidoraMultilingualNeural', ML_XIM = 'es-ES-XimenaMultilingualNeural', ML_DAL = 'es-MX-DaliaMultilingualNeural',
  ML_THA = 'pt-BR-ThalitaMultilingualNeural', ML_XY = 'zh-CN-XiaoyuMultilingualNeural';
/* 서버 값 검사(ttsVoOk)는 이 목록에 있는 목소리만 통과 — 목소리를 새로 쓰면 여기·이름·높이 표에 같이 넣는다 */
/* [209] 외국 목소리는 더 이상 받지 않음(옛 화면에서 눌러도 한국어 목소리만) */
export const TTS_VOICE_OK = [TV_SUN, TV_JI, TV_SEO, TV_YU, TV_SOON];  /* [209] 아래 구글 14개는 TTS_G_VOICES 정의 뒤에 더한다 */
export const TTS_VOICE_NAME = { [TV_SUN]: '선히', [TV_JI]: '지민', [TV_SEO]: '서현', [TV_YU]: '유진', [TV_SOON]: '순복',
  [ML_AVA]: '에바', [ML_EMMA]: '엠마', [ML_JENNY]: '제니', [ML_EVE]: '에블린', [ML_PHO]: '피비', [ML_SER]: '세레나', [ML_CORA]: '코라',
  [ML_LOLA]: '롤라', [ML_AMA]: '아만다', [ML_SERA]: '세라피나', [ML_VIV]: '비비안', [ML_ISA]: '이사벨라', [ML_XX]: '샤오샤오', [ML_XC]: '샤오천',
  [ML_ADA]: '에이다', [ML_NAN]: '낸시', [ML_ARA]: '아라벨라', [ML_ISI]: '이시도라', [ML_XIM]: '히메나', [ML_DAL]: '달리아', [ML_THA]: '탈리타', [ML_XY]: '샤오위' };
/* 목소리 원래 높이(Hz, Azure 로 합성해 자기상관 F0 중앙값, 높낮이 0%·빠르기 +8%). 2026-12-22 [206] 27개를 같은 팀 인사말 5개로 다시 재서 평균
   (일반 문장으로 재면 한국어 목소리가 실제 인사보다 10% 안팎 높게 나와 표와 어긋났다). 화면 설명(낮고 차분한/중간/높고 밝은)은 이 값×(1+높낮이) 순위로 붙는다 */
export const TTS_VOICE_HZ = { [ML_SERA]: 178, [ML_ARA]: 183, [ML_LOLA]: 184, [ML_VIV]: 185, [ML_NAN]: 193, [ML_EMMA]: 209, [ML_JENNY]: 212, [ML_ISI]: 213, [TV_SOON]: 213,
  [ML_DAL]: 215, [ML_CORA]: 216, [ML_ADA]: 217, [TV_JI]: 218, [ML_THA]: 218, [TV_YU]: 222, [ML_XX]: 224, [ML_AMA]: 225, [ML_XIM]: 228,
  [TV_SUN]: 231, [ML_ISA]: 234, [ML_AVA]: 247, [ML_SER]: 247, [ML_XY]: 250, [ML_EVE]: 256, [ML_XC]: 258, [TV_SEO]: 272, [ML_PHO]: 277 };
/* 고른 목소리 판 번호: [182] 전에 고른 값(판 표시 없음)은 높낮이 ±20% 라 기계 같게 들려 무시하고 새 기본값을 쓴다(D1 값은 지우지 않음) */
export const TTS_GEN = 2;
function tvo(v, r, p) { return { v: v, r: r, p: p }; }
/* 2026-12-22 [206] 대표님 "목소리가 다 똑같다" → 27칸(9팀×3)을 전부 다른 목소리로. 한 목소리는 한 팀에만 있다(아래 표를 바꿀 때 겹치지 않게).
   팀 안 후보 셋은 실제 인사말로 재서 반음 2.5개 이상, 높낮이 ±8% 안. 기본값(첫째) 9개는 168~299Hz 로 퍼뜨리고, 본부2팀(선히)과 기획팀은 5.6반음 벌림.
   본부2팀 첫째 선히 +0%, 마케팅팀 첫째 순복은 대표님이 고른 목소리라 기본값으로 둠.
   빠르기는 팀 값(후보 셋 같은 빠르기, 대표님이 고른 목소리도 빠르기는 이 값). ttsResp 가 이 값으로 덮어쓴다 */
export const TTS_RATE = { main: '+8%', bonbu2: '+5%', planner: '+10%', analyst: '+5%', design: '+8%', marketing: '+12%', scout: '+10%', qa: '+8%', secretary: '+5%' };
/* 2026-12-22 [209] 대표님 "외국인이 한국말 하는 것처럼 들린다, 외국인을 왜 넣어" → 다국어(외국) 목소리 전부 뺌, 한국어 원어민 여자 목소리 5개만.
   선히·지민·유진은 원래 높이가 비슷하고 서현은 어리고 높게, 순복은 나이 있게 들린다. 9팀 기본값은 5개를 돌려 쓰고, 같은 목소리를 쓰는 팀끼리는 높낮이를 반대로(±6~8%).
   팀 안 후보 3개는 서로 다른 목소리. 높낮이는 ±8% 안(크게 바꾸면 기계 같음, [182]) */
export const TTS_CANDS_AZ = {
  main:      [tvo(TV_JI, TTS_RATE.main, '-6%'),        tvo(TV_SUN, TTS_RATE.main, '+5%'),       tvo(TV_SEO, TTS_RATE.main, '+0%')],
  bonbu2:    [tvo(TV_SUN, TTS_RATE.bonbu2, '+0%'),     tvo(TV_YU, TTS_RATE.bonbu2, '-8%'),      tvo(TV_SEO, TTS_RATE.bonbu2, '+4%')],
  planner:   [tvo(TV_YU, TTS_RATE.planner, '-8%'),     tvo(TV_JI, TTS_RATE.planner, '+6%'),     tvo(TV_SEO, TTS_RATE.planner, '+0%')],
  analyst:   [tvo(TV_JI, TTS_RATE.analyst, '+7%'),     tvo(TV_YU, TTS_RATE.analyst, '-8%'),     tvo(TV_SEO, TTS_RATE.analyst, '+6%')],
  design:    [tvo(TV_SOON, TTS_RATE.design, '+8%'),    tvo(TV_JI, TTS_RATE.design, '-8%'),      tvo(TV_SEO, TTS_RATE.design, '-4%')],
  marketing: [tvo(TV_SOON, TTS_RATE.marketing, '-8%'), tvo(TV_YU, TTS_RATE.marketing, '+6%'),   tvo(TV_SEO, TTS_RATE.marketing, '+0%')],
  scout:     [tvo(TV_SEO, TTS_RATE.scout, '+4%'),      tvo(TV_YU, TTS_RATE.scout, '-6%'),       tvo(TV_SUN, TTS_RATE.scout, '+6%')],
  qa:        [tvo(TV_SEO, TTS_RATE.qa, '-6%'),         tvo(TV_SOON, TTS_RATE.qa, '-6%'),        tvo(TV_JI, TTS_RATE.qa, '+4%')],
  secretary: [tvo(TV_YU, TTS_RATE.secretary, '+7%'),   tvo(TV_JI, TTS_RATE.secretary, '-8%'),   tvo(TV_SEO, TTS_RATE.secretary, '+0%')]
};
/* 2026-12-23 [209] 대표님 A안: 구글 Chirp 3 HD 한국어 여자 목소리 14개(9팀 기본값이 모두 다른 사람 목소리). 키는 워커 비밀 GOOGLE_TTS_KEY.
   키가 없거나 이번 달 구글 글자 수가 GTTS_MONTH_MAX 를 넘거나 구글이 실패하면 위 마이크로소프트 한국어 표(TTS_CANDS_AZ)의 그 팀 첫 후보로 돌아간다.
   구글 Chirp 3 HD 는 높낮이 조절을 안 받으므로 p 는 모두 +0%, 빠르기만 팀 값(speakingRate). 이름은 화면용 한국 이름(목소리 실제 이름은 영문 별 이름) */
const GV = function (n) { return 'ko-KR-Chirp3-HD-' + n; };
const G_KORE = GV('Kore'), G_ERI = GV('Erinome'), G_PUL = GV('Pulcherrima'), G_GAC = GV('Gacrux'), G_LAO = GV('Laomedeia'), G_ZEP = GV('Zephyr'),
  G_LEDA = GV('Leda'), G_DES = GV('Despina'), G_SUL = GV('Sulafat'), G_AOE = GV('Aoede'), G_AUT = GV('Autonoe'), G_CAL = GV('Callirrhoe'),
  G_VIN = GV('Vindemiatrix'), G_ACH = GV('Achernar');
export const TTS_G_VOICES = [G_KORE, G_ERI, G_PUL, G_GAC, G_LAO, G_ZEP, G_LEDA, G_DES, G_SUL, G_AOE, G_AUT, G_CAL, G_VIN, G_ACH];
const G_NAME = { [G_KORE]: '하린', [G_ERI]: '서연', [G_PUL]: '지우', [G_GAC]: '은서', [G_LAO]: '다은', [G_ZEP]: '수아', [G_LEDA]: '예린',
  [G_DES]: '소윤', [G_SUL]: '채원', [G_AOE]: '유나', [G_AUT]: '나연', [G_CAL]: '가은', [G_VIN]: '민지', [G_ACH]: '하늘' };
/* 팀 첫 후보(기본값) 9개는 서로 다르고, 나머지 후보는 기본값으로 안 쓰는 5개(유나·나연·가은·민지·하늘) 중 2개 */
export const TTS_CANDS = {
  main:      [tvo(G_KORE, TTS_RATE.main, '+0%'),      tvo(G_AOE, TTS_RATE.main, '+0%'),      tvo(G_AUT, TTS_RATE.main, '+0%')],
  bonbu2:    [tvo(G_ERI, TTS_RATE.bonbu2, '+0%'),     tvo(G_CAL, TTS_RATE.bonbu2, '+0%'),    tvo(G_VIN, TTS_RATE.bonbu2, '+0%')],
  planner:   [tvo(G_PUL, TTS_RATE.planner, '+0%'),    tvo(G_ACH, TTS_RATE.planner, '+0%'),   tvo(G_AOE, TTS_RATE.planner, '+0%')],
  analyst:   [tvo(G_GAC, TTS_RATE.analyst, '+0%'),    tvo(G_AUT, TTS_RATE.analyst, '+0%'),   tvo(G_CAL, TTS_RATE.analyst, '+0%')],
  design:    [tvo(G_LAO, TTS_RATE.design, '+0%'),     tvo(G_VIN, TTS_RATE.design, '+0%'),    tvo(G_ACH, TTS_RATE.design, '+0%')],
  marketing: [tvo(G_ZEP, TTS_RATE.marketing, '+0%'),  tvo(G_AOE, TTS_RATE.marketing, '+0%'), tvo(G_CAL, TTS_RATE.marketing, '+0%')],
  scout:     [tvo(G_LEDA, TTS_RATE.scout, '+0%'),     tvo(G_AUT, TTS_RATE.scout, '+0%'),     tvo(G_VIN, TTS_RATE.scout, '+0%')],
  qa:        [tvo(G_DES, TTS_RATE.qa, '+0%'),         tvo(G_ACH, TTS_RATE.qa, '+0%'),        tvo(G_AOE, TTS_RATE.qa, '+0%')],
  secretary: [tvo(G_SUL, TTS_RATE.secretary, '+0%'),  tvo(G_CAL, TTS_RATE.secretary, '+0%'), tvo(G_AUT, TTS_RATE.secretary, '+0%')]
};
/* 이번 달 구글 글자 수 상한(무료 100만 자 아래로 여유). 넘으면 마이크로소프트 목소리로. 달은 한국 시각 1일에 바뀐다 */
const GTTS_MONTH_MAX = 900000, GTTS_FREE = 1000000;
function gttsKey(now) { return 'gtts-' + new Date(now + 9 * 3600000).toISOString().slice(0, 7); }
/* [229] 이번 달 쓴 글자 수. 못 읽으면 null. 보여 주던 창은 [241] 에서 없앰 */
async function gttsUse(env, now) {
  try { const u = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind(gttsKey(now)).first(); return { n: Math.round(Number(u && u.v) || 0), max: GTTS_MONTH_MAX, free: GTTS_FREE, on: !!env.GOOGLE_TTS_KEY }; } catch (e) { return null; }
}
const TTS_TEAM_KO = { main: '본부1팀', bonbu2: '본부2팀', planner: '기획팀', analyst: '분석팀', design: '디자인팀', marketing: '마케팅팀', scout: '스킬팀', qa: '검수팀', secretary: '비서실장' };

TTS_G_VOICES.forEach(function (v) { TTS_VOICE_OK.push(v); TTS_VOICE_NAME[v] = G_NAME[v]; });
/* 2026-12-26 [229] 구글 목소리 높이(Hz): 14개에 같은 문장을 읽혀 잰 F0 중앙값 */
Object.assign(TTS_VOICE_HZ, { [G_KORE]: 208, [G_ERI]: 205, [G_PUL]: 178, [G_GAC]: 176, [G_LAO]: 200, [G_ZEP]: 195, [G_LEDA]: 211, [G_DES]: 225, [G_SUL]: 242,
  [G_AOE]: 198, [G_AUT]: 229, [G_CAL]: 203, [G_VIN]: 232, [G_ACH]: 216 });
export const TTS_VOICES = {};
Object.keys(TTS_CANDS).forEach(function (k) { TTS_VOICES[k] = TTS_CANDS[k][0]; });
function ttsVoice(a) { return Object.prototype.hasOwnProperty.call(TTS_VOICES, a) ? TTS_VOICES[a] : TTS_VOICES.main; }
/* 2026-12-20 [169] 값 검사: 목소리는 TTS_VOICE_OK 중 하나([182] 다국어 14개 추가), 빠르기·높낮이는 -30%~+40% 정수 % 만. 맞으면 '+N%' 꼴로 고쳐 돌려준다 */
function ttsPct(x) { const m = String(x == null ? '' : x).match(/^([+-]?)(\d{1,2})%$/); if (!m) return null; const n = (m[1] === '-' ? -1 : 1) * Number(m[2]); return n < -30 || n > 40 ? null : (n < 0 ? '-' : '+') + Math.abs(n) + '%'; }
export function ttsVoOk(o) {
  if (!o || typeof o !== 'object' || TTS_VOICE_OK.indexOf(o.v) < 0) return null;
  const r = ttsPct(o.r), p = ttsPct(o.p);
  return r && p ? { v: o.v, r: r, p: p } : null;
}
/* D1 'tts-pick' 원래 표(옛 값 포함, 없거나 깨졌으면 {}) */
async function ttsPickRaw(env) {
  try {
    const row = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'tts-pick'").first();
    const raw = JSON.parse((row && row.v) || '{}');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch (e) { return {}; }
}
/* 2026-12-22 [206] 그 팀 후보 셋 중 같은 목소리(없으면 null). [209] 한국어 5개만 쓰게 되어 팀끼리 목소리가 겹칠 수 있음(같은 목소리는 높낮이로 가름) */
export function ttsCandOf(a, o) {
  if (!o || !Object.prototype.hasOwnProperty.call(TTS_CANDS, a)) return null;
  return TTS_CANDS[a].filter(function (c) { return c.v === o.v; })[0] || null;
}
/* 고른 목소리 표 → 쓸 값만. 표에 없는 팀·잘못된 값·[182] 전에 고른 값(판 표시 g 가 TTS_GEN 이 아님)은 버린다.
   [206] 그 팀 후보에 없는 목소리도 버린다(팀 기본값으로). 높낮이·빠르기는 지금 후보 값으로 맞춘다(예전 화면에서 고른 -15% 같은 값이 남지 않게) */
export function ttsPickUse(raw) {
  const out = {};
  Object.keys(raw || {}).forEach(function (k) {
    const x = raw[k];
    const o = Object.prototype.hasOwnProperty.call(TTS_CANDS, k) && x && x.g === TTS_GEN && ttsVoOk(x) ? ttsCandOf(k, x) : null;
    if (o) out[k] = tvo(o.v, o.r, o.p);
  });
  return out;
}
async function ttsPickGet(env) { return ttsPickUse(await ttsPickRaw(env)); }
/* 결정 필요 내용 정리: { what:[3줄], options:[{key,title,desc,rec,files:[id]}] } — 글자만 남기고 길이 제한 */
function cleanDecide(d) {
  if (!d || typeof d !== 'object') return null;
  const what = (Array.isArray(d.what) ? d.what : [d.what]).map(function (x) { return clean(x, 200); }).filter(Boolean).slice(0, 5);
  const seen = {};
  const options = (Array.isArray(d.options) ? d.options : []).slice(0, 6).map(function (o) {
    const key = clean(o && o.key, 8).toUpperCase().replace(/[^A-Z0-9가-힣]/g, '');
    if (!key || seen[key] || key === '보류') return null; seen[key] = 1;
    return { key: key, title: clean(o.title, 80), desc: clean(o.desc, 600), good: clean(o.good, 70), risk: clean(o.risk, 70), rec: !!o.rec, /* [232] good·risk: 접지 않고 늘 보이는 좋은 점·아쉬운 점 */
      files: (Array.isArray(o.files) ? o.files : []).map(num).filter(Boolean).slice(0, 4) };
  }).filter(Boolean);
  if (!what.length || !options.length) return null;
  const task = clean(d.task, 12).replace(/[^0-9A-Za-z-]/g, '');
  const out = { what: what, options: options }; if (task) out.task = task;
  /* [232] 할 일 칸과 같은 네 가지: 왜 / 안 정하면 / 걸리는 시간 / 추천 이유 */
  [['why', 120], ['miss', 120], ['mins', 30], ['rec_why', 120]].forEach(function (f) { const v = clean(d[f[0]], f[1]); if (v) out[f[0]] = v; });
  return out;
}
/* 본부팀 보고(채팅) 한 줄 — agent_chat 표가 없으면 조용히 넘어간다(지시·기록 처리는 막지 않음) */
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
const ANS_HANDOFF_MS = 10 * 60 * 1000; // [208] 결정 답을 맡은 컴퓨터가 이만큼 꺼져 있으면 켜진 같은 팀이 이어받음
/* [165] 팀별 사용량: 컴퓨터마다 sites-tools/agentlog/usage-push.mjs 가 30분마다 ev 'usage' 로 최근 8일(한국 날짜)의 팀별 [토큰, 환산 달러]를 올린다.
   agent_tasks 에 컴퓨터별 최신 1행(k 'usage-<pc>')만 둔다. 화면에는 두 컴퓨터를 더해 오늘·최근 7일(오늘 포함)로 보여 준다.
   달러는 ccusage 가격표로 환산한 값(구독이라 실제 청구가 아님). 'etc' = 팀으로 나누지 못한 기록(전체 - 팀 합) */
const USAGE_KEYS = ['main', 'bonbu2', 'planner', 'analyst', 'design', 'marketing', 'scout', 'qa', 'secretary', 'etc'];
function usageClean(b) {
  const ds = Array.isArray(b && b.days) ? b.days.slice(0, 14) : [];
  if (!ds.length || !ds.every(function (d) { return DAY_RE.test(d); })) return null;
  const pair = function (v) { const t = Number(v && v[0]), c = Number(v && v[1]); return [Number.isFinite(t) && t > 0 ? Math.floor(t) : 0, Number.isFinite(c) && c > 0 ? Math.round(c * 10000) / 10000 : 0]; };
  const arr = function (a) { return ds.map(function (_, i) { return pair(Array.isArray(a) ? a[i] : null); }); };
  const rows = {};
  USAGE_KEYS.forEach(function (k) { if (b.rows && Array.isArray(b.rows[k])) rows[k] = arr(b.rows[k]); });
  return { days: ds, rows: rows, chk: arr(b.chk), gen: num(b.gen) || 0 };
}
/* 두 컴퓨터 합: 날짜로 맞추므로 한쪽이 어제 올린 값이어도 오늘·7일 칸이 맞다 */
function usageSum(list, now) {
  const today = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  const from = new Date(now + 9 * 3600000 - 6 * 86400000).toISOString().slice(0, 10);
  const acc = {}, tot = { t1: 0, c1: 0, t7: 0, c7: 0 }, pcs = [];
  list.forEach(function (u) {
    pcs.push({ pc: PC_LABEL[u.pc] || u.pc, ts: u.ts });
    Object.keys(u.v.rows).forEach(function (k) {
      const a = acc[k] = acc[k] || { t1: 0, c1: 0, t7: 0, c7: 0 };
      u.v.days.forEach(function (d, i) {
        if (d < from || d > today) return;
        const x = u.v.rows[k][i];
        a.t7 += x[0]; a.c7 += x[1]; tot.t7 += x[0]; tot.c7 += x[1];
        if (d === today) { a.t1 += x[0]; a.c1 += x[1]; tot.t1 += x[0]; tot.c1 += x[1]; }
      });
    });
  });
  const rows = USAGE_KEYS.filter(function (k) { return acc[k] && (acc[k].t7 > 0 || k !== 'etc'); }).map(function (k) {
    const lb = k === 'etc' ? '기타' : (AGENT_LIST.find(function (a) { return a[0] === k; }) || [k, k])[1];
    return Object.assign({ agent: k, label: lb }, acc[k]);
  });
  return { day: today, from: from, pcs: pcs, rows: rows, tot: tot };
}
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
/* 줄바꿈은 살리는 clean(본부팀 보고용): 줄마다 clean, 빈 줄은 하나까지 */
function cleanLines(s, max, lines) {
  const out = [];
  String(s == null ? '' : s).replace(/\r/g, '').split('\n').forEach(function (l) {
    l = clean(l, max);
    if (l || (out.length && out[out.length - 1])) out.push(l);
  });
  while (out.length && !out[out.length - 1]) out.pop();
  return out.slice(0, lines || 20).join('\n').slice(0, max);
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
    out[k] = arr.slice(0, k === 'done' ? 10 : 40).map(function (x) { const o = { n: clean(x && x.n, 12), title: clean(x && x.title, 100) }; if (x && x.d && k !== 'done') o.d = cleanLines(x.d, k === 'decide' ? 2400 : 300); if (x && x.later) o.later = 1; if (x && x.blocked) o.blocked = 1; if (x && DAY_RE.test(x.doneDay || '')) o.doneDay = x.doneDay; return o; });
  }
  /* 지시 #86 [113]: 일정 칸·끝난 날짜가 있는 완료 항목(비서실장 브리핑 재료). 없으면 빈 배열 — 옛 훅이 보내도 그대로 동작 */
  out.sched = (Array.isArray(t && t.sched) ? t.sched : []).slice(0, 40).map(function (x) {
    if (!x || !DAY_RE.test(x.from || '')) return null;
    const to = DAY_RE.test(x.to || '') && x.to >= x.from ? x.to : x.from;
    return { from: x.from, to: to, time: /^\d{2}:\d{2}$/.test(x.time || '') ? x.time : '', text: clean(x.text, 120), ref: clean(x.ref, 30) };
  }).filter(function (x) { return x && x.text; });
  out.recent = (Array.isArray(t && t.recent) ? t.recent : []).slice(0, 100).filter(function (x) { return x && DAY_RE.test(x.doneDay || ''); })
    .map(function (x) { return { n: clean(x.n, 12), title: clean(x.title, 100), doneDay: x.doneDay }; });
  /* [123] 검수: 모든 번호의 상태 원문(보류·뺌·대기(나중에)·진행 중(…)·"제목 완료…" 등). 비서실장 번호 묻기 전용, 브리핑 집계에는 안 씀. 옛 훅이면 빈 배열 */
  out.all = (Array.isArray(t && t.all) ? t.all : []).slice(0, 400).map(function (x) { return x && x.n ? { n: clean(x.n, 12), title: clean(x.title, 100), st: clean(x.st, 80) } : null; }).filter(Boolean);
  return out;
}
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* 담당 기록 한 줄. [128] team 열(어느 본부팀 일인지)이 없으면 예전 모양으로 */
async function logAdd(env, v, team) {
  try {
    await ordEnsure(env);
    await env.DB.prepare('INSERT INTO agent_log (ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test, team) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)').bind(...v, team || 'bonbu1').run();
  } catch (e) {
    await env.DB.prepare('INSERT INTO agent_log (ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)').bind(...v).run();
  }
}
async function handleLog(request, env) {
  const key = request.headers.get('X-Agentlog-Key') || '';
  let pc = '';
  if (env.AGENTLOG_KEY_HOME && same(key, env.AGENTLOG_KEY_HOME)) pc = 'home';
  else if (env.AGENTLOG_KEY_OFFICE && same(key, env.AGENTLOG_KEY_OFFICE)) pc = 'office';
  if (!pc) return J({ ok: false }, 403);
  if (!env.DB) return J({ ok: false, error: 'no DB' }, 500);
  const raw = await request.text();
  if (raw.length > (raw.indexOf('"ev":"tasks"') >= 0 || raw.indexOf('"ev":"migrate"') >= 0 ? 120000 : 30000) && !(raw.length < FILE_MAX_B64 + 2000 && raw.indexOf('"ev":"file"') >= 0) && !(raw.length < TPHOTO_MAX_B64 + 2000 && raw.indexOf('"ev":"team-photo"') >= 0) && !(raw.length < TVIDEO_MAX_B64 + 2000 && raw.indexOf('"ev":"team-video"') >= 0)) return J({ ok: false, error: 'too big' }, 413);
  let b; try { b = JSON.parse(raw); } catch (e) { return J({ ok: false, error: 'json' }, 400); }
  if (raw.length > (b.ev === 'tasks' || b.ev === 'migrate' ? 120000 : 30000) && b.ev !== 'file' && b.ev !== 'team-photo' && b.ev !== 'team-video') return J({ ok: false, error: 'too big' }, 413);  /* 큰 한도는 작업목록·사진 두 종류만(글자 속 흉내 막기). 작업목록은 지시 #68 로 결정 설명 2,400자 × 여러 건이라 6만→12만 */
  const now = Date.now();
  const test = b.test ? 1 : 0;
  /* [132-5 보강] 지시 번호를 받는 ev 는 옮겨진 옛 행(moved)이면 새 번호(moved_to)를 따라간다(최대 5번) — 바꿔 탄 뒤에도 켜져 있던 옛 채널이 옛 번호로 계속 일하게.
     가져간 컴퓨터·팀 검사는 새 행 기준. 응답에 now_id·note("(이제 [136])")를 싣는다 */
  const MV_KEY = { 'inbox-update': 'id', say: 'inbox_id', lock: 'inbox_id', 'deploy-lock': 'inbox_id', progress: 'inbox_id', file: 'inbox_id', 'ceo-hold': 'inbox_id' }[b.ev];
  if (MV_KEY && num(b[MV_KEY])) { const fm = await followMoved(env, b[MV_KEY]); if (fm.from) { b[MV_KEY] = fm.id; b._moved = fm; } }
  if (b.ev === 'tasks') {
    const t = cleanTasks(b.tasks || {});
    /* [132-5] 한 목록이 켜진 뒤에는 옛 훅(작업목록.md 를 읽어 보내는 것)이 보낸 목록을 'list-legacy' 에 보관만 한다(서버 목록을 덮지 않게) */
    const lk = (await itemsOn(env)) ? 'list-legacy' : 'list';
    await env.DB.prepare('INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc, test = excluded.test')
      .bind(lk, JSON.stringify(t), now, pc, test).run();
    return J(lk === 'list' ? { ok: true } : { ok: true, legacy: 1 });
  }
  /* 지시함 — 가장 오래된 '보냄' 1건을 한 문장으로 가져간다(두 컴퓨터가 동시에 와도 한쪽만 성공) */
  /* 일하는 중 신호(지시 #30): 도구를 쓰는 동안 30초마다 on=1, 응답이 끝나면 on=0 */
  /* [128] 팀마다 따로(본부1팀 'busy-<pc>', 다른 팀 'busy-<pc>-<팀>'). 일하는 동안은 그 팀 잠금 만료도 늦춘다 */
  if (b.ev === 'busy') {
    const team = teamOf(b);
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind(busyKey(pc, team), b.on ? '1' : '0', now, pc).run();
    if (b.on) { await lockTouch(env, team, pc, now); try { await beatPut(env, 'act-' + team + '-' + pc, pc, now); } catch (e) {} } /* [252] 도구를 실제로 쓴 때(글을 받기만 한 것과 구분) */
    return J({ ok: true });
  }
  /* [165] 팀별 사용량(컴퓨터별 최신 1행) */
  if (b.ev === 'usage') {
    const u = usageClean(b);
    if (!u) return J({ ok: false, error: 'days' }, 400);
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc, test = excluded.test").bind('usage-' + pc, JSON.stringify(u), now, pc, test).run();
    return J({ ok: true });
  }
  if (b.ev === 'inbox-claim') {
    /* 켜짐 표시(지시 #29): 채널 세션이 15초마다 가져가러 오므로 그 시각을 컴퓨터별로 남긴다 */
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc").bind('hb-' + pc, now, pc).run();
    /* [127] 일시정지면 가져가지 않는다(옛 채널도 막힘). 순서는 ord(대표님이 바꾼 순서) → id
       [128] 팀 값이 없는 옛 채널은 본부1팀. 팀 켜짐 신호 thb-<팀> 도 남긴다
       [154] 한 팀은 한 번에 한 컴퓨터만: 다른 컴퓨터가 그 팀 주인이면(신호 3분 안) 가져가지 않고 standby 로 돌려준다 */
    const team = teamOf(b);
    const ow = await teamBeat(env, team, pc, now);
    /* [148] 일정 칸 시각이 된 줄의 [번호] 를 대기 맨 앞으로(1분에 한 번만, 스위치 꺼짐이면 그냥 지나감) */
    try { await schedWake(env, now); } catch (e) {}
    if (!ow.owner) return J({ ok: true, item: null, pc: pc, standby: 1, owner_pc: ow.owner_pc });
    if ((await ctlGet(env, team)).paused) return J({ ok: true, item: null, pc: pc, paused: 1 });
    try { if (await bootWait(env, team, pc, now)) return J({ ok: true, item: null, pc: pc }); } catch (e) {}
    /* [196] 이 팀이 지금 가져가러 오고 있다는 표시(번갈아 받기에서 '받을 수 있는 팀' 판단) */
    try { await hbPut(env, 'tcl-' + team, pc, now); } catch (e) {}
    const r = await claimNext(env, pc, now, team);
    return J({ ok: true, item: r || null, pc: pc });
  }
  /* ===== [127]·[126] 본부팀 채널: 3초마다 멈춤·일시정지 확인(켜짐 기록 겸함) ===== */
  /* [128] 응답에 지금 잠금 목록(locks)과 이 팀·컴퓨터가 맡은 안 끝난 지시 번호(open)를 싣는다. 잠금 만료도 여기서 늦춘다 */
  if (b.ev === 'ctl') {
    const team = teamOf(b);
    await hbPut(env, 'hb-' + pc, pc, now);
    const ow = await teamBeat(env, team, pc, now); /* [154] 주인 컴퓨터만 thb-팀 을 새로, 대기 컴퓨터는 tsb-팀-pc */
    try { await beatPut(env, 'chb-' + team + '-' + pc, pc, now); } catch (e) {} /* [252] 팀·컴퓨터마다 채널이 살아 있는지(살피기보다 먼저 적음) */
    try { await stallCheck(env, now); } catch (e) {}
    const c = await ctlGet(env, team);
    let locks = [], open = null;
    try {
      await lockTouch(env, team, pc, now);
      locks = await lockList(env, now);
      /* [133] 대기(wait)는 빼기 — 채널이 대기 지시를 '맡은 지시'로 세면 대기 3건에 새 지시를 못 가져감. 결정 답(answered)은 넘겨받아 일하는 중이라 남긴다 */
      const rs = await env.DB.prepare("SELECT id FROM agent_inbox WHERE pc = ?1 AND COALESCE(team, 'bonbu1') = ?2 AND status IN ('taken', 'doing', 'answered')").bind(pc, team).all();
      open = ((rs && rs.results) || []).map(function (x) { return x.id; });
      /* [132-5 보강] 옛 채널이 옛 번호로 들고 있는 일도 '맡은 일'로 남게 옛 번호를 같이 싣는다 */
      if (open.length) { try { const mv = await env.DB.prepare("SELECT id FROM agent_inbox WHERE status = 'moved' AND moved_to IN (" + open.map(function (_, k) { return '?' + (k + 1); }).join(', ') + ')').bind(...open).all(); ((mv && mv.results) || []).forEach(function (x) { open.push(x.id); }); } catch (e) {} }
    } catch (e) {}
    /* [132] 채널이 켤 때마다 새로 만드는 boot 값 — 바뀌면 그 팀·컴퓨터의 진행 중 일을 멈춤으로(스위치가 꺼져 있으면 값만 기록) */
    let bootStopped = 0, on = false, lv = 0;
    if (b.boot != null) { try { bootStopped = await bootCheck(env, team, pc, b.boot, now); } catch (e) {} }
    try { on = await itemsOn(env); lv = await lvGet(env); } catch (e) {}
    /* [133] 세션 다시 켜기 번호: 그 팀이 마지막으로 켜져 있던 컴퓨터에만 알려 준다(두 컴퓨터가 함께 다시 켜지 않게) */
    const cr = { ok: true, team: team, seq: c.seq, ack: c.ack, paused: c.paused, locks: locks, open: open, rseq: c.rseq_pc && c.rseq_pc !== pc ? 0 : c.rseq, items: on ? 1 : 0, lv: lv, standby: ow.owner ? 0 : 1 };
    if (!ow.owner) cr.owner_pc = ow.owner_pc;
    if (bootStopped) cr.boot_stopped = bootStopped;
    /* [252] 멈춘 것 같으면 스스로 살펴보라는 글(살펴보기 1·2번째)을 그 세션에 준다 */
    { try { const h = await healStep(env, team, pc, now, { alive: 1, cap: num(b.cap) || 0 }); if (h && h.nudge) cr.nudge = h.nudge; } catch (e) {} }
    /* [281] 말 받기를 아는 새 창(ask)에만: 대표님 말 나눠 받기, 꺼진 옆 팀 창 다시 켜기. 비서실장 창이 켜져 있으면 둘 다 예전처럼 그 창이 한다 */
    if (b.ask && ow.owner) { try { Object.assign(cr, await askStep(env, team, pc, now, b.ask)); } catch (e) {} }
    return J(cr);
  }
  if (b.ev === 'lock') return J(mvNote(b, await lockTake(env, b, pc, now)));
  if (b.ev === 'ceo-hold') return J(mvNote(b, await ceoHoldSet(env, b, pc, now))); /* [252] 대표님 기다리는 중 */
  if (b.ev === 'deploy-lock') return J(mvNote(b, await deployLock(env, b, pc, now)));
  if (b.ev === 'ctl-ack') {
    /* [133] 세션 다시 켜기 확인(rseq) — 본부팀 채널·비서실장 채널 */
    if (b.rseq != null) return J(await respawnAck(env, b.team === 'secretary' ? 'secretary' : teamOf(b), b.rseq, pc, b.err));
    const team = teamOf(b);
    return J({ ok: true, ctl: await ctlAck(env, team, b.seq, pc) });
  }
  /* ===== 비서실장 세션(채널 secretary-channel.mjs) ===== */
  if (b.ev === 'sec-claim') {
    if (!(await secEnsure(env))) return J({ ok: false, error: 'no table' }, 500);
    if (await secResting(env)) return J({ ok: true, items: [], pc: pc, rseq: 0, standby: 1, revive: [], rest: 1 }); /* [281] 본부3팀으로 바뀐 뒤: 남아 있는 비서실장 창(다른 컴퓨터 포함)은 말을 받지 않는다 */
    await hbPut(env, 'sechb-' + pc, pc, now);
    try { await stallCheck(env, now); } catch (e) {}
    /* [252] 이 컴퓨터의 본부팀 창이 꺼진 채 하던 일이 남아 있으면 비서실장 채널이 그 창을 다시 켠다 */
    let revive = []; if (b.cap) { try { revive = await healDead(env, pc, now); } catch (e) {} }
    /* [226] 비서실장은 한 번에 한 컴퓨터만(집 컴 먼저) — 두 컴퓨터가 켜져 있어도 대화가 한 세션으로만 가게 */
    if (!(await secOwner(env, pc, now))) return J({ ok: true, items: [], pc: pc, rseq: 0, standby: 1, revive: revive });
    /* [226] 비서실장이 막 다시 켜졌으면, 가져가고 답 못 한 말(10분 안)을 다시 준다 */
    if (b.boot) await env.DB.prepare("UPDATE agent_sec SET status = 'sent' WHERE status = 'taken' AND src != 'app' AND team IS NULL AND ts > ?1").bind(now - 600000).run();
    const rs = await env.DB.prepare("UPDATE agent_sec SET status = 'taken', taken_ts = ?1 WHERE id IN (SELECT id FROM agent_sec WHERE status = 'sent' AND ts > ?2 ORDER BY id LIMIT 3) AND status = 'sent' RETURNING id, ts, src, text, test").bind(now, now - 600000).all();
    const items = ((rs && rs.results) || []).sort(function (a, c) { return a.id - c.id; });
    let rseq = 0; try { const sc = await ctlGet(env, 'secretary'); rseq = sc.rseq_pc && sc.rseq_pc !== pc ? 0 : sc.rseq; } catch (e) {}
    try { items.push(...(await secResults(env, now))); } catch (e) {}
    return J({ ok: true, items: items, pc: pc, rseq: rseq, revive: revive });
  }
  /* [226] Claude 앱(원격 조종)에서 비서실장에게 직접 한 말 — 비서실장 세션의 훅(secretary-hook.mjs)이 남긴다. 화면·텔레그램 말과 같은 대화칸에 보이고, 버튼 대행도 된다 */
  if (b.ev === 'sec-app') {
    if (!(await secEnsure(env))) return J({ ok: false, error: 'no table' }, 500);
    const text = cleanLines(b.text, 1500) || '(사진)';
    const r = await env.DB.prepare("INSERT INTO agent_sec (ts, src, text, status, taken_ts, test) VALUES (?1, 'app', ?2, 'taken', ?1, ?3) RETURNING id").bind(now, text, b.test ? 1 : 0).first();
    return J({ ok: true, id: r && r.id });
  }
  /* [226] 대표님이 "했어/연결했어"라고 말한 할 일을 비서실장이 대신 [했어요] */
  if (b.ev === 'sec-ceo') {
    if (b.act === 'yes' || b.act === 'answer') return J({ ok: false, error: '[네, 해 주세요]와 답 단추는 대표님이 나의 회사 화면에서 직접 누르셔야 합니다 — 눌러 달라고 안내하세요' });
    if (!(await secAuth(env, b.sec_id, now))) return J({ ok: false, error: '대표님이 직접 한 말(1시간 안)에만 할 수 있습니다' });
    if (!(await secAlive(env, now))) return J({ ok: false, error: '비서실장 창이 꺼져 있어 쓸 수 없습니다' });
    const act = b.undo ? 'undo' : b.act == null || b.act === '' ? 'done' : String(b.act);
    if (['done', 'later', 'skip', 'undo'].indexOf(act) < 0) return J({ ok: false, error: '누를 수 있는 단추가 아닙니다(done·later·skip·undo)' });
    return J(await ceoPress(env, b.id, act));
  }
  if (b.ev === 'sec-reply') {
    if (!(await secEnsure(env))) return J({ ok: false, error: 'no table' }, 500);
    const id = num(b.id), text = cleanLines(b.text, SEC_ANS_MAX);
    if (!id || !text) return J({ ok: false, error: 'id/text' }, 400);
    const cur = await env.DB.prepare('SELECT id, src, status, answer, fb FROM agent_sec WHERE id = ?1').bind(id).first();
    if (!cur) return J({ ok: false, error: 'none' }, 404);
    if (b.interim && cur.status === 'done') return J({ ok: true, skip: 1 }); /* [226] 이미 답(기본 답 포함)이 나간 말에 늦은 중간 알림이 덮지 않게 */
    /* 기본 답이 먼저 나갔으면 비서실장 답으로 바꾸고, 이미 비서실장이 답했으면 이어 붙인다(첫 답 짧게 → 덧붙임) */
    const ans = cur.answer && !cur.fb ? (cur.answer + '\n\n' + text).slice(0, SEC_ANS_MAX) : text;
    /* [226] 중간 알림("확인해 볼게요")은 끝난 답이 아니다 — 상태를 taken 으로 두어, 진짜 답이 안 오면 다시 켜질 때 재전달·기본 답이 되게 */
    await env.DB.prepare("UPDATE agent_sec SET status = CASE WHEN ?4 = 1 THEN status ELSE 'done' END, answer = ?1, aj = NULL, fb = 0, answer_ts = ?2 WHERE id = ?3").bind(ans, now, id, b.interim ? 1 : 0).run();
    if (cur.src === 'tg') await tgText(env, '비서실장: ' + text);
    return J({ ok: true });
  }
  if (b.ev === 'sec-rest') {
    if (b.on !== 0 && b.on !== 1) { const t3 = await env.DB.prepare("SELECT ts FROM agent_tasks WHERE k = 'tak-bonbu3'").first(); return J({ ok: true, rest: (await secResting(env)) ? 1 : 0, b3: t3 && now - (num(t3.ts) || 0) < 15000 ? 1 : 0, sec: now - (await secLastHb(env)) < 15000 ? 1 : 0 }); } /* b3·sec: 본부3팀 창·비서실장 창이 15초 안에 말을 받으러 왔음 */
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('sec-rest', ?1, ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind(String(b.on), now, pc).run();
    if (b.on) await env.DB.prepare("DELETE FROM agent_tasks WHERE k IN ('sechb-home', 'sechb-office')").run(); /* 30초를 기다리지 않고 바로 팀이 받게 */
    return J({ ok: true, rest: b.on });
  }
  if (b.ev === 'sec-state') return J(await secState(env, now));
  if (b.ev === 'ask-reply' || b.ev === 'ask-add' || b.ev === 'ask-item' || b.ev === 'ask-ceo') return J(await askDo(env, b, teamOf(b), now));
  /* [281] 아래 바꾸는 길은 비서실장 창 전용 — 그 창이 꺼져 있으면 닫힌다(본부팀은 위 ask-… 길만) */
  if (['ctl-set', 'move', 'restart', 'sec-cancel', 'respawn', 'sec-item', 'sec-decide', 'sec-inbox-add'].indexOf(b.ev) >= 0 && !(b.ev === 'ctl-set' && b.why === 'items-switch' && (b.action === 'pause' || b.action === 'resume')) /* switch-items.sh 가 거는 일시정지 */ && !(await secAlive(env, now))) return J({ ok: false, error: '비서실장 창이 꺼져 있어 쓸 수 없습니다' });
  /* [225] 비서실장이 지금 들고 있는 말이 claude.ai 채팅에서 온 것뿐이면 바꾸는 일(멈춤·순서·다시 시작)은 막는다(채팅은 대답만) */
  if ((b.ev === 'ctl-set' || b.ev === 'move' || b.ev === 'restart') && (await secChatOnly(env, now))) return J({ ok: false, error: 'claude.ai 채팅으로 온 말이 있어 15분 동안 비서실장은 멈춤·순서·다시 시작을 못 해요. 급하면 나의 회사 화면 버튼을 눌러 주세요' });
  if (b.ev === 'ctl-set') {
    const team = teamOf(b);
    return J(await ctlSet(env, team, String(b.action || ''), b.why === 'items-switch' ? 'switch' : 'secretary'));
  }
  if (b.ev === 'move') return J(await inboxMove(env, b.id, String(b.where || '')));
  if (b.ev === 'restart') return J(await inboxRestart(env, b.id, 'secretary'));
  /* [133] 비서실장: 대표님 말씀대로 결정 답 기록 / 작업 지시 대신 넣기 */
  /* [133] 비서실장: 지시 취소(화면 op cancel 과 같은 규칙) / 세션 다시 켜기 / 오늘 숫자 */
  if (b.ev === 'sec-cancel') {
    if (!(await secAuth(env, b.sec_id, now))) return J({ ok: false, error: '대표님이 대화칸·텔레그램에서 한 말(1시간 안)에만 취소할 수 있습니다' });
    return J(await inboxCancel(env, b.id, 'secretary'));
  }
  if (b.ev === 'respawn') {
    if (!(await secAuth(env, b.sec_id, now))) return J({ ok: false, error: '대표님이 대화칸·텔레그램에서 한 말(1시간 안)에만 다시 켤 수 있습니다' });
    return J(await respawnSet(env, String(b.team || ''), now));
  }
  if (b.ev === 'sec-stats') {
    if (!SEC_STATS) return J({ ok: false, error: '숫자 조회를 아직 못 합니다' });
    try { return J(Object.assign({ ok: true }, await SEC_STATS(env))); } catch (e) { return J({ ok: false, error: '숫자를 읽지 못했습니다' }); }
  }
  /* [201] 비서실장: 화면 목록 버튼과 같은 일(지금 할 일로·나중에·빼기·메모·컴퓨터·순서·날짜·즉시 멈춤·다시 시작, 결정 카드 빼기). 대표님 말(1시간 안)에만 */
  if (b.ev === 'sec-item') {
    if (!(await secAuth(env, b.sec_id, now))) return J({ ok: false, error: '대표님이 대화칸·텔레그램에서 한 말(1시간 안)에만 버튼을 대신 누를 수 있습니다' });
    const act = String(b.act || '');
    if (['now', 'later', 'out', 'note', 'pconly', 'up', 'down', 'top', 'pos', 'date', 'stop', 'restart'].indexOf(act) < 0) return J({ ok: false, error: 'act 가 맞지 않습니다' });
    return J(await itemAct(env, { id: b.id, act: act, note: b.note, pc: b.pc, pos: b.pos, day: b.day, time: b.time, _sec: 1 }));
  }
  if (b.ev === 'sec-decide') {
    await ordEnsure(env);
    const r = await secDecide(env, Object.assign({}, b, { _srv: 0 }), now);
    /* [226] 앱 말은 이 컴퓨터의 훅이 남긴 것이라(로그인 화면을 거치지 않음), 그 말로 결정이 적히면 텔레그램으로 알려 대표님이 한 게 아니면 바로 드러나게 */
    if (r && r.ok) { try { const x = await env.DB.prepare("SELECT src FROM agent_sec WHERE id = ?1 AND test = 0").bind(num(b.sec_id)).first(); if (x && x.src === 'app') await tgText(env, '앱에서 하신 말로 결정을 적었어요: ' + r.target + ' → ' + r.choice + '\n대표님이 하신 게 아니면 나의 회사에서 바로 멈춰 주세요.'); } catch (e) {} }
    return J(r);
  }
  if (b.ev === 'sec-inbox-add') {
    const sm = await secAuth(env, b.sec_id, now);
    if (!sm) return J({ ok: false, error: '대표님이 대화칸·텔레그램에서 한 말(1시간 안)에만 대신 넣을 수 있습니다' });
    const text = String(b.text == null ? '' : b.text).trim();
    /* 같은 말을 두 번 넣지 않게: 10분 안에 같은 글이 있으면 그 번호를 돌려준다 */
    const dup = text ? await env.DB.prepare("SELECT id FROM agent_inbox WHERE text = ?1 AND ts > ?2 AND status != 'cancel' ORDER BY id DESC LIMIT 1").bind(text, now - 600000).first() : null;
    if (dup) return J({ ok: true, id: dup.id, dup: 1 });
    /* [132-5] 켜진 뒤 버튼 글("[작업목록] [N] … → 나중에" 등)은 새 항목 없이 그 항목 상태를 바꾼다 */
    const bt = await itemButton(env, text, 'sec', sm.test);
    if (bt) return J(bt);
    const r = await inboxInsert(env, text, sm.test);
    if (!r.ok) return J(r);
    await chatAdd(env, 'me', r.id, r.text + '\n(비서실장이 대신 넣음)', '', sm.test);
    try { await secWatchAdd(env, r.id, sm.id, now); } catch (e) {}
    return J({ ok: true, id: r.id });
  }
  /* [133] 단계 표시: 그 지시를 가져간 컴퓨터·팀만 */
  if (b.ev === 'progress') {
    await ordEnsure(env);
    const id = num(b.inbox_id);
    const cur = id ? await env.DB.prepare('SELECT id, pc, status, team, steps FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
    if (!cur) return J({ ok: false, error: 'none' }, 404);
    if (cur.pc !== pc) return J({ ok: false, error: 'other pc' }, 409);
    if (rowTeam(cur) !== teamOf(b)) return J({ ok: false, error: 'other team' }, 409);
    if (cur.status === 'done' || cur.status === 'cancel' || cur.status === 'moved') return J({ ok: false, error: '끝난 지시입니다' }, 409);
    if (cur.status === 'stop') return J({ ok: false, error: '멈춘 지시입니다' }, 409);
    const total = Math.min(num(b.total) || 0, 30), step = Math.floor(Number(b.step));
    if (!total || !(step >= 1 && step <= total)) return J({ ok: false, error: 'step 은 1~total(최대 30)' }, 400);
    const old = stepsOf(cur.steps);
    let names = Array.isArray(b.steps) ? b.steps.slice(0, total).map(function (x) { return clean(x, 40); }) : (old && Array.isArray(old.names) ? old.names.slice(0, total) : []);
    const eta = b.eta_min == null || b.eta_min === '' ? null : Math.max(0, Math.min(1440, Math.round(Number(b.eta_min) || 0)));
    const st = { step: step, total: total, label: clean(b.label, 40) || names[step - 1] || '', eta_min: eta, names: names, ts: now };
    await env.DB.prepare('UPDATE agent_inbox SET steps = ?1 WHERE id = ?2').bind(JSON.stringify(st), id).run();
    await lvBump(env);
    return J(mvNote(b, { ok: true, steps: st, text: stepsText(st, now) }));
  }
  /* 텔레그램 웹훅 등록(한 번): 다른 주소가 이미 걸려 있으면 바꾸지 않고 알려만 준다. 토큰·비밀 값은 응답에 싣지 않는다 */
  if (b.ev === 'tg-setup') {
    if (!env.TG_TOKEN || !env.TG_CHAT) return J({ ok: false, error: '텔레그램 설정 없음' });
    const want = 'https://allcarestudy.com/api/tg-hook';
    const base = 'https://api.telegram.org/bot' + env.TG_TOKEN + '/';
    const info = await fetch(base + 'getWebhookInfo').then(function (r) { return r.json(); }).catch(function () { return null; });
    const cur = info && info.result ? String(info.result.url || '') : null;
    if (cur == null) return J({ ok: false, error: '텔레그램 확인 실패' });
    if (cur && cur !== want) return J({ ok: false, error: '다른 주소가 이미 걸려 있어 바꾸지 않았습니다', other_host: (cur.match(/^https?:\/\/([^\/]+)/) || [])[1] || '' });
    if (cur === want && !b.force) return J({ ok: true, already: true, pending: info.result.pending_update_count || 0 });
    const r = await fetch(base + 'setWebhook', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: want, allowed_updates: ['message'], secret_token: await tgHookSecret(env), drop_pending_updates: true }) }).then(function (x) { return x.json(); }).catch(function () { return null; });
    return J({ ok: !!(r && r.ok), set: true, desc: r && r.description ? clean(r.description, 100) : '' });
  }
  /* 결정 시안 사진 올리기(decide.mjs) — 그 지시를 가져간 컴퓨터만 */
  if (b.ev === 'file') {
    const iid = num(b.inbox_id), mime = String(b.mime || '');
    if (!/^image\/(jpeg|png|webp)$/.test(mime)) return J({ ok: false, error: 'mime' }, 400);
    const data = String(b.data || '');
    if (!data || data.length > FILE_MAX_B64 || /[^A-Za-z0-9+\/=]/.test(data)) return J({ ok: false, error: 'data' }, 400);
    if (iid) { const cur = await env.DB.prepare('SELECT pc FROM agent_inbox WHERE id = ?1').bind(iid).first(); if (!cur || cur.pc !== pc) return J({ ok: false, error: 'inbox' }, 409); }
    const r = await env.DB.prepare('INSERT INTO agent_file (ts, inbox_id, mime, data) VALUES (?1, ?2, ?3, ?4) RETURNING id').bind(now, iid, mime, data).first();
    return J(mvNote(b, { ok: true, id: r && r.id }));
  }
  /* [163] 지시에 붙은 사진 한 장 내려받기(채널이 지시를 받을 때). 그 지시에 묶인 사진만 */
  if (b.ev === 'inbox-file') {
    const iid = num(b.inbox_id), fid = num(b.id);
    if (!iid || !fid) return J({ ok: false, error: 'id' }, 400);
    const f = await env.DB.prepare('SELECT mime, data FROM agent_file WHERE id = ?1 AND inbox_id = ?2').bind(fid, iid).first();
    if (!f || !/^image\/(jpeg|png|webp)$/.test(String(f.mime))) return J({ ok: false, error: '사진이 없습니다' }, 404);
    return J({ ok: true, mime: f.mime, data: f.data });
  }
  /* 팀 카드 사진 바꾸기(지시 #45) — 사장님이 준 사진은 공개 HTML 에 넣지 않고 D1 에만, 비밀번호 로그인 뒤에만 내려준다 */
  if (b.ev === 'team-photo') {
    const a = String(b.a || ''), mime = String(b.mime || ''), data = String(b.data || '');
    if (!AGENT_LIST.some(function (x) { return x[0] === a; })) return J({ ok: false, error: 'a' }, 400);
    if (!/^image\/(jpeg|png|webp)$/.test(mime) || !data || data.length > TPHOTO_MAX_B64 || /[^A-Za-z0-9+\/=]/.test(data)) return J({ ok: false, error: 'data' }, 400);
    const r = await env.DB.prepare('INSERT INTO agent_file (ts, inbox_id, mime, data) VALUES (?1, NULL, ?2, ?3) RETURNING id').bind(now, mime, data).first();
    const old = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind('tphoto-' + a).first();
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind('tphoto-' + a, String(r.id), now, pc).run();
    if (old && num(old.v)) await env.DB.prepare('DELETE FROM agent_file WHERE id = ?1').bind(num(old.v)).run();
    return J({ ok: true, id: r.id });
  }
  /* [137] 팀 카드 영상 바꾸기·빼기(team-video.mjs) — 사진과 같은 방식: D1 에만, 로그인 뒤 서명 붙은 주소로만 내려준다.
     sha 가 지금 것과 같으면 다시 넣지 않는다(같은 파일을 여러 번 돌려도 주소가 안 바뀜). del:true 면 그 팀 영상을 뺀다 */
  if (b.ev === 'team-video') {
    const a = String(b.a || '');
    if (!AGENT_LIST.some(function (x) { return x[0] === a; })) return J({ ok: false, error: 'a' }, 400);
    const old = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind('tvideo-' + a).first();
    let ov = {}; try { ov = old ? JSON.parse(old.v) : {}; } catch (e) { ov = {}; }
    if (b.del) {
      if (old) await env.DB.prepare('DELETE FROM agent_tasks WHERE k = ?1').bind('tvideo-' + a).run();
      if (num(ov.id)) await env.DB.prepare('DELETE FROM agent_file WHERE id = ?1').bind(num(ov.id)).run();
      return J({ ok: true, del: !!old });
    }
    const data = String(b.data || ''), sha = String(b.sha || '').replace(/[^0-9a-f]/g, '').slice(0, 64);
    if (String(b.mime || '') !== 'video/mp4' || !data || data.length > TVIDEO_MAX_B64 || /[^A-Za-z0-9+\/=]/.test(data)) return J({ ok: false, error: 'data' }, 400);
    if (sha && ov.sha === sha && num(ov.id)) return J({ ok: true, id: ov.id, same: true });
    const r = await env.DB.prepare('INSERT INTO agent_file (ts, inbox_id, mime, data) VALUES (?1, NULL, ?2, ?3) RETURNING id').bind(now, 'video/mp4', data).first();
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind('tvideo-' + a, JSON.stringify({ id: r.id, sha: sha }), now, pc).run();
    if (num(ov.id)) await env.DB.prepare('DELETE FROM agent_file WHERE id = ?1').bind(num(ov.id)).run();
    return J({ ok: true, id: r.id });
  }
  /* 결정 답 가져가기 — 이 컴퓨터가 맡았던 지시의 답 중 아직 안 넘긴 것 1건 */
  /* [128] 컴퓨터와 팀이 모두 맞는 것만(다른 팀 결정 답이 섞이지 않게) */
  /* 2026-12-22 [208] 답을 맡은 컴퓨터가 꺼져 있으면(hb-<pc> 가 10분 넘게 없음) 켜진 같은 팀이 이어받는다(pc 를 이 컴퓨터로 옮김).
     사무실 컴 본부2팀이 맡은 [205] 의 답이 사무실 컴이 꺼져 1시간 넘게 아무에게도 안 넘어간 일 */
  if (b.ev === 'answers-claim') {
    await ordEnsure(env);
    const team = teamOf(b);
    try { if (await bootWait(env, team, pc, now)) return J({ ok: true, item: null, pc: pc }); } catch (e) {} /* [252] 새 창 판정 중이면 잠깐 뒤에 */
    const c = await env.DB.prepare("SELECT id, pc FROM agent_inbox WHERE COALESCE(team, 'bonbu1') = ?2 AND status = 'answered' AND answer_sent = 0 AND (pc = ?1 OR (COALESCE(pc_only, '') IN ('', ?1) AND NOT EXISTS (SELECT 1 FROM agent_tasks h WHERE h.k = 'hb-' || agent_inbox.pc AND h.ts >= ?3))) ORDER BY (pc = ?1) DESC, answer_ts LIMIT 1")
      .bind(pc, team, now - ANS_HANDOFF_MS).first();
    if (!c) return J({ ok: true, item: null, pc: pc });
    const r = await env.DB.prepare('UPDATE agent_inbox SET answer_sent = 1, pc = ?2, steps = CASE WHEN pc = ?2 THEN steps ELSE NULL END WHERE id = ?1 AND answer_sent = 0 AND status = ?3 RETURNING id, text, decide_json, answer, answer_note, result, test')
      .bind(c.id, pc, 'answered').first();
    if (r && c.pc && c.pc !== pc) {
      try { await chatAdd(env, cardOf(team), c.id, (PC_LABEL[c.pc] || c.pc) + '이 꺼져 있어 ' + (PC_LABEL[pc] || pc) + ' ' + teamLabel(team) + '이 대표님 답을 이어받았어요.', pc, r.test ? 1 : 0); } catch (e) {}
      try { await lvBump(env); } catch (e) {}
    }
    return J({ ok: true, item: r || null, pc: pc });
  }
  /* 본부팀 보고 한 줄(채널 도구 inbox_say) */
  if (b.ev === 'say') {
    let text = cleanLines(b.text, CHAT_MAX_TEXT);
    if (!text) return J({ ok: false, error: 'text' }, 400);
    /* [132-5] 켜진 뒤에는 본부팀 보고 글의 "지시 #134" 를 "[134]" 로(134 미만 옛 번호는 그대로) */
    if (await itemsOn(env)) text = noTxt(text);
    if (b._moved && text.indexOf('[' + b._moved.id + ']') < 0) text = cleanLines(text + '\n(이제 [' + b._moved.id + '])', CHAT_MAX_TEXT);
    await chatAdd(env, cardOf(teamOf(b)), num(b.inbox_id), text, pc, test);
    return J(mvNote(b, { ok: true }));
  }
  /* ===== [132] 한 목록: 상태 바꾸기(스위치 켜진 뒤만)·옮기기(자리만)·작업목록 사본 글 ===== */
  if (b.ev === 'item-set') {
    if (!(await itemsOn(env))) return J({ ok: false, error: '아직 꺼져 있음' });
    return J(await itemSetEv(env, b, pc, now));
  }
  if (b.ev === 'migrate') {
    const mode = String(b.mode || '');
    /* [132-5] apply: 두 팀 일시정지 중·한 번만·새 번호가 지금 가장 큰 번호보다 클 때만(migrateApply 안에서 검사) */
    if (mode === 'apply') return J(await migrateApply(env, b.plan, b.archive, pc, now));
    if (mode === 'src') return J(await migrateSrc(env, now)); /* [132-2] 옮기기 재료(열린 지시 전체 글·최근 7일 지시) — 읽기만 */
    if (mode !== 'dry') return J({ ok: false, error: 'mode 는 dry·src·apply 중 하나' }, 400);
    return J(await migrateDry(env, b.plan));
  }
  /* [132-5] 한 목록 스위치 켜기·끄기(apply 와 따로). 켜기는 옮기기(apply)가 끝난 뒤에만 */
  if (b.ev === 'items-switch') return J(await itemsSwitch(env, b.on, pc, now));
  if (b.ev === 'list-md') {
    /* [135] 훅(옛 세션 대신 사본 쓰기)은 가진 판(have)을 싣는다 — 판이 같으면 글 없이 판만(가볍게) */
    if (b.have != null && b.have !== '') { const on = await itemsOn(env), lv = await lvGet(env); if (Number(b.have) === lv) return J({ ok: true, items: on ? 1 : 0, lv: lv, same: 1 }); }
    return J(await itemsMd(env, now));
  }
  /* [222] 대표님이 직접 할 일 넣기·끝내기(명령줄 list.mjs ceo …) */
  /* [231] 저절로 확인(ceo-check.mjs): 이미 끝난 일을 끝냄으로 — note 는 근거 한 줄 */
  if (b.ev === 'ceo' && b.act === 'auto') { if (!clean(b.note, 100)) return J({ ok: false, error: '확인한 근거(note)가 필요합니다' }); return J(await ceoPress(env, b.id, 'done', clean(b.note, 100))); }
  if (b.ev === 'ceo') {
    const r = await ceoEv(env, b, teamLabel(teamOf(b)) + '·' + (PC_LABEL[pc] || pc), now);
    /* [252] 대표님이 채팅으로 하셨다고 해 팀이 끝냄·안 함으로 바꾼 것도 기다리던 일을 깨운다 */
    if (r && r.ok && !r.already) {
      try {
        const w = b.act === 'del' ? await ceoWakeDel(env, r.id, now) : r.row && (b.act === 'done' || b.act === 'skip') ? await ceoWake(env, r.row, (b.act === 'done' ? '[대표님 했어요] ' : '[대표님 안 할래요] ') + r.row.t + (b.act === 'skip' ? ' — 이 일을 기다리던 부분은 빼고 마무리' : ''), now) : [];
        if (w.length) { r.woke = w; if (b.act !== 'del') await ceoMark(env, r.row.id, 'wk', w); }
      } catch (e) {}
    }
    return J(r);
  }
  /* [132-3] 컴퓨터 도구(채널 list_add·list_note·list_sched, 명령줄 list.mjs)·작업목록 사본 커밋 임대 — 스위치가 켜진 뒤에만 */
  if (b.ev === 'item-add' || b.ev === 'item-note' || b.ev === 'sched' || b.ev === 'md-writer') {
    if (!(await itemsOn(env))) return J({ ok: false, error: '아직 꺼져 있음' });
    if (b.ev === 'item-add') return J(await itemAdd(env, b, pc, now));
    if (b.ev === 'item-note') return J(await itemNote(env, b, pc, now));
    if (b.ev === 'sched') return J(await schedEv(env, b, now));
    return J(await mdWriter(env, b, pc, now));
  }
  /* 지시함 — 가져간 컴퓨터만 상태를 바꿀 수 있다. 진행 중·끝·결정 필요는 담당 기록(본부팀)에도 한 줄 남긴다 */
  if (b.ev === 'inbox-update') {
    const id = num(b.id), st = INBOX_STATUS[b.status] ? b.status : '';
    if (!id || !st || st === 'sent' || st === 'cancel' || st === 'stop' || st === 'moved') return J({ ok: false, error: 'id/status' }, 400);
    await ordEnsure(env);
    const cur = await env.DB.prepare('SELECT id, text, title, pc, status, taken_ts, test, team, wait_on FROM agent_inbox WHERE id = ?1').bind(id).first();
    if (!cur) return J({ ok: false, error: 'none' }, 404);
    if (cur.pc !== pc) return J({ ok: false, error: 'other pc' }, 409);
    /* [128] 가져간 팀만(팀 값이 없는 옛 채널은 본부1팀) */
    const team = rowTeam(cur);
    if (team !== teamOf(b)) return J({ ok: false, error: 'other team' }, 409);
    if (cur.status === 'cancel') return J({ ok: false, error: 'cancelled' }, 409);
    const result = clean(b.result, 100), fin = st === 'done' || st === 'decide';
    /* [132] 상태는 itemSet 한 길로. 스위치가 꺼져 있으면 예전과 같은 결과(조건 없이 바꿈), 켜져 있으면 끝난 일·멈춘 일은 되돌리지 않음 */
    const on = await itemsOn(env);
    if (on && (cur.status === 'done' || cur.status === 'moved')) return J({ ok: false, error: '끝난 일은 되돌리지 않습니다(새 항목으로 넣어 주세요)' }, 409);
    if (on && cur.status === 'stop') return J({ ok: false, error: '멈춘 일입니다. 다시 시작으로 되돌린 뒤 가져가세요' }, 409);
    const uset = {}; if (result) uset.result = result; if (fin) uset.done_ts = now; if (st === 'done') uset.end_kind = 'done';
    /* [252] 대표님을 기다리던 일을 지켜보던 팀이 스스로 이어서(로그인된 것을 보았을 때 등) */
    const wk = on && st === 'doing' && cur.status === 'wait' && (parseWo(cur.wait_on) || {}).ceo;
    if (wk && wk.woke === 'ceo') return J({ ok: false, error: '대표님이 이미 누르셨습니다 — 곧 "[다시 시작]"으로 답과 함께 옵니다. 그때 이어서 하세요' });
    if (wk) { uset.wait_on = null; uset.taken_ts = now; if (!result) uset.result = null; }
    const u = await itemSet(env, id, st, 'pc', { on: on, set: uset, now: now, noEnd: fin, claim: !!wk, team: team, from: wk ? ['wait'] : undefined }); /* [167] 끝·결정 필요는 아래에서 직접 닫음, 기다림 등은 itemSet 이 닫음 */
    if (!u.ok) return J({ ok: false, error: u.error || 'not changed' }, 409);
    /* 결정 필요 + 펼침 내용(decide.mjs): 새 결정이면 이전 답은 지운다 */
    if (st === 'decide' && b.decide) {
      const dj = cleanDecide(b.decide);
      if (dj) await env.DB.prepare('UPDATE agent_inbox SET decide_json = ?1, answer = NULL, answer_note = NULL, answer_ts = NULL, answer_sent = 0 WHERE id = ?2').bind(JSON.stringify(dj), id).run();
    }
    /* [128] 진행 중이 아니게 되면(기다림·끝·결정 필요) 그 지시 잠금을 모두 푼다 */
    if (st !== 'doing') await lockRelease(env, id);
    if (cur.status !== st) {
      const lb = noLb(id, on) + ' ';
      await chatAdd(env, cardOf(team), id, st === 'doing' ? lb + '시작했어요.' : st === 'wait' ? lb + '앞 일이 끝나면 이어서 할게요.' + (result ? ' (' + result + ')' : '') : st === 'done' ? lb + '끝났어요. ' + result : st === 'decide' ? lb + '결정이 필요해요. ' + result : lb + st, pc, cur.test);
    }
    if (st === 'doing' || fin) {
      await logAdd(env, [now, pc, cardOf(team), fin ? 'end' : 'start', 'inbox-' + (b._moved ? b._moved.from : id), clean(noLb(id, on) + ' ' + (on ? itemTitle(cur) : cur.text), 100), fin ? (st === 'decide' ? '결정 필요: ' : '') + result : '', cur.taken_ts || null, fin && cur.taken_ts ? now - cur.taken_ts : null, cur.test ? 1 : 0], team);
    }
    return J(mvNote(b, { ok: true }));
  }
  if (b.ev !== 'start' && b.ev !== 'end') return J({ ok: false, error: 'ev' }, 400);
  const agent = String(b.agent || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
  if (!agent) return J({ ok: false, error: 'agent' }, 400);
  const ts = num(b.ts) && Math.abs(num(b.ts) - now) < 86400000 ? num(b.ts) : now;
  await logAdd(env, [ts, pc, agent, b.ev, clean(b.aid, 60), clean(b.title, 100), clean(b.result, 100), num(b.start_ts), num(b.dur_ms), test], teamOf(b));
  /* 오래된 기록 정리 — 대략 50번에 1번만 */
  if (Math.random() < 0.02) {
    await env.DB.prepare('DELETE FROM agent_log WHERE id <= (SELECT id FROM agent_log ORDER BY id DESC LIMIT 1 OFFSET ?1)').bind(KEEP_ROWS).run();
  }
  return J({ ok: true });
}

/* 안 본 보고(2026-12-17 지시 #93): 대표님이 화면에서 본 보고 번호를 서버 agent_seen 에 둔다(휴대폰·PC 같이 쓰려고).
   처음 한 번 표를 만들고, 그때까지의 보고는 본 것으로 친다(agent_tasks 'seen-base' = 그때 마지막 보고 번호). 실패하면 null → 빨간 표시 없이 예전처럼 */
let SEEN_BASE = null;
async function seenBase(env) {
  if (SEEN_BASE != null) return SEEN_BASE;
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS agent_seen (chat_id INTEGER PRIMARY KEY, ts INTEGER NOT NULL)').run();
    const mx = await env.DB.prepare('SELECT COALESCE(MAX(id), 0) n FROM agent_chat').first();
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('seen-base', ?1, ?2, '', 0) ON CONFLICT(k) DO NOTHING").bind(String((mx && mx.n) || 0), Date.now()).run();
    const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'seen-base'").first();
    SEEN_BASE = num(r && r.v) || 0;
    return SEEN_BASE;
  } catch (e) { return null; }
}
async function chatRows(env, after) {
  try {
    const r = after
      ? await env.DB.prepare('SELECT id, ts, who, inbox_id, text, pc, test FROM agent_chat WHERE id > ?1 ORDER BY id LIMIT 100').bind(after).all()
      : await env.DB.prepare('SELECT * FROM (SELECT id, ts, who, inbox_id, text, pc, test FROM agent_chat ORDER BY id DESC LIMIT 200) ORDER BY id').all();
    const rows = (r && r.results) || [];
    /* u = 안 본 보고(내가 보낸 글 'me' 는 제외) */
    const base = rows.length ? await seenBase(env) : null, seen = {};
    if (base != null) {
      const lo = Math.max(base + 1, rows[0].id), hi = rows[rows.length - 1].id;
      if (hi >= lo) {
        try {
          const s = await env.DB.prepare('SELECT chat_id FROM agent_seen WHERE chat_id BETWEEN ?1 AND ?2').bind(lo, hi).all();
          ((s && s.results) || []).forEach(function (x) { seen[x.chat_id] = 1; });
        } catch (e) {}
      }
    }
    return rows.map(function (x) { return { id: x.id, ts: x.ts, who: x.who, inbox_id: x.inbox_id, text: x.text || '', pc: x.pc ? (PC_LABEL[x.pc] || x.pc) : '', test: !!x.test, u: base != null && x.who !== 'me' && x.id > base && !seen[x.id] }; });
  } catch (e) { return []; }
}

/* ===================== 비서실장 브리핑 (2026-12-17 지시 #86 [114]) =====================
   재료: 저장된 작업목록(agent_tasks 'list')·지시함(agent_inbox)·보고(agent_chat). 유료 인공지능 없음, 서버가 규칙대로 짠다.
   순서: ① 대표님 결정 ② 오늘 일정 ③ 막힌 일 ④ 진행 중 ⑤ 어제 끝난 일. 칸마다 5줄까지, 넘치면 "외 n건".
   날짜는 한국 시각(UTC+9) 기준. 문구 규칙은 sites-tools/skills/secretary-briefing·daepyo-plain(파일 이름·영어 약어 금지). */
const BRIEF_MAX = 5, BRIEF_STALE_MS = 12 * 3600 * 1000;
const WEEK_KO = ['일', '월', '화', '수', '목', '금', '토'];
function kstDay(ms) { return new Date(Number(ms) + 9 * 3600000).toISOString().slice(0, 10); }
function dayMs(day) { return Date.parse(day + 'T00:00:00Z'); }
function dayKo(day) { const d = new Date(dayMs(day)); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + WEEK_KO[d.getUTCDay()] + '요일'; }
function mdKo(day) { const d = new Date(dayMs(day)); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); }
function cut(s, n) { s = String(s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
/* [197] 결정 답 이름: 선택지 키면 "A안", 보류, 선택지 대신 글로 답한 것('의견', 옛 기록 '메모대로')은 "대표님 의견" */
const ANS_NOTE_MAX = 1000;
function ansOpinion(a) { return a === '의견' || a === '메모대로'; }
function ansSaid(a) { a = String(a || ''); return a === '보류' ? '보류' : ansOpinion(a) ? '대표님 의견' : a + '안'; }
function first(s) { return String(s || '').split('\n')[0].replace(/^\s*\[(작업목록|결정)\]\s*/, ''); }
/* 작업목록 결정 본문에서 "추천:" 줄 */
function recLine(d) { const m = String(d || '').match(/(?:^|\n)\s*추천\s*[:：]\s*([^\n]+)/); return m ? cut(m[1], 60) : ''; }

export async function buildBrief(env, now, max) {
  now = Number(now) || Date.now();
  const MAX = num(max) || BRIEF_MAX;
  const today = kstDay(now), yday = kstDay(now - 86400000);
  /* [132-5] 켜진 뒤에는 작업목록도 지시함 행이라(아래 inbox) 옛 목록에서는 일정 칸만 쓴다 */
  const LT = await legacyTasks(env, now), on = LT.on;
  let tasks = LT.tasks, tasksTs = LT.ts;
  const NL = function (x) { return on ? refNo(x.id) + ' ' + cut(itemTitle(x), 60) : '지시 #' + x.id + ' ' + cut(first(x.text), 60); };
  /* 지시함: 열린 것 + 어제(한국 날짜)부터 끝난 것. 시험 지시는 뺀다 */
  const since = dayMs(yday) - 9 * 3600000;
  /* [123] 검수: 열린 것과 어제 끝난 것을 한 조회(LIMIT 80)로 받아 끝난 지시가 많은 날(어제 120건 중 114건) 빠졌음 → 따로 센다.
     어제 끝난 것은 한국 날짜 하루 범위 [since, since+24h) 로 전부(LIMIT 1000, 개수는 add() 가 more 로 셈) */
  const ir = await env.DB.prepare('SELECT id, text, ' + (on ? 'title, ' : '') + "status, done_ts, result, decide_json, answer FROM agent_inbox WHERE test = 0 AND status IN ('decide', 'doing', 'taken', 'wait', 'stop') ORDER BY id DESC LIMIT 80").all();
  const dr = await env.DB.prepare('SELECT id, text, ' + (on ? 'title, old_refs, ' : '') + "status, done_ts, result FROM agent_inbox WHERE test = 0 AND status = 'done' AND done_ts >= ?1 AND done_ts < ?2 ORDER BY id DESC LIMIT 1000").bind(since, since + 86400000).all();
  const inbox = ((ir && ir.results) || []).concat((dr && dr.results) || []);
  const chat = await chatRows(env, null);
  const lastRep = {}; chat.forEach(function (m) { if (m.inbox_id && m.who !== 'me' && !m.test) lastRep[m.inbox_id] = m.text; });
  const sec = function (key, title) { return { key: key, title: title, items: [], more: 0 }; };
  const add = function (s, it) { if (s.items.length < MAX) s.items.push(it); else s.more++; };
  const S = { decide: sec('decide', '대표님이 정하실 것'), ceo: sec('ceo', '대표님이 직접 하실 일'), today: sec('today', '오늘 일정'), blocked: sec('blocked', '막힌 일'), doing: sec('doing', '진행 중인 일'), done: sec('done', '어제 끝난 일') };

  /* ① 결정: 지시함 결정(답 안 한 것) 먼저, 그다음 작업목록 결정(지시 결정과 같은 번호면 한 번만) */
  const linked = {};
  inbox.filter(function (x) { return x.status === 'decide' && !x.answer; }).reverse().forEach(function (x) {
    let dj = null; if (x.decide_json) { try { dj = JSON.parse(x.decide_json); } catch (e) {} }
    if (dj && dj.task) linked[String(dj.task)] = 1;
    const rec = dj && (dj.options || []).find(function (o) { return o.rec; });
    add(S.decide, { text: on ? refNo(x.id) + ' ' + cut(first(x.result) || itemTitle(x), 64) : cut(first(x.result) || first(x.text), 70), sub: rec ? '추천: ' + rec.key + '안 ' + cut(rec.title, 40) : '', go: { k: 'i', id: x.id } });
  });
  const tAns = await taskAnswers(env, tasksTs); /* [133] 화면 버튼·비서실장이 이미 답한 작업목록 결정은 빼기 */
  (tasks.decide || []).forEach(function (x) {
    if (linked[String(x.n).replace(/^\[|\]$/g, '')] || tAns[nUp(x.n)]) return;
    const r = recLine(x.d);
    add(S.decide, { text: cut(x.title, 70), sub: r ? '추천: ' + r : '', go: { k: 't', n: x.n } });
  });
  /* [222]·[224] 대표님이 직접 하실 일: 중요한 것은 한 줄씩(기한 빠른 순), 나머지는 "외 n건"으로 — 끝낸 것은 빠지고 남은 것만 매일 */
  try {
    const co = ceoOpen((await ceoGet(env)).rows);
    co.filter(function (x) { return x.imp; }).forEach(function (x) { add(S.ceo, { text: (x.who === 'team' ? '할까요? ' : x.who === 'ask' ? '여쭤볼 것: ' : '') + cut(x.t, 110), sub: (x.due ? '기한 ' + mdKo(x.due) : '') + (x.no ? (x.due ? ', ' : '') + '[' + x.no + ']' : '') }); });
    const moreImp = S.ceo.more; S.ceo.more += co.filter(function (x) { return !x.imp; }).length; if (moreImp) S.ceo.more_imp = moreImp;  /* 다섯 줄 넘은 중요한 일 수(외 n건(중요 m건)) */
  } catch (e) {}
  /* ② 오늘 일정: 한국 날짜가 [시작, 끝] 안. 여러 날짜면 며칠째인지 */
  (tasks.sched || []).filter(function (x) { return x.from <= today && today <= x.to; })
    .sort(function (a, b) { return (a.time || '99:99').localeCompare(b.time || '99:99'); })
    .forEach(function (x) {
      const n = Math.round((dayMs(x.to) - dayMs(x.from)) / 86400000) + 1, i = Math.round((dayMs(today) - dayMs(x.from)) / 86400000) + 1;
      add(S.today, { text: (x.time ? x.time + ' ' : '') + cut(x.text, 70), sub: n > 1 ? mdKo(x.from) + '~' + mdKo(x.to) + ', ' + n + '일 중 ' + i + '일째' : '' });
    });
  /* ③ 막힌 일 ④ 진행 중: 작업목록 먼저, 그다음 지시함 진행 중(마지막 보고 한 줄) */
  ['doing', 'wait'].forEach(function (k) { (tasks[k] || []).forEach(function (x) { if (x.blocked) add(S.blocked, { text: cut(x.title, 70), sub: cut(first(x.d).replace(/^(하는 일|왜|무엇을 정하나)\s*[:：]\s*/, ''), 60) }); }); });
  /* [132] 멈춘 일(stop, 스위치 켜진 뒤)은 막힌 일로 */
  inbox.filter(function (x) { return x.status === 'stop'; }).reverse().forEach(function (x) {
    add(S.blocked, { text: NL(x), sub: cut(String(x.result || '멈춤').replace(/^\s*멈춤\s*[:：]\s*/, '멈춤: '), 60) });
  });
  (tasks.doing || []).forEach(function (x) { if (!x.blocked) add(S.doing, { text: cut(x.title, 70), sub: '' }); });
  inbox.filter(function (x) { return x.status === 'doing' || x.status === 'taken'; }).reverse().forEach(function (x) {
    add(S.doing, { text: NL(x), sub: lastRep[x.id] ? '최근 보고: ' + cut(first(lastRep[x.id]), 50) : '' });
  });
  /* ⑤ 어제 끝난 일: 작업목록 완료 날짜가 어제 + 지시함에서 어제 끝난 것 */
  if (on) {
    /* [135] 켜진 뒤: 보관함 줄(옛 작업목록 "완료 (어제 날짜") + 지시함에서 어제 끝난 것. 같은 일(같은 [번호]·옛 #↔[ ] 짝)은 한 번만,
       아직 열린 항목의 옛 번호(old_refs)를 가리키는 끝난 옛 지시는 뺀다(예 #84 → [143] 대기) */
    (await doneYday(env, inbox, yday)).forEach(function (it) { add(S.done, it); });
  } else {
    const seen = {};
    (tasks.recent || []).concat(tasks.done || []).forEach(function (x) {
      if (x.doneDay !== yday || seen[x.n]) return; seen[x.n] = 1;
      add(S.done, { text: cut(x.title, 70), sub: '' });
    });
    inbox.filter(function (x) { return x.status === 'done' && x.done_ts && kstDay(x.done_ts) === yday; }).reverse().forEach(function (x) {
      add(S.done, { text: '지시 #' + x.id + ' ' + cut(first(x.text), 50), sub: x.result ? cut(x.result, 60) : '' });
    });
  }

  const sections = [S.decide, S.ceo, S.today, S.blocked, S.doing, S.done];
  const notes = [];
  if (!tasksTs) notes.push('작업목록을 아직 받지 못했습니다. 컴퓨터가 켜지면 채워집니다.');
  else if (now - tasksTs > BRIEF_STALE_MS) notes.push('작업목록이 ' + Math.floor((now - tasksTs) / 3600000) + '시간째 새로 오지 않았습니다. 컴퓨터가 꺼져 있었다면 아래 내용이 조금 늦을 수 있습니다.');
  const empty = !sections.some(function (s) { return s.items.length || s.more; });
  return { day: today, day_ko: dayKo(today), at: now, notes: notes, sections: sections, empty: empty, tasks_ts: tasksTs };
}
/* [135] 어제 끝난 일(스위치 켜진 뒤). doneRows = 어제(한국 날짜) 끝난 지시함 행(status done, 시험 아님).
   ① 보관함(agent_tasks 'archive') 줄 "[112] 제목 — 완료 (2026-12-17, …)" 중 완료 날짜가 어제인 것 — 바꿔 탄 전날 끝난 옛 작업목록 일
   ② 지시함 행. 같은 일은 한 번만: 같은 [번호], 보관함 줄 속 "지시 #M", 지시 글의 버튼 번호("[작업목록] [N] …")·[번호] 하나, 새 행의 옛 번호(old_refs)
   ③ 끝난 옛 지시(134 미만)·보관함 줄이 아직 열린 항목의 옛 번호(old_refs)를 가리키면 뺀다(그 일은 아직 안 끝남)
   돌려줌: [{ text, sub }] — 보관함 줄 먼저(보관본 위→아래), 그다음 지시함(예전처럼 번호 작은 것부터) */
export async function doneYday(env, doneRows, yday) {
  const refsOf = function (s) { return String(s || '').split(',').map(function (r) { return r.replace(/\s+/g, ''); }).filter(Boolean); };
  /* 열린 항목의 옛 번호 */
  const openRef = {};
  try {
    const r = await env.DB.prepare("SELECT old_refs FROM agent_inbox WHERE status NOT IN ('done', 'cancel', 'moved') AND test = 0 AND old_refs IS NOT NULL AND old_refs != '' LIMIT 400").all();
    ((r && r.results) || []).forEach(function (x) { refsOf(x.old_refs).forEach(function (k) { openRef[k] = 1; }); });
  } catch (e) {}
  /* 보관함 어제 완료 줄 */
  let arch = [];
  try {
    const ar = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'archive'").first();
    String((ar && ar.v) || '').split('\n').forEach(function (l) {
      const m = l.match(/^\[([^\]\n]{1,20})\]\s*(.*)$/);
      if (!m) return;
      const i = m[2].indexOf(' — 완료');
      if (i < 0) return;
      const st = m[2].slice(i + 3), dm = st.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (!dm || dm[1] + '-' + dm[2] + '-' + dm[3] !== yday) return;
      const ids = []; l.replace(/지시\s*#\s*(\d{1,7})/g, function (_, n) { ids.push(Number(n)); return _; });
      /* 2026-12-20 [140] 검수: 붙은 옛 지시 결과("…재검수만 남아 멈춤")가 끝난 일 아래 보였음 → 보관함 줄 자체 설명을 먼저 쓴다.
         "완료 (날짜, 설명)" 이면 날짜 뒤 설명(닫는 괄호 앞까지, 안 닫혔으면 끝까지), "완료: 설명" 이면 ': ' 뒤. 비었으면 아래에서 지시 결과를 빌림 */
      const stc = st.replace(/\s*\[(집 컴|사무실 컴)\]\s*$/, '');
      const sm = stc.match(/^완료\s*\(\s*\d{4}-\d{2}-\d{2}\s*[,，]?\s*([^)]*)/) || stc.match(/^완료\s*[:：]\s*(.*)$/);
      arch.push({ n: m[1].trim(), title: m[2].slice(0, i).trim(), ids: ids, sub: sm ? cut(sm[1], 60) : '' });
    });
  } catch (e) {}
  const out = [], byN = {}, byId = {}, taken = {};
  arch = arch.filter(function (a) {
    if (byN[a.n] || openRef['[' + a.n + ']']) return false;
    byN[a.n] = a; a.ids.forEach(function (id) { if (!byId[id]) byId[id] = a; }); return true;
  });
  /* 지시함 행 → 가리키는 [번호]들 */
  const rowNs = function (x) {
    const ns = [];
    refsOf(x.old_refs).forEach(function (k) { const m = k.match(/^\[(.+)\]$/); if (m) ns.push(m[1]); });
    if (Number(x.id) < ITEM_BASE) {
      const bt = btnParse(x.text);
      if (bt && bt.n) ns.push(String(bt.n).trim());
      else {
        const all = String(x.text || '').match(/\[(\d{1,3}(?:-[A-Za-z0-9]{1,4})?)\]/g) || []; const u = all.filter(function (v, k) { return all.indexOf(v) === k; });
        if (u.length === 1) ns.push(u[0].slice(1, -1));
        else {
          /* 2026-12-20 [140] 검수: #108 처럼 글에 [번호]가 없고 결과가 "[133] 완료: …" 로 시작하면 보관함 [133] 과 두 번 나왔음 → 결과 맨 앞 [번호]를 쓴다 */
          const rm = String(x.result || '').match(/^\s*\[(\d{1,3}(?:-[A-Za-z0-9]{1,4})?)\]/);
          if (rm) ns.push(rm[1]);
        }
      }
    }
    return ns;
  };
  const rows = [], seenTxt = {};
  (doneRows || []).filter(function (x) { return x.status === 'done' && x.done_ts && kstDay(x.done_ts) === yday; })
    .sort(function (a, b) { return a.id - b.id; }).forEach(function (x) {
      const ns = rowNs(x), old = Number(x.id) < ITEM_BASE;
      /* ③ 열린 항목이 이 옛 지시(또는 그 [번호])를 옛 번호로 들고 있으면 아직 안 끝난 일 */
      if (old && (openRef['#' + x.id] || ns.some(function (n) { return openRef['[' + n + ']']; }))) return;
      /* 2026-12-20 [140] 검수: [144]·[145] 처럼 같은 글을 두 번 보낸 지시가 둘 다 나왔음 → 글(공백 정리) 앞 120자가 같으면 번호 작은 것 하나만 */
      const tk = String(x.text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      if (tk.length >= 20) { if (seenTxt[tk]) return; seenTxt[tk] = 1; } /* "확인" 같은 짧은 글은 다른 일이어도 같을 수 있어 안 합침 */
      /* ② 보관함 줄과 같은 일이면 그 줄에 붙임(결과 한 줄만 빌림) */
      let a = byId[x.id] || null;
      refsOf(x.old_refs).forEach(function (k) { const m = k.match(/^#(\d+)$/); if (!a && m && byId[Number(m[1])]) a = byId[Number(m[1])]; });
      ns.forEach(function (n) { if (!a && byN[n]) a = byN[n]; });
      if (a) { if (!a.sub && x.result) a.sub = cut(x.result, 60); return; }
      /* 지시함끼리 같은 [번호]면 한 번만 */
      if (ns.some(function (n) { return taken[n]; })) return;
      ns.forEach(function (n) { taken[n] = 1; });
      rows.push({ text: refNo(x.id) + ' ' + cut(itemTitle(x), 50), sub: x.result ? cut(x.result, 60) : '' });
    });
  arch.forEach(function (a) { out.push({ text: '[' + a.n + '] ' + cut(a.title, 60), sub: a.sub }); });
  return out.concat(rows);
}
/* ===================== 비서실장에게 묻기 (2026-12-17 지시 #94 [123], 결정 C 의 앞 절반) =====================
   서버가 작업목록·지시 기록(브리핑과 같은 재료)만 보고 바로 답한다. 유료 인공지능 없음, 아무것도 저장하지 않는다(본부팀 보고에도 안 씀).
   답 모양: { head: 첫 줄, groups: [{ key, title, items:[{text, sub, go}], more }], notes: [], unknown: 모르는 질문이면 true([124] 넘기기 버튼 자리) }
   글자는 화면에서 textContent 로만 넣는다(HTML 로 넣지 않음). */
const ASK_MAX = 200, ASK_LIST = 10;
const TASK_ST = { wait: '대기 중', doing: '진행 중', decide: '대표님 결정을 기다리는 중', done: '완료', recent: '완료' };
const INBOX_ASK = { sent: '컴퓨터가 가져가길 기다리는 중', taken: '컴퓨터가 받아 둔 상태', wait: '앞 일이 끝나길 기다리는 중', answered: '답을 받은 상태', doing: '진행 중', decide: '대표님 결정을 기다리는 중', stop: '멈춘 상태' };
/* 작업목록 본문 줄 중 대표님이 읽을 줄(담당 메모는 뺀다) */
function taskLines(d) {
  return String(d || '').split('\n').map(function (t) { return t.trim(); })
    .filter(function (t) { return t && !/^담당\s*메모/.test(t); }).slice(0, 2).map(function (t) { return cut(t, 110); });
}
function askNorm(q) { return String(q == null ? '' : q).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim(); }
/* 질문 → 무엇을 묻는지. 번호가 제일 구체적이라 먼저 본다 */
export function askIntent(q) {
  const t = askNorm(q);
  let m = t.match(/(?:지시|#)\s*(?:#\s*)?(\d{1,6})/) || t.match(/(\d{1,6})\s*번?\s*지시/);
  if (m) return { k: 'inbox', id: Number(m[1]) };
  m = t.match(/\[\s*(\d{1,4}(?:-\d{1,2})?)\s*\]/) || t.match(/(?:^|[^\d/.:~-])(\d{1,4}(?:-\d{1,2})?)\s*번/) || t.match(/^(?:작업\s*)?(?:번호\s*)?(\d{1,4}(?:-\d{1,2})?)\s*(?:은|는|이|가)?\s*[?？]?$/);
  if (m) return { k: 'task', n: m[1] };
  if (/정할|정하실|결정|골라|고를/.test(t)) return { k: 'decide' };
  if (/막힌|막힘|막혔|막혀|멈춘/.test(t)) return { k: 'blocked' };
  if (/어제/.test(t)) return { k: 'done' };
  if (/진행\s*중|하고\s*있는|하는\s*중/.test(t)) return { k: 'doing' };
  if (/오늘|일정|할\s*일|뭐\s*해|스케줄/.test(t)) return { k: 'today' };
  if (/끝난|끝낸|완료/.test(t)) return { k: 'done' };
  if (/브리핑|요약|정리해/.test(t)) return { k: 'brief' };
  m = t.match(/(?:^|[^\d/.:~-])(\d{1,4})(?![\d/.:~-])/);
  if (m && t.length <= 30 && /어떻게|됐|되었|상태|상황|진행|뭐야|알려|봐 ?줘|확인/.test(t)) return { k: 'task', n: m[1] };
  return { k: 'unknown' };
}
function nKey(n) { return String(n || '').replace(/^\[|\]$/g, '').trim(); }
async function askTask(env, n) {
  /* [132-5] 켜진 뒤: 번호(134~)·옛 작업목록 번호([128]) 모두 한 목록에서 찾는다 */
  if (await itemsOn(env)) {
    const k = nKey(n), id = await resolveNo(env, /^\d+$/.test(k) && Number(k) >= ITEM_BASE ? k : '[' + k + ']');
    if (id) return await askInbox(env, id);
    return { head: '그 번호가 없습니다.', groups: [], notes: ['오래전에 끝난 옛 작업은 보관함(작업목록_보관_2026-12.md)에 있습니다.'] };
  }
  let tasks = {};
  const tr = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind('list').first();
  if (tr) { try { tasks = JSON.parse(tr.v) || {}; } catch (e) {} }
  const want = nKey(n);
  let hit = null, where = '', maxN = 0;
  ['decide', 'doing', 'wait', 'done', 'recent'].forEach(function (k) {
    (tasks[k] || []).forEach(function (x) {
      const xn = nKey(x.n), v = parseInt(xn, 10);
      if (v > maxN) maxN = v;
      if (!hit && xn === want) { hit = x; where = k; }
    });
  });
  /* [123] 검수: 작업목록의 상태 원문(끝 컴퓨터 표시 뗀 것). 네 칸·완료 날짜 목록에 없으면(보류·뺌·"제목 완료…" 같은 부분 남음·앞 10개 밖 완료) 여기서 찾는다 */
  const all = Array.isArray(tasks.all) ? tasks.all : [];
  all.forEach(function (x) { const v = parseInt(nKey(x.n), 10); if (v > maxN) maxN = v; });
  const raw = all.find(function (x) { return nKey(x.n) === want; });
  const stLine = raw && raw.st ? '작업목록 상태: ' + cut(raw.st, 80) : '';
  if (!hit && raw) {
    const s0 = String(raw.st || '');
    let head = want + '번은 작업목록에 "' + cut(s0, 40) + '"(으)로 적혀 있습니다.';
    if (/하지\s*않/.test(s0)) head = want + '번은 하지 않기로 정하고 닫은 일입니다.';
    else if (/^보류/.test(s0)) head = want + '번은 보류해 둔 일입니다.';
    else if (/^뺌/.test(s0)) head = want + '번은 하지 않기로 목록에서 뺀 일입니다.';
    else if (/^완료/.test(s0)) head = want + '번은 끝났습니다.';
    else if (/완료/.test(s0)) head = want + '번은 일부만 끝나고 남은 것이 있습니다.';
    const key = /^보류|^뺌|하지\s*않/.test(s0) ? 'hold' : /^완료/.test(s0) ? 'done' : 'doing';
    return { head: head, groups: [{ key: key, title: '', items: [{ text: '[' + want + '] ' + cut(raw.title, 90), sub: stLine }], more: 0 }], notes: [] };
  }
  if (!hit) {
    const old = parseInt(want, 10) < maxN;
    return { head: '그 번호가 없습니다.', groups: [], notes: old ? ['오래전에 끝난 일은 작업목록에서 빠져 여기서는 찾을 수 없습니다.'] : [] };
  }
  let st = TASK_ST[where] || '';
  if (where === 'wait' && hit.later) st = '나중에 하기로 미뤄 둔 상태';
  if (where === 'doing' && hit.blocked) st = '막혀 있는 상태';
  let head = want + '번은 지금 ' + st + '입니다.';
  if (where === 'done' || where === 'recent') head = want + '번은 ' + (hit.doneDay ? dayKo(hit.doneDay) + '에 ' : '') + (raw && /하지\s*않/.test(raw.st || '') ? '하지 않기로 정하고 닫았습니다.' : '끝났습니다.');
  const it = { text: '[' + want + '] ' + cut(hit.title, 90), sub: stLine };
  if (where === 'decide') { const r = recLine(hit.d); it.sub = r ? '추천: ' + r : stLine; it.go = { k: 't', n: hit.n }; }
  const items = [it];
  if (where !== 'decide') taskLines(hit.d).forEach(function (t) { items.push({ text: t, sub: '' }); });
  return { head: head, groups: [{ key: where === 'recent' ? 'done' : where, title: '', items: items, more: 0 }], notes: [] };
}
async function askInbox(env, id) {
  const on = await itemsOn(env);
  if (on) await ordEnsure(env);
  const x = await env.DB.prepare('SELECT id, ts, text, ' + (on ? 'title, end_kind, later, ' : '') + 'status, done_ts, result, test, decide_json, answer FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!x) return { head: '그 번호가 없습니다.', groups: [], notes: [] };
  /* [132] 옮겨진 옛 지시는 새 번호를 알려 준다 */
  if (x.status === 'moved') {
    let to = null; try { await ordEnsure(env); to = await env.DB.prepare('SELECT moved_to FROM agent_inbox WHERE id = ?1').bind(id).first(); } catch (e) {}
    return { head: '지시 ' + x.id + '번은 ' + (to && to.moved_to ? '[' + to.moved_to + ']번으로 옮겼습니다.' : '새 목록으로 옮겼습니다.'), groups: [], notes: [] };
  }
  const nm = on ? refNo(x.id) + '번은 ' : '지시 ' + x.id + '번은 ';
  let head = nm + '지금 ' + (on && x.status === 'sent' && x.later ? '나중에 하기로 미뤄 둔 상태' : INBOX_ASK[x.status] || INBOX_STATUS[x.status] || x.status) + '입니다.';
  if (x.status === 'done') head = nm + (x.done_ts ? dayKo(kstDay(x.done_ts)) + '에 ' : '') + '끝났습니다.';
  else if (x.status === 'cancel') head = nm + (on && x.end_kind === 'out' ? '목록에서 뺐습니다.' : on && x.end_kind === 'hold' ? '보류해 두었습니다.' : '취소했습니다.');
  else if (x.answer && (x.status === 'answered' || x.status === 'decide')) head = nm + (x.answer === '보류' ? '대표님이 보류로 두셨습니다.' : ansOpinion(x.answer) ? '대표님이 의견을 글로 보내셨고, 컴퓨터가 그 의견대로 이어서 진행합니다.' : '대표님이 ' + cut(x.answer, 10) + '안으로 정하셨고, 컴퓨터가 이어서 진행합니다.');
  const items = [{ text: on ? refNo(x.id) + ' ' + cut(itemTitle(x), 90) : '지시: ' + cut(first(x.text), 90), sub: kstDay(x.ts) ? '보낸 날 ' + dayKo(kstDay(x.ts)) : '' }];
  if (x.result) items.push({ text: '결과: ' + cut(x.result, 110), sub: '' });
  const rep = await env.DB.prepare("SELECT text, ts FROM agent_chat WHERE inbox_id = ?1 AND who != 'me' AND test = 0 ORDER BY id DESC LIMIT 1").bind(x.id).first();
  if (rep && rep.text && (!x.result || first(rep.text).indexOf(x.result.slice(0, 20)) < 0)) items.push({ text: '최근 보고: ' + cut(first(rep.text), 110), sub: '' });
  if (x.status === 'decide' && !x.answer) items[0].go = { k: 'i', id: x.id };
  const notes = x.test ? ['시험으로 보낸 지시입니다.'] : [];
  return { head: head, groups: [{ key: x.status === 'decide' ? 'decide' : x.status === 'done' ? 'done' : 'doing', title: '', items: items, more: 0 }], notes: notes };
}
export async function askAnswer(env, q, now) {
  /* [232] '할일8 …무슨 말' — 비서실장이 꺼져 있어도 적어 둔 설명으로 답 */
  const cq = String(q || '').match(/^할일(\d{1,5})(?!\d)/);
  if (cq) { const x = (await ceoGet(env)).rows.find(function (r) { return r.id === num(cq[1]); }); if (x && x.why) return ceoPlain(x); }
  const dq = String(q || '').match(/^결정 (\S+) .*무슨 말인지/);
  if (dq) {
    const x = (await decisionList(env)).find(function (r) { return r.target === dq[1]; }), f = (x && x.info) || null;
    if (x) return { head: '‘' + x.title + '’ 이건 이런 거예요.', groups: [{ key: 'decide', title: '', more: 0, items: (f ? [['왜 정하나요', f.why || f.what.join(' ')], ['안 정하면', f.miss], ['걸리는 시간', f.mins]] : []).filter(function (p) { return p[1]; }).map(function (p) { return { text: p[0] + ': ' + p[1], sub: '' }; })
      .concat(x.options.map(function (o) { return { text: o.key + '안 ' + o.title + (o.rec ? ' (추천)' : ''), sub: o.desc || '' }; })).concat(f && f.rec_why ? [{ text: '추천 이유: ' + f.rec_why, sub: '' }] : []) }], notes: [] };
  }
  const it = askIntent(q);
  if (it.k === 'task') return await askTask(env, it.n);
  if (it.k === 'inbox') return await askInbox(env, it.id);
  if (it.k === 'unknown') return { head: '아직 이 질문은 바로 답을 못 해요.', groups: [], notes: [], unknown: true };
  const br = await buildBrief(env, now, ASK_LIST);
  const S = {}; br.sections.forEach(function (s) { S[s.key] = s; });
  const cnt = function (s) { return s.items.length + s.more; };
  const g = function (s, title) { return { key: s.key, title: title || '', items: s.items, more: s.more, more_imp: s.more_imp || 0 }; };
  const yday = dayKo(kstDay(Number(now) - 86400000));
  let head = '', groups = [];
  if (it.k === 'decide') { head = cnt(S.decide) ? '정하실 것이 ' + cnt(S.decide) + '건 있습니다.' : '지금 정하실 것은 없습니다.'; if (cnt(S.decide)) groups = [g(S.decide)]; }
  else if (it.k === 'blocked') { head = cnt(S.blocked) ? '막힌 일이 ' + cnt(S.blocked) + '건 있습니다.' : '막힌 일은 없습니다.'; if (cnt(S.blocked)) groups = [g(S.blocked)]; }
  else if (it.k === 'done') { head = cnt(S.done) ? '어제(' + yday + ') 끝난 일은 ' + cnt(S.done) + '건입니다.' : '어제(' + yday + ') 끝난 일은 없습니다.'; if (cnt(S.done)) groups = [g(S.done)]; }
  else if (it.k === 'doing') { head = cnt(S.doing) ? '진행 중인 일이 ' + cnt(S.doing) + '건 있습니다.' : '지금 진행 중인 일은 없습니다.'; if (cnt(S.doing)) groups = [g(S.doing)]; }
  else if (it.k === 'today') {
    const a = cnt(S.today), b = cnt(S.doing);
    head = a || b ? '오늘(' + br.day_ko + ') 일정 ' + a + '건, 진행 중인 일 ' + b + '건입니다.' : '오늘(' + br.day_ko + ')은 일정도, 진행 중인 일도 없습니다.';
    if (cnt(S.ceo)) { head += ' 대표님이 직접 하실 일 ' + cnt(S.ceo) + '건도 있어요.'; groups.push(g(S.ceo, '대표님이 직접 하실 일')); }
    if (a) groups.push(g(S.today, '오늘 일정'));
    if (b) groups.push(g(S.doing, '진행 중인 일'));
  } else {
    head = br.day_ko + ' 요약입니다.';
    groups = [{ key: 'brief', title: '', items: br.sections.map(function (s) { return { text: s.title + ' ' + cnt(s) + '건', sub: '' }; }), more: 0 }];
  }
  return { head: head, groups: groups, notes: br.notes || [] };
}
/* 본부팀 보고에 올릴 글(줄글). 빈 칸은 빼고, 다 비면 "오늘 급한 건 없습니다" */
export function briefText(br) {
  const L = ['아침 브리핑, ' + br.day_ko];
  (br.notes || []).forEach(function (t) { L.push(t); });
  if (br.empty) L.push('오늘 급한 건 없습니다.');
  else br.sections.forEach(function (s) {
    if (!s.items.length && !s.more) return;
    L.push('', s.title + ' ' + (s.items.length + s.more) + '건');
    s.items.forEach(function (it) { L.push('- ' + it.text + (it.sub ? ' (' + it.sub + ')' : '')); });
    if (s.more) L.push('- 외 ' + s.more + '건' + (s.more_imp ? '(중요 ' + s.more_imp + '건)' : ''));
  });
  return L.join('\n').slice(0, 2000);
}
/* 아침 9시 자동 작업 끝에서 부른다. 같은 한국 날짜에 두 번 올리지 않는다(agent_tasks 'brief-날짜' 한 줄 먼저 차지) */
export async function postMorningBrief(env, now) {
  if (!env || !env.DB) return null;
  now = Number(now) || Date.now();
  const k = 'brief-' + kstDay(now);
  const got = await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, '', 0) ON CONFLICT(k) DO NOTHING RETURNING k").bind(k, Date.now()).first();
  if (!got) return { skip: k };
  const br = await buildBrief(env, now);
  const text = briefText(br);
  await env.DB.prepare('INSERT INTO agent_chat (ts, pc, who, inbox_id, text, test) VALUES (?1, ?2, ?3, ?4, ?5, 0)').bind(Date.now(), '', 'brief', null, text).run();
  await env.DB.prepare("UPDATE agent_tasks SET v = ?1 WHERE k = ?2").bind(String(text.length), k).run();
  try { await env.DB.prepare("DELETE FROM agent_tasks WHERE k LIKE 'brief-%' AND ts < ?1").bind(Date.now() - 40 * 86400000).run(); } catch (e) {}
  return { k: k, len: text.length };
}

/* ===================== 비서실장 세션·팀 멈춤 (2026-12-18 [127], [126] 합침) =====================
   - 비서실장 대화: 화면 "비서실장에게" 칸(op secsend)·텔레그램 "비서실장 …"(/api/tg-hook) → D1 agent_sec(sent).
     늘 켜 둔 비서실장 세션의 채널(sites-tools/agentlog/secretary-channel.mjs)이 2초마다 ev 'sec-claim' 으로 가져가고(taken, 화면 "읽는 중…"),
     ev 'sec-reply' 로 답한다. 비서실장 세션이 30초 넘게 안 오면(꺼짐) 서버가 기본 답(askAnswer)으로 대신 답한다.
   - 팀 멈춤: agent_tasks 'ctl-<팀>' = {seq, ack, ack_ts, ack_pc, stop_ts, paused, paused_ts}. 화면 op 'ctl'·비서실장 ev 'ctl-set' 이 바꾸고,
     본부팀 채널(inbox-channel.mjs)이 3초마다 ev 'ctl' 로 읽는다. 새 seq 면 하던 일을 끊고 ev 'ctl-ack'. paused 면 새 지시를 안 가져간다.
   - 멈춤([252]): 진행 중 지시가 있는데 10분 넘게 활동이 없으면 팀이 스스로 두 번 살펴보고, 안 되면 다시 켜서 이어 한다. 그래도 안 될 때만 빨간 표시 + 텔레그램 한 번(healStep).
   - 순서 바꾸기: agent_inbox.ord(없으면 id). 가져가기는 ORDER BY COALESCE(ord, id), id. 'sent'·'wait' 만 옮긴다. 화면 버튼은 [129]. */
const SEC_ON_MS = 30 * 1000, SEC_LATE_MS = 180 * 1000, SEC_MAX_TEXT = 500, SEC_ANS_MAX = 3000, SEC_HIST = 20;
const CHECK_EVERY_MS = 60 * 1000, HB_EVERY_MS = 10 * 1000;
export const TEAMS = { bonbu1: { label: '본부1팀', card: 'main' }, bonbu2: { label: '본부2팀', card: 'bonbu2' },
  bonbu3: { label: '본부3팀', card: 'secretary' } }; /* [281] 비서실장 자리를 이어받은 팀 — 카드 열쇠말은 옛 것 그대로(사진·영상·목소리·지난 기록이 이어지게) */
const SEC_OFF_NOTE = '지금 답할 팀이 없어 기본 답이에요.', SEC_LATE_NOTE = '답이 늦어져 기본 답을 먼저 드려요.';
let SEC_READY = false, ORD_READY = false, LAST_CHECK = 0;
async function secEnsure(env) {
  if (SEC_READY) return true;
  try {
    await env.DB.prepare('CREATE TABLE IF NOT EXISTS agent_sec (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, src TEXT NOT NULL, text TEXT NOT NULL, status TEXT NOT NULL, taken_ts INTEGER, answer TEXT, answer_ts INTEGER, aj TEXT, fb INTEGER NOT NULL DEFAULT 0, tg_uid INTEGER, test INTEGER NOT NULL DEFAULT 0)').run();
    /* [281] 어느 팀이 맡아 답하는지(team·apc). 비서실장 창이 답한 옛 줄은 비어 있음 */
    const cols = ((await env.DB.prepare('PRAGMA table_info(agent_sec)').all()).results || []).map(function (x) { return x.name; });
    for (const c of ['team', 'apc']) if (cols.indexOf(c) < 0) { try { await env.DB.prepare('ALTER TABLE agent_sec ADD COLUMN ' + c + ' TEXT').run(); } catch (e) {} }
    SEC_READY = true; return true;
  } catch (e) { return false; }
}
/* 순서 열: 처음 한 번 붙인다(이미 있으면 건너뜀). 순서 열이 없어도 가져가기는 예전 순서로 돈다(claimNext)
   [128] 팀 열(agent_inbox.team·wait_on, agent_log.team)과 잠금 표(agent_lock)도 여기서 같이 만든다. 열 목록을 먼저 읽어 없는 것만 붙인다 */
async function ordEnsure(env) {
  if (ORD_READY) return;
  const has = async function (t) {
    try { return ((await env.DB.prepare('PRAGMA table_info(' + t + ')').all()).results || []).map(function (x) { return x.name; }); } catch (e) { return null; }
  };
  const add = async function (t, cols, want) {
    for (const w of want) { if (cols && cols.indexOf(w[0]) >= 0) continue; try { await env.DB.prepare('ALTER TABLE ' + t + ' ADD COLUMN ' + w[0] + ' ' + w[1]).run(); } catch (e) {} }
  };
  await add('agent_inbox', await has('agent_inbox'), [['ord', 'INTEGER'], ['rs', 'INTEGER'] /* 다시 시작한 지시 표시 */, ['team', 'TEXT'], ['wait_on', 'TEXT'], ['steps', 'TEXT'] /* [133] 단계 표시 */,
    /* [132] 한 목록: 제목·본문·옛 번호("#101,[128]")·종류(order|task|decide)·하위 결정의 위 항목(132-D1 → 132)·나중에·맡을 담당·마지막으로 손댄 시각·옮겨 간 새 번호·끝난 종류(done|cancel|out|hold)·어디서 왔나(web|sec|team|migrate) */
    ['title', 'TEXT'], ['body', 'TEXT'], ['old_refs', 'TEXT'], ['kind', 'TEXT'], ['parent', 'TEXT'], ['later', 'INTEGER'], ['owner', 'TEXT'], ['touch_ts', 'INTEGER'], ['moved_to', 'INTEGER'], ['end_kind', 'TEXT'], ['src', 'TEXT'],
    /* [159] 컴퓨터 전용: '' | 'home'(집 컴) | 'office'(사무실 컴) — 그 컴퓨터 채널만 가져간다 */
    ['pc_only', 'TEXT'],
    /* [163] 지시에 붙인 사진 번호 목록(JSON, agent_file.id) */
    ['att', 'TEXT']]);
  await add('agent_log', await has('agent_log'), [['team', 'TEXT']]);
  try { await env.DB.prepare('CREATE TABLE IF NOT EXISTS agent_lock (k TEXT PRIMARY KEY, kind TEXT NOT NULL, team TEXT NOT NULL, pc TEXT, inbox_id INTEGER, label TEXT, files TEXT, ts INTEGER NOT NULL, exp INTEGER NOT NULL)').run(); } catch (e) {}
  ORD_READY = true;
}
const ORD_BY = 'ORDER BY COALESCE(ord, id), id';

/* ===================== [132] 지시함과 작업목록을 한 목록으로 — 서버 바탕 (2026-12-18, 설계 sites-tools/docs/132_한목록_설계.md ①·③) =====================
   - 새 표 없이 agent_inbox 에 칸을 붙인다(ordEnsure). 번호 134 부터가 새 항목, 134 미만은 옛 지시 번호.
   - 스위치 agent_tasks 'items-on'(v='1' 이면 켜짐). 꺼져 있으면 모든 길이 예전과 같은 결과를 낸다(새 칸·touch_ts·'lv' 는 써도 화면·응답은 그대로).
   - 상태 값은 옛 값 그대로 + 새 값 stop(멈춤)·moved(옮겨진 옛 행). 이름은 st6() 하나: 대기/진행 중/다음 단계 대기/결정 필요/멈춤/완료.
   - 상태 바꾸는 길은 itemSet 하나(agent_inbox 의 status 를 바꾸는 UPDATE 는 여기에만 있다).
     켜져 있으면: 진행 중으로 들어가는 건 팀이 가져갈 때만(claim, 팀당 taken+doing+answered 3건까지, 결정 답 answered 는 예외),
     끝난 일(done·cancel·moved)은 되돌리지 않는다. 바뀔 때마다 touch_ts 와 agent_tasks 'lv'(목록 판 번호) +1. */
const ITEM_BASE = 134, TEAM_MAX_PROG = 3;
const IN_PROG = ['taken', 'doing', 'answered'], END_ST = ['done', 'cancel', 'moved'];
const END_LABEL = { done: '완료', cancel: '취소', out: '뺌', hold: '보류' };
/* itemSet 이 같이 바꿀 수 있는 칸(이 밖의 이름은 오류) */
const ITEM_COLS = { pc_only: 1, result: 1, done_ts: 1, pc: 1, taken_ts: 1, team: 1, wait_on: 1, ord: 1, rs: 1, answer: 1, answer_note: 1, answer_ts: 1, answer_sent: 1, end_kind: 1, later: 1, moved_to: 1, decide_json: 1 };
/* [159] 컴퓨터 전용 값 고르기: ''·없음 → '', 집 컴·home·DESKTOP-KDL8SBO → 'home', 사무실 컴·office·DESKTOP-1QD5DE9 → 'office'. 모르는 값은 undefined */
const PC_ONLY_IN = { '': '', '없음': '', none: '', home: 'home', '집': 'home', '집 컴': 'home', '집컴': 'home', 'desktop-kdl8sbo': 'home', office: 'office', '사무실': 'office', '사무실 컴': 'office', '사무실컴': 'office', 'desktop-1qd5de9': 'office' };
function pcOnlyKey(v) { if (v == null) return ''; const k = String(v).trim().toLowerCase(); return Object.prototype.hasOwnProperty.call(PC_ONLY_IN, k) ? PC_ONLY_IN[k] : undefined; }
function pcOnlyLabel(v) { return v ? (PC_LABEL[v] || v) + ' 전용' : ''; }
/* 가져가기 거르기(SQL 조각): 전용 표시가 없거나 이 컴퓨터 것만. pc 는 서버가 키로 정한 값(home·office)뿐이라 글자만 확인하고 넣는다 */
function pcOnlySql(pc) { return /^[a-z]{1,20}$/.test(pc || '') ? "AND COALESCE(pc_only, '') IN ('', '" + pc + "') " : "AND COALESCE(pc_only, '') = '' "; }
function pcOnlyOk(x, pc) { return !x || !x.pc_only || x.pc_only === pc; }
/* 전용 표시만 바꾸기(상태 그대로) — itemSet 한 길. 끝난 항목은 바꾸지 않는다 */
async function pcOnlySet(env, cur, v, now) {
  if (END_ST.indexOf(cur.status) >= 0 || cur.status === 'moved') return { ok: false, error: '끝난 항목은 바꾸지 않습니다' };
  return await itemSet(env, cur.id, cur.status, 'web', { on: true, from: [cur.status], set: { pc_only: v || null }, now: now });
}
async function itemsOn(env) {
  try { const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'items-on'").first(); return !!(r && String(r.v) === '1'); } catch (e) { return false; }
}
async function lvGet(env) {
  try { const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'lv'").first(); return num(r && r.v) || 0; } catch (e) { return 0; }
}
async function lvBump(env) {
  try { await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('lv', '1', ?1, '', 0) ON CONFLICT(k) DO UPDATE SET v = CAST(COALESCE(CAST(agent_tasks.v AS INTEGER), 0) + 1 AS TEXT), ts = excluded.ts").bind(Date.now()).run(); } catch (e) {}
}
/* 그 팀 진행 중 수(taken+doing+answered) */
async function progCount(env, team) {
  const r = await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status IN ('taken', 'doing', 'answered') AND COALESCE(team, 'bonbu1') = ?1").bind(team).first();
  return (r && r.n) || 0;
}
/* 열린 지시 한도(INBOX_MAX_OPEN)에 세는 수: 꺼져 있으면 예전처럼 보냄·받음·진행 중, 켜져 있으면 받음·진행 중만 */
async function openCount(env) {
  const r = (await itemsOn(env))
    ? await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status IN ('taken','doing')").first()
    : await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status IN ('sent','taken','doing')").first();
  return (r && r.n) || 0;
}
function refNo(id) { return Number(id) >= ITEM_BASE ? '[' + id + ']' : '#' + id; }
/* [252] 대표님(로그인·답·단추)을 기다리는 일: 상태는 wait 그대로, wait_on.ceo = { what, todo(할일 번호), ts, at(이때 스스로 다시 확인), woke } — 깨어나기 전(woke 없음)일 때만 돌려준다 */
function ceoHold(x) { if (!x || x.status !== 'wait' || !x.wait_on || String(x.wait_on).indexOf('"ceo"') < 0) return null; const wo = parseWo(x.wait_on); return wo && wo.ceo && !wo.ceo.woke ? wo.ceo : null; }
/* 상태 이름 하나: k = todo|doing|next|decide|stop|done|moved, label = 화면·작업목록 글자 */
export function st6(x) {
  const s = x && x.status;
  if (s === 'moved') return { k: 'moved', label: '옮김' };
  if (s === 'stop' || (s === 'wait' && /^\s*멈춤/.test(x.result || ''))) return { k: 'stop', label: '멈춤' };
  if (s === 'sent') return x.later ? { k: 'todo', label: '대기(나중에)', later: 1 } : { k: 'todo', label: '대기' };
  if (IN_PROG.indexOf(s) >= 0) return { k: 'doing', label: '진행 중' };
  if (s === 'wait' && ceoHold(x)) return { k: 'next', label: '대표님 기다리는 중', ceo: 1 }; /* [252] */
  if (s === 'wait') return { k: 'next', label: '다음 단계 대기' };
  if (s === 'decide') return { k: 'decide', label: '결정 필요' };
  if (s === 'done' || s === 'cancel') { const e = END_LABEL[x.end_kind] ? x.end_kind : s; return { k: 'done', label: END_LABEL[e], end: e }; }
  return { k: 'todo', label: String(s || '') };
}
/* 상태 바꾸는 길 하나.
   id: 번호(또는 null + o.pick = 고를 행을 내는 SELECT, 코드 안 상수만), to: 옛 상태 값(INBOX_STATUS 키), by: 'pc'|'claim'|'web'|'sec'|'sys'
   o: { from:[지금 상태 허용 목록](없으면 아무 상태), set:{칸: 값}(ITEM_COLS 안), claim, team, ret:'RETURNING 칸', on, now }
   돌려줌: { ok, row } 또는 { ok:false, error } */
async function itemSet(env, id, to, by, o) {
  o = o || {};
  if (!INBOX_STATUS[to]) return { ok: false, error: '상태 값이 맞지 않습니다' };
  await ordEnsure(env);
  const now = o.now || Date.now();
  const on = o.on != null ? !!o.on : await itemsOn(env);
  let from = Array.isArray(o.from) ? o.from.slice() : null, notFrom = null;
  if (on) {
    if (from) from = from.filter(function (s) { return END_ST.indexOf(s) < 0; }); else notFrom = END_ST.slice();
    if (IN_PROG.indexOf(to) >= 0) {
      if (o.claim) {
        const team = TEAMS[o.team] ? o.team : 'bonbu1';
        if ((await progCount(env, team)) >= TEAM_MAX_PROG) return { ok: false, error: teamLabel(team) + '은 진행 중이 이미 ' + TEAM_MAX_PROG + '건입니다' };
      } else if (to !== 'answered') {
        from = (from || IN_PROG).filter(function (s) { return IN_PROG.indexOf(s) >= 0; });
      }
    }
    if (from && !from.length) return { ok: false, error: '그 상태로는 바꿀 수 없습니다' };
  }
  const set = o.set || {};
  const build = function (touch) {
    const binds = [to], cols = ['status = ?1'];
    const P = function (v) { binds.push(v === undefined ? null : v); return '?' + binds.length; };
    Object.keys(set).forEach(function (k) { if (!ITEM_COLS[k]) throw new Error('itemSet col ' + k); cols.push(k + ' = ' + P(set[k])); });
    if (touch) cols.push('touch_ts = ' + P(now));
    let where = o.pick ? 'id = (' + o.pick + ')' : 'id = ' + P(num(id));
    if (from) where += ' AND status IN (' + from.map(P).join(', ') + ')';
    if (o.same_wait) where += ' AND wait_on = ' + P(o.same_wait); /* [252] 읽은 뒤 바뀌었으면(대표님 되돌리기) 가져가지 않음 */
    if (notFrom) where += ' AND status NOT IN (' + notFrom.map(P).join(', ') + ')';
    return env.DB.prepare('UPDATE agent_inbox SET ' + cols.join(', ') + ' WHERE ' + where + ' RETURNING ' + (o.ret || 'id')).bind(...binds);
  };
  /* [132-5] o.stmt: 실행하지 않고 문장만 돌려준다(옮기기 apply 가 한 묶음(batch)으로 한꺼번에 — 전부 되거나 전부 안 되게). 판 번호는 부른 쪽이 올린다 */
  if (o.stmt) return { ok: true, stmt: build(true) };
  /* [167] 바꾸기 전 모습(하던 일이 다른 상태로 빠지면 팀 카드 '하는 일'을 닫으려고). 가져가기(pick)·끝 기록을 직접 남기는 곳(noEnd)은 건너뜀 */
  let prev = null;
  if (!o.pick && !o.noEnd && to !== 'doing' && to !== 'taken') { try { prev = await env.DB.prepare('SELECT id, text, title, status, pc, team, taken_ts, test, later FROM agent_inbox WHERE id = ?1').bind(num(id)).first(); } catch (e) {} }
  let row;
  try { row = await build(true).first(); } catch (e) { row = await build(false).first(); } /* touch_ts 칸을 못 붙였을 때만 예전 모양 */
  if (!row) return { ok: false, error: '바뀌지 않았습니다(이미 다른 상태)' };
  await lvBump(env);
  if (prev && (prev.status === 'doing' || prev.status === 'taken')) { try { await endOpen(env, prev, to, set, now); } catch (e) {} }
  return { ok: true, row: row };
}
/* [167] 진행 중(doing·taken)이던 지시가 대기·나중에·기다림·멈춤·결정 필요·끝 등으로 빠지면 그 팀 카드에 'end' 를 한 번 남긴다.
   이미 닫혀 있으면(마지막 기록이 시작이 아니면) 남기지 않아 겹치지 않는다 */
async function endOpen(env, prev, to, set, now) {
  const team = rowTeam(prev), card = cardOf(team), aid = 'inbox-' + prev.id;
  const lr = await env.DB.prepare('SELECT ev, pc FROM agent_log WHERE agent = ?1 AND aid = ?2 ORDER BY ts DESC, id DESC LIMIT 1').bind(card, aid).first();
  if (!lr || lr.ev !== 'start') return;
  const nm = st6({ status: to, later: set.later != null ? set.later : prev.later, end_kind: set.end_kind }).label || to;
  const why = set.result ? String(set.result) : '';
  await logAdd(env, [now, prev.pc || lr.pc || '', card, 'end', aid, clean(refNo(prev.id) + ' ' + itemTitle(prev), 100), clean(nm + (why && why.indexOf(nm) !== 0 ? ': ' + why : ''), 100), prev.taken_ts || null, prev.taken_ts ? now - prev.taken_ts : null, prev.test ? 1 : 0], team);
}
/* 그 팀(·컴퓨터)의 진행 중 일을 멈춤으로. 꺼져 있으면 예전 모양(대기 + "멈춤…" 글, doing·taken 만), 켜져 있으면 stop(결정 답을 이미 넘긴 answered 도) */
async function stopRows(env, team, pc, why, by) {
  const on = await itemsOn(env);
  const q = on
    ? "SELECT id FROM agent_inbox WHERE (status IN ('doing', 'taken') OR (status = 'answered' AND answer_sent = 1)) AND COALESCE(team, 'bonbu1') = ?1" + (pc ? ' AND pc = ?2' : '') + ' ORDER BY id'
    : "SELECT id FROM agent_inbox WHERE status IN ('doing', 'taken') AND COALESCE(team, 'bonbu1') = ?1" + (pc ? ' AND pc = ?2' : '') + ' ORDER BY id';
  const rs = await env.DB.prepare(q).bind(...(pc ? [team, pc] : [team])).all();
  let n = 0;
  for (const x of (rs && rs.results) || []) {
    const u = await itemSet(env, x.id, on ? 'stop' : 'wait', by || 'sys', { on: on, from: on ? IN_PROG : ['doing', 'taken'], set: { wait_on: null, result: why } });
    if (u.row) { n++; await lockRelease(env, x.id); }
  }
  return n;
}
/* 자동 멈춤 바탕: 채널이 켤 때 만든 boot 값을 팀·컴퓨터마다 기억. 값이 바뀌면(세션이 새로 켜짐) 그 팀·컴퓨터의 진행 중 일 → 멈춤.
   처음 보는 값이거나 스위치가 꺼져 있으면 기록만 한다. [252] 멈춤 대신 저절로 이어서(autoRestart) */
async function bootCheck(env, team, pc, boot, now) {
  const v = String(boot == null ? '' : boot).replace(/[^A-Za-z0-9._-]/g, '').slice(0, 64);
  if (!v) return 0;
  const k = 'boot-' + team + '-' + pc;
  const old = await env.DB.prepare('SELECT v, ts FROM agent_tasks WHERE k = ?1').bind(k).first();
  if (old && old.v === v) { if (now - (num(old.ts) || 0) >= healT(env, 10000)) await env.DB.prepare('UPDATE agent_tasks SET ts = ?1 WHERE k = ?2 AND v = ?3').bind(now, k, v).run(); return 0; }
  /* [252] 앞 창이 방금까지 살아 있었으면(같은 팀 창이 둘) 새로 켜진 것으로 보지 않는다 — 앞 창 신호가 15초 끊기면 그때 이어받음 */
  if (old && now - (num(old.ts) || 0) < healT(env, 15000)) {
    /* 판정이 끝날 때까지(20초) 새 일을 주지 않는다 — 방금 받은 일이 다시 대기로 돌아 두 번 가지 않게(bootWait) */
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts WHERE agent_tasks.v != excluded.v").bind('bootp-' + team + '-' + pc, v, now, pc).run();
    return 0;
  }
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind(k, v, now, pc).run();
  if (!old || !(await itemsOn(env))) return 0;
  await ordEnsure(env);
  /* [252] 전에는 멈춤으로 돌리고 대표님이 [다시 시작]을 눌러야 했다 → 이제 저절로 대기 맨 앞으로 돌려 새 세션이 바로 이어서 한다 */
  return await autoRestart(env, team, pc, now);
}
async function bootWait(env, team, pc, now) {
  const r = await env.DB.prepare('SELECT p.ts FROM agent_tasks p JOIN agent_tasks b ON b.k = ?2 WHERE p.k = ?1 AND p.v != b.v').bind('bootp-' + team + '-' + pc, 'boot-' + team + '-' + pc).first();
  return !!(r && now - (num(r.ts) || 0) < healT(env, 20000));
}
/* 번호 찾기: 134·"134"·"[134]" = 그 번호, "#101" = 옛 지시(옮겨졌으면 새 번호), "[128]" = 옛 작업목록 번호(old_refs) */
async function resolveNo(env, no) {
  const s = String(no == null ? '' : no).trim();
  let m = s.match(/^#\s*(\d{1,7})$/);
  if (m) {
    let x = await env.DB.prepare('SELECT id, status, moved_to FROM agent_inbox WHERE id = ?1').bind(Number(m[1])).first();
    if (x && x.status === 'moved' && x.moved_to) x = { id: x.moved_to };
    return x ? x.id : null;
  }
  m = s.match(/^\[?\s*(\d{1,7})\s*\]?$/);
  if (m && Number(m[1]) >= ITEM_BASE) return Number(m[1]);
  m = s.match(/^\[?\s*([0-9]{1,4}(?:-[A-Za-z0-9]{1,4})?)\s*\]?$/);
  if (m) {
    const r = await env.DB.prepare("SELECT id FROM agent_inbox WHERE status != 'moved' AND (',' || REPLACE(COALESCE(old_refs, ''), ' ', '') || ',') LIKE ?1 ORDER BY id DESC LIMIT 1").bind('%,[' + m[1] + '],%').first();
    return r ? r.id : null;
  }
  return null;
}
/* ev 'item-set' 의 to: 한글 이름(채널 도구 list_set)·옛 값 둘 다 */
const ITEM_TO = {
  '대기': { st: 'sent', later: 0 }, '나중에': { st: 'sent', later: 1 }, '대기(나중에)': { st: 'sent', later: 1 }, '다음 단계 대기': { st: 'wait' }, '결정 필요': { st: 'decide' },
  '멈춤': { st: 'stop' }, '진행 중': { st: 'doing' }, '완료': { st: 'done', end: 'done' }, '뺌': { st: 'cancel', end: 'out' }, '보류': { st: 'cancel', end: 'hold' }, '취소': { st: 'cancel', end: 'cancel' },
  sent: { st: 'sent', later: 0 }, later: { st: 'sent', later: 1 }, wait: { st: 'wait' }, decide: { st: 'decide' }, stop: { st: 'stop' }, doing: { st: 'doing' }, done: { st: 'done', end: 'done' }, cancel: { st: 'cancel', end: 'cancel' }, out: { st: 'cancel', end: 'out' }, hold: { st: 'cancel', end: 'hold' }
};
/* 컴퓨터(채널 도구 list_set)가 상태를 바꾼다 — 스위치가 켜진 뒤에만 불린다 */
async function itemSetEv(env, b, pc, now) {
  await ordEnsure(env);
  const id = num(b.id) || (b.no != null ? await resolveNo(env, b.no) : null);
  const T = ITEM_TO[String(b.to || '').trim()];
  if (!id) return { ok: false, error: '번호가 없거나 찾지 못했습니다' };
  /* [159] pc_only(''·집 컴·사무실 컴)를 같이 주면 전용 표시도 바꾼다. to 없이 pc_only 만 주면 표시만 */
  const po = b.pc_only === undefined ? undefined : pcOnlyKey(b.pc_only);
  if (b.pc_only !== undefined && po === undefined) return { ok: false, error: 'pc_only 는 없음·집 컴·사무실 컴 중 하나' };
  if (!b.to && po !== undefined) {
    const c0 = await env.DB.prepare('SELECT id, status, test FROM agent_inbox WHERE id = ?1').bind(id).first();
    if (!c0) return { ok: false, error: '그 번호가 없습니다' };
    const u0 = await pcOnlySet(env, c0, po, now);
    if (!u0.ok) return u0;
    await chatAdd(env, cardOf(teamOf(b)), id, refNo(id) + (po ? ' ' + pcOnlyLabel(po) + '으로 정했어요' : ' 컴퓨터 전용 표시를 지웠어요'), pc, c0.test);
    return { ok: true, id: id, pc_only: po };
  }
  if (!T) return { ok: false, error: 'to 는 대기·나중에·다음 단계 대기·결정 필요·멈춤·진행 중·완료·뺌·보류·취소 중 하나' };
  const team = teamOf(b);
  const cur = await env.DB.prepare('SELECT id, text, status, pc, team, taken_ts, test, later FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!cur || cur.status === 'moved') return { ok: false, error: '그 번호가 없습니다' };
  if (END_ST.indexOf(cur.status) >= 0) return { ok: false, error: '끝난 일은 되돌리지 않습니다(새 항목으로 넣어 주세요)' };
  const mine = cur.pc === pc && rowTeam(cur) === team;
  if (IN_PROG.indexOf(cur.status) >= 0 && !mine) return { ok: false, error: '다른 팀·컴퓨터가 하는 중입니다' };
  if (T.st === 'doing' && !(mine && IN_PROG.indexOf(cur.status) >= 0)) return { ok: false, error: '진행 중은 팀이 가져갈 때만 됩니다' };
  const result = clean(b.result, 100), set = {};
  /* [132-3] needs 는 134·"134"·"#101"·"[128]" 모두(못 찾은 번호가 있으면 거절) */
  const nd = await resolveNeeds(env, b.needs, id);
  if (nd.bad.length) return { ok: false, error: '앞 일 번호를 찾지 못했습니다: ' + nd.bad.join(', ') };
  const needs = nd.ids;
  if (T.st === 'sent') { set.pc = null; set.taken_ts = null; set.wait_on = null; set.later = T.later; }
  else if (T.st === 'wait') { set.wait_on = JSON.stringify({ repos: [], needs: needs }); set.result = result || (needs.length ? needs.map(refNo).join('·') + ' 뒤' : '다음 단계 대기'); }
  else if (T.st === 'decide') { set.done_ts = now; if (result) set.result = result; const dj = b.decide ? cleanDecide(b.decide) : null; if (dj) { set.decide_json = JSON.stringify(dj); set.answer = null; set.answer_note = null; set.answer_ts = null; set.answer_sent = 0; } }
  else if (T.st === 'stop') set.result = '멈춤: ' + (result || '직접 멈춤');
  else if (T.st === 'done' || T.st === 'cancel') { set.done_ts = now; set.end_kind = T.end; if (result) set.result = result; }
  else if (result) set.result = result;
  if (po !== undefined) set.pc_only = po || null;
  const selfEnd = !!(mine && cur.taken_ts && (T.st === 'done' || T.st === 'decide' || T.st === 'cancel' || T.st === 'stop'));
  const u = await itemSet(env, id, T.st, 'pc', { on: true, set: set, now: now, noEnd: selfEnd }); /* [167] 아래에서 직접 닫는 경우만 빼고 itemSet 이 닫음 */
  if (!u.ok) return u;
  if (T.st !== 'doing') await lockRelease(env, id);
  const nm = st6({ status: T.st, later: T.later, end_kind: T.end }).label;
  await chatAdd(env, cardOf(team), id, refNo(id) + ' 상태를 바꿨어요: ' + nm + (result ? ' — ' + result : ''), pc, cur.test);
  if (selfEnd) {
    await logAdd(env, [now, pc, cardOf(team), 'end', 'inbox-' + id, clean(refNo(id) + ' ' + cur.text, 100), clean(nm + (result ? ': ' + result : ''), 100), cur.taken_ts, now - cur.taken_ts, cur.test ? 1 : 0], team);
  }
  return { ok: true, id: id, status: T.st, label: nm };
}
/* ev 'migrate' {mode:'dry', plan} — 옮기기 계획을 받아 검사만 한다(아무것도 쓰지 않음). apply 는 [132-5] 전까지 막힘.
   plan = { items:[{ title, body, to(대기|나중에|다음 단계 대기|결정 필요|멈춤|진행 중), from_ids:[옛 지시 번호], old_refs:"#101,[128]", owner, kind, parent, needs:[새 번호·"#옛"], note }], counts:{…} }
   새 번호는 계획 순서대로 134, 135, … (dry 출력 한 줄: "134 ← [128]+#101 | 진행 중→멈춤 | 제목") */
async function migrateDry(env, plan) {
  await ordEnsure(env);
  const items = plan && Array.isArray(plan.items) ? plan.items.slice(0, 400) : null;
  if (!items) return { ok: false, error: 'plan.items 가 없습니다' };
  const mx = await env.DB.prepare('SELECT COALESCE(MAX(id), 0) m FROM agent_inbox').first();
  const maxId = (mx && mx.m) || 0;
  const errors = [], lines = [], used = {};
  for (let i = 0; i < items.length; i++) {
    const it = items[i] || {}, no = ITEM_BASE + i;
    const title = clean(it.title, 100), T = ITEM_TO[String(it.to || '').trim()];
    if (!title) errors.push(no + ': 제목 없음');
    if (!T || T.st === 'done' || T.st === 'cancel') errors.push(no + ': 상태(to) 가 맞지 않음 — ' + clean(it.to, 20));
    const ids = (Array.isArray(it.from_ids) ? it.from_ids : []).map(num).filter(Boolean).slice(0, 10);
    let fromName = ids.length ? '' : '작업만';
    for (const fid of ids) {
      if (used[fid]) errors.push(no + ': #' + fid + ' 이 ' + used[fid] + ' 에도 있음'); used[fid] = no;
      const x = await env.DB.prepare('SELECT id, status, result, later, end_kind, test FROM agent_inbox WHERE id = ?1').bind(fid).first();
      if (!x) { errors.push(no + ': #' + fid + ' 없음'); continue; }
      if (x.status === 'moved') errors.push(no + ': #' + fid + ' 은 이미 옮겨짐');
      if (x.test) errors.push(no + ': #' + fid + ' 은 시험 지시');
      if (!fromName) fromName = st6(x).label;
    }
    const refs = String(it.old_refs || '').split(',').map(function (r) { return r.trim(); }).filter(Boolean);
    lines.push(no + ' ← ' + (refs.join('+') || ids.map(function (x) { return '#' + x; }).join('+') || '(새)') + ' | ' + fromName + '→' + (T ? st6({ status: T.st === 'stop' ? 'stop' : T.st, later: T.later }).label : '?') + ' | ' + cut(title, 60));
  }
  const c = plan.counts && typeof plan.counts === 'object' ? plan.counts : {};
  const cn = function (k) { return num(c[k]) || 0; };
  const summary = '짝 ' + cn('pair') + ' · 버튼 지시 붙임 ' + cn('button') + ' · 중복 의심 ' + cn('dup') + ' · 지시만 ' + cn('order_only') + ' · 작업만 ' + cn('task_only') + ' · 상태 다름 ' + cn('diff') + ' · 안 옮김 ' + cn('skip');
  if (maxId >= ITEM_BASE) errors.push('지금 가장 큰 번호가 ' + maxId + ' 라 새 번호를 ' + ITEM_BASE + ' 부터 줄 수 없음');
  return { ok: !errors.length, mode: 'dry', n: items.length, first_no: ITEM_BASE, max_id: maxId, lines: lines, summary: summary, errors: errors.slice(0, 50) };
}
/* ev 'list-md' — 작업목록.md 자동 사본 글(설계 ③). 스위치가 꺼져 있어도 조회는 된다(시험용).
   순서: [일정] → 진행 중·멈춤 → 결정 필요 → 다음 단계 대기 → ## 지금 할 일(대기, 순서대로) → ## 예약(나중에, 시작 날짜순·날짜 미정 뒤, [150]) → ## 끝난 일(최근 14일).
   제목 줄: "## [134] 제목 (옛 #101·[128]) (디자인팀) — 진행 중(본부1팀 3/6 단계) [집 컴]" */
const OWNER_LABEL = {}; AGENT_LIST.forEach(function (a) { OWNER_LABEL[a[0]] = a[1]; });
function mdNo(id) { return Number(id) >= ITEM_BASE ? '[' + id + ']' : '[#' + id + ']'; }
function mdLine(s) { return String(s == null ? '' : s).replace(/\r/g, '').split('\n').map(function (l) { return l.replace(/^(#+)\s/, '$1\u00a0'); }).join('\n').trim(); }
export async function itemsMd(env, now) {
  await ordEnsure(env);
  now = Number(now) || Date.now();
  const on = await itemsOn(env), lv = await lvGet(env);
  const rs = await env.DB.prepare("SELECT id, ts, text, status, pc, team, taken_ts, done_ts, result, wait_on, steps, ord, title, body, old_refs, owner, later, end_kind, decide_json, answer, pc_only FROM agent_inbox WHERE test = 0 AND status != 'moved' AND (status NOT IN ('done', 'cancel') OR COALESCE(done_ts, ts) >= ?1) ORDER BY id LIMIT 800").bind(now - 14 * 86400000).all();
  let rows = (rs && rs.results) || [];
  if (on) rows = rows.filter(function (x) { return x.id >= ITEM_BASE || ['done', 'cancel'].indexOf(x.status) < 0; }); /* 켜진 뒤 끝난 옛 지시는 보관 md 에 있다 */
  const G = { doing: [], decide: [], next: [], todo: [], done: [] };
  rows.forEach(function (x) { const s = st6(x); x._s = s; (G[s.k === 'stop' ? 'doing' : s.k] || G.todo).push(x); });
  /* [150] 대기는 둘로: 지금 할 일(나중에 아님, 가져갈 순서) / 예약(나중에, 시작 날짜 빠른 순 → 범위(참고) → 날짜 미정) */
  const byOrd = function (a, b) { return (a.ord == null ? a.id : a.ord) - (b.ord == null ? b.id : b.ord) || a.id - b.id; };
  let starts = {}; if (G.todo.some(function (x) { return x.later; })) { try { starts = await schedStarts(env, now); } catch (e) {} }
  G.now = G.todo.filter(function (x) { return !x.later; }).sort(byOrd);
  G.resv = G.todo.filter(function (x) { return x.later; }).sort(function (a, b) { const ka = startKey(starts[a.id]), kb = startKey(starts[b.id]); return ka < kb ? -1 : ka > kb ? 1 : byOrd(a, b); });
  G.done.sort(function (a, b) { return (b.done_ts || b.ts) - (a.done_ts || a.ts); });
  const L = ['# 작업목록 (자동 사본 — 직접 고치지 마세요)', '',
    '서버 목록(나의 회사)에서 자동으로 만든 사본입니다. 바꾸려면 채널 도구(list_set·list_add·list_note)나 나의 회사 화면을 쓰세요.',
    '상태: 대기 · 진행 중 · 다음 단계 대기 · 결정 필요 · 멈춤 · 완료', '목록 판: ' + lv + (on ? '' : ' (스위치 꺼짐 — 시험 출력)'), '', '---', '', '## [일정] 날짜가 정해진 일 — 일정'];
  /* 일정: agent_tasks 'sched' 원문. 아직 없으면 옛 작업목록(훅이 보낸 'list')의 일정 칸으로 */
  (await schedLines(env)).forEach(function (l) { L.push('- ' + l); });
  /* [222]·[224] 대표님이 직접 할 일(남은 것만, 중요 먼저) — 비서실장 아침 브리핑 재료 */
  { const co = ceoOpen((await ceoGet(env)).rows), ni = co.filter(function (x) { return x.imp; }).length;
    L.push('', '## 대표님이 직접 할 일 — 남은 ' + co.length + '건(중요 ' + ni + '건). "할까요?"는 화면에서 [네, 해 주세요], "여쭤볼 것"은 답 단추를 누르시면 팀이 이어서 함. 나머지는 끝내면 화면 [했어요] 또는 list.mjs ceo done <번호>');
    if (!co.length) L.push('없음');
    co.forEach(function (x) { L.push('- 할일' + x.id + ' ' + ceoLine(x)); if (x.miss) L.push('  안 하면: ' + x.miss + (x.rec ? ' / 추천: ' + CEO_REC[x.rec] : '')); });
    const cp = ceoParts((await ceoGet(env)).rows), la = cp.later;
    if (cp.go.length) L.push('([네] 받아 팀이 하는 중 ' + cp.go.length + '건: ' + cp.go.map(function (x) { return '할일' + x.id + ' ' + x.t; }).join(' · ') + ')');
    if (la.length) L.push('(나중에로 미루신 일 ' + la.length + '건 — 재촉하지 않음: ' + la.map(function (x) { return '할일' + x.id + ' ' + x.t; }).join(' · ') + ')'); }
  const head = function (x) {
    const s = x._s, title = mdLine(itemTitle(x)).replace(/\n/g, ' ');
    const refs = String(x.old_refs || '').split(',').map(function (r) { return r.trim(); }).filter(Boolean);
    let st = s.label;
    if (s.k === 'doing') {
      const p = [], stp = stepsOf(x.steps);
      if (x.pc) p.push(teamLabel(rowTeam(x)));
      if (stp) p.push(stp.step + '/' + stp.total + ' 단계');
      if (x.status === 'answered' && x.answer) p.push(ansSaid(x.answer) + ' 답 받음');
      if (p.length) st += '(' + p.join(' ') + ')';
    } else if (s.k === 'stop') { const w = String(x.result || '').replace(/^\s*멈춤\s*[:：]?\s*/, ''); if (w) st += '(' + cut(w, 40) + ')'; }
    else if (s.k === 'next') { const wo = parseWo(x.wait_on), nd = wo && Array.isArray(wo.needs) ? wo.needs.map(num).filter(Boolean) : []; st += nd.length ? '(' + nd.map(refNo).join('·') + ' 뒤)' : x.result ? '(' + cut(x.result, 40) + ')' : ''; }
    else if (s.k === 'done') { const d = x.done_ts || x.ts; st += ' (' + kstDay(d) + ')'; }
    else if (s.k === 'todo' && x.later) { const sx = starts[x.id]; st += ', ' + (sx && sx.day ? startTxt(sx, now) + ' 시작' : sx && sx.rf ? '날짜 미정(참고 ' + startTxt(sx, now) + ')' : '날짜 미정'); } /* "대기(나중에), 12월 30일(수) 시작" — 옛 읽기(대기·나중에)가 그대로 되게 앞은 안 바꿈 */
    if (x.pc_only && s.k !== 'done') st += ', ' + pcOnlyLabel(x.pc_only); /* [159] "대기, 집 컴 전용" — 상태 앞부분은 그대로 */
    return '## ' + mdNo(x.id) + ' ' + title + (refs.length ? ' (옛 ' + refs.join('·') + ')' : '') + (x.owner ? ' (' + (OWNER_LABEL[x.owner] || clean(x.owner, 20)) + ')' : '') + ' — ' + st + (x.pc ? ' [' + (PC_LABEL[x.pc] || x.pc) + ']' : '');
  };
  const bodyOf = function (x) {
    const out = [], s = x._s;
    let body = x.body != null ? x.body : '';
    if (x.body == null) { const t = String(x.text || ''), f = cut(first(t), 60); if (t.trim() !== f) body = t; }
    if (body) out.push(mdLine(body));
    if (s.k === 'decide' && x.decide_json) {
      let dj = null; try { dj = JSON.parse(x.decide_json); } catch (e) {}
      if (dj) {
        if (Array.isArray(dj.what) && dj.what.length) out.push('무엇을 정하나: ' + dj.what.join(' '));
        (dj.options || []).forEach(function (o) { out.push(o.key + ' ' + o.title + (o.desc ? ' — ' + o.desc : '')); });
        [['왜', dj.why], ['안 정하면', dj.miss]].forEach(function (f) { if (f[1]) out.push(f[0] + ': ' + f[1]); });
        const r = (dj.options || []).find(function (o) { return o.rec; }); if (r) out.push('추천: ' + r.key + ' ' + r.title + (dj.rec_why ? ' — ' + dj.rec_why : ''));
      }
    }
    if ((s.k === 'done' || s.k === 'decide') && x.result) out.push('결과: ' + mdLine(x.result));
    return out.join('\n');
  };
  /* [150] 칸 머리줄은 "## 지금 할 일"·"## 예약"·"## 끝난 일"(대괄호 없음 — 번호 줄 "## [번호]" 만 읽는 도구들이 건너뜀) */
  const SEC = { now: '## 지금 할 일 — 위에서부터 차례로 가져감 (' + G.now.length + '건)', resv: '## 예약 — 날짜가 되면 지금 할 일 맨 앞으로 (' + G.resv.length + '건)', done: '## 끝난 일 — 최근 14일' };
  ['doing', 'decide', 'next', 'now', 'resv', 'done'].forEach(function (k) {
    if (SEC[k] && (k !== 'done' || G.done.length)) { L.push('', SEC[k]); if (!G[k].length) L.push('없음'); }
    G[k].forEach(function (x) { L.push('', head(x)); const bd = bodyOf(x); if (bd) L.push(bd); });
  });
  return { ok: true, items: on ? 1 : 0, lv: lv, n: rows.length, md: L.join('\n') + '\n' };
}

/* ===================== [132-5] 바꿔 타기·호환 (2026-12-18, 설계 ③·⑥) =====================
   - 글 속 번호: 켜진 뒤에는 "지시 #134" 대신 "[134]"(noLb·noTxt). 꺼져 있으면 예전 글 그대로.
   - 옛 목록 읽기(legacyTasks): 꺼져 있으면 훅이 보낸 agent_tasks 'list', 켜져 있으면 일정 칸만(나머지는 모두 한 목록 행이라 지시함 조회가 맡음).
   - 버튼 글(itemButton): 켜진 뒤 화면 op 'send'·비서실장 sec-inbox-add 로 온 "[작업목록] [N] … → 지금 진행/나중에/빼기/메모",
     "[결정] 작업목록 [N] … → X", "[결정] 지시 #N → X" 는 새 항목 없이 그 항목 상태를 바꾼다(N 은 새 번호·옛 번호 모두, resolveNo). 못 찾으면 null → 지금처럼 새 항목.
   - 옮기기 적용(ev 'migrate' {mode:'apply', plan, archive}): 두 팀 모두 일시정지 중 · 한 번만(agent_tasks 'migrated') · 새 번호(134~)가 지금 가장 큰 번호보다 클 때만.
     plan.items → 새 행(id 134 부터 차례로), 옛 지시 행 → moved(+moved_to), plan.close → 완료(빼기면 뺌). 전부 한 묶음(batch)이라 중간에 실패하면 아무것도 안 바뀜.
   - 스위치(ev 'items-switch' {on}): apply 와 따로. 켜기는 'migrated' 가 있어야 한다. */
function noLb(id, on) { return on ? refNo(id) : '지시 #' + id; }
/* 옮겨진 옛 행이면 새 번호까지 따라간다(최대 5번). { id: 최종 번호, from: 처음 받은 옛 번호(옮겨졌을 때만) } */
async function followMoved(env, id0) {
  const id = num(id0); if (!id) return { id: null, from: null };
  let cur = id;
  for (let hop = 0; hop < 5; hop++) {
    let x = null; try { x = await env.DB.prepare('SELECT status, moved_to FROM agent_inbox WHERE id = ?1').bind(cur).first(); } catch (e) { break; }
    if (!x || x.status !== 'moved' || !x.moved_to) break;
    cur = x.moved_to;
  }
  return { id: cur, from: cur !== id ? id : null };
}
function mvNote(b, o) { if (b && b._moved && o && typeof o === 'object') { o.now_id = b._moved.id; o.note = '(이제 [' + b._moved.id + '])'; } return o; }
function noTxt(s) { return String(s == null ? '' : s).replace(/지시\s*#\s*(\d{3,7})/g, function (m, n) { return Number(n) >= ITEM_BASE ? '[' + n + ']' : m; }); }
async function legacyTasks(env, now) {
  const on = await itemsOn(env);
  if (on) {
    let sched = []; try { sched = schedObjs(await schedLines(env)); } catch (e) {}
    return { on: true, tasks: { sched: sched }, ts: Number(now) || Date.now() };
  }
  let tasks = {}, ts = null;
  const tr = await env.DB.prepare('SELECT v, ts FROM agent_tasks WHERE k = ?1').bind('list').first();
  if (tr) { try { tasks = JSON.parse(tr.v) || {}; } catch (e) {} ts = tr.ts; }
  return { on: false, tasks: tasks, ts: ts };
}
/* 일정 줄 "2026-12-30~01-05 18:00 무엇 [92]" → 브리핑이 쓰는 옛 모양 {from, to, time, text} */
function schedObjs(lines) {
  return (lines || []).map(function (l) {
    const m = String(l).match(/^(\d{4}-\d{2}-\d{2})(?:~((?:\d{4}-)?\d{2}-\d{2}))?(?: (\d{1,2}:\d{2}))? (.+)$/);
    if (!m) return null;
    let to = m[2] || m[1];
    if (to.length === 5) { const y = Number(m[1].slice(0, 4)); to = (to < m[1].slice(5) ? y + 1 : y) + '-' + to; }
    return { from: m[1], to: to, time: m[3] || '', text: m[4] };
  }).filter(Boolean);
}
/* 버튼 글 읽기. 제목 안의 "→"(예 "(기획팀 → 디자인팀)")는 건너뛰고 뒤가 버튼 이름·선택인 "→" 를 쓴다 */
const BTN_ACT = /^\s*(지금 진행|나중에|빼기|메모)(?=\s*$|\s*\/\s*메모\s*[:：]|\s*[:：])/;
export function btnParse(text) {
  const s = String(text == null ? '' : text).replace(/\r/g, '').trim();
  let m = s.match(/^\[작업목록\]\s*\[([^\]\n]{1,20})\]/);
  if (m) {
    for (let i = s.indexOf('→'); i >= 0; i = s.indexOf('→', i + 1)) {
      const t = s.slice(i + 1), a = t.match(BTN_ACT);
      if (!a) continue;
      const nm = t.slice(a[0].length).match(/^\s*(?:\/\s*메모\s*)?[:：]\s*([\s\S]*)$/);
      return { kind: 'task', n: m[1].trim(), act: a[1], note: nm ? nm[1].trim() : '', at: i, head: m[0].length };
    }
    return null;
  }
  m = s.match(/^\[결정\]\s*작업목록\s*\[([^\]\n]{1,20})\]/);
  const mo = m ? null : s.match(/^\[결정\]\s*지시\s*#\s*(\d{1,7})/);
  if (!m && !mo) return null;
  let i = -1;
  for (let k = s.indexOf('→'); k >= 0; k = s.indexOf('→', k + 1)) { i = k; if (/^\s*([A-E]안|보류|메모대로|의견)/.test(s.slice(k + 1))) break; }
  if (i < 0) return null;
  const t = s.slice(i + 1).trim(), j = t.search(/\s\/\s*메모\s*[:：]/);
  const raw = (j >= 0 ? t.slice(0, j) : t).trim(), note = j >= 0 ? t.slice(j).replace(/^\s\/\s*메모\s*[:：]\s*/, '').trim() : '';
  const km = raw.match(/^([A-E])안/);
  return { kind: m ? 'tdecide' : 'odecide', n: m ? m[1].trim() : null, id: mo ? Number(mo[1]) : null, choice: /^보류/.test(raw) ? '보류' : km ? km[1] : '', raw: raw, note: note, at: i, head: (m || mo)[0].length };
}
/* [135] 제목 칸이 빈 옛 기록의 제목: 버튼 글("[작업목록] [N] 제목 → 지금 진행", "[결정] 작업목록 [N] 제목 → A안 …")이면
   앞 번호표와 "→ 버튼" 뒤를 떼고 제목만. 제목이 없는 "[결정] 지시 #N → A안" 은 "지시 #N 결정: A안". 그 밖은 첫 줄 60자(예전 그대로) */
export function textTitle(text) {
  const s = String(text == null ? '' : text).replace(/\r/g, '').trim();
  const bt = btnParse(s);
  if (bt && bt.at > 0) {
    const t = s.slice(bt.head || 0, bt.at).split('\n')[0].trim();
    if (t) return cut(t, 60);
    if (bt.kind === 'odecide') return cut('지시 #' + bt.id + ' 결정' + (bt.raw ? ': ' + bt.raw : ''), 60);
  }
  return cut(first(s), 60);
}
async function itemButton(env, text, by, test) {
  const bt = btnParse(text);
  if (!bt || !(await itemsOn(env))) return null;
  await ordEnsure(env);
  const id = bt.kind === 'odecide' ? await resolveNo(env, '#' + bt.id) : await resolveNo(env, bt.n);
  if (!id) return null;
  const cur = await env.DB.prepare('SELECT id, text, title, body, status, pc, team, later, decide_json, test FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!cur || cur.status === 'moved') return null;
  const now = Date.now(), no = refNo(id), sec = by === 'sec';
  const stamp = kstDay(now).slice(5) + ' ' + kstHm(now) + ' ' + (sec ? '비서실장이 대신' : '대표님');
  const T = (cur.test || test) ? 1 : 0;
  const say = function (t) { return chatAdd(env, 'me', id, t + (sec ? ' (비서실장이 대신 함)' : ''), '', T); };
  const done = function (act, extra) { return Object.assign({ ok: true, id: id, no: no, item: 1, act: act }, extra || {}); };
  const note = clean(bt.note, 200);
  if (END_ST.indexOf(cur.status) >= 0) return { ok: false, error: no + ' 은(는) 이미 끝난 일입니다. 다시 하려면 새로 넣어 주세요' };
  if (bt.kind !== 'task') {
    if (cur.status === 'decide') {
      const r = await itemAnswer(env, cur, bt.choice || bt.raw, note, by, now, true);
      return r.ok ? done('결정', { choice: r.choice }) : r;
    }
    /* 결정을 기다리는 항목이 아니면 답을 본문에 남긴다(상태 그대로 — 그 일을 맡은 팀이 보고 따른다) */
    if (!(await itemAppend(env, cur, '결정 답(' + stamp + '): ' + clean(bt.raw, 100) + (note ? ' — ' + note : ''), now))) return { ok: false, error: '본문이 너무 깁니다(8천 자)' };
    await lvBump(env);
    await say(no + ' 결정 답을 메모로 남김: ' + clean(bt.raw, 100) + (note ? ' — ' + note : ''));
    return done('결정 메모');
  }
  const memo = async function () { return !note || (await itemAppend(env, cur, '메모(' + stamp + '): ' + note, now)); };
  if (bt.act === '메모') {
    if (!note) return { ok: false, error: '메모를 적어 주세요' };
    if (!(await memo())) return { ok: false, error: '본문이 너무 깁니다(8천 자)' };
    await lvBump(env);
    await say(no + ' 메모: ' + note);
    return done('메모');
  }
  if (bt.act === '빼기') {
    const set = { done_ts: now, end_kind: 'out' }; if (note) set.result = clean(note, 100);
    const u = await itemSet(env, id, 'cancel', by, { on: true, from: ['sent', 'wait', 'stop', 'decide'], set: set, now: now });
    if (!u.ok) return { ok: false, error: no + ' 은(는) 진행 중이라 뺄 수 없습니다. 먼저 즉시 멈춤을 눌러 주세요' };
    await lockRelease(env, id);
    await say(no + ' 목록에서 뺌' + (note ? ' — ' + note : ''));
    return done('빼기');
  }
  if (IN_PROG.indexOf(cur.status) >= 0) {
    if (bt.act === '나중에') return { ok: false, error: no + ' 은(는) 이미 진행 중입니다. 미루려면 먼저 즉시 멈춤을 눌러 주세요' };
    if (note) { await memo(); await lvBump(env); }
    await say(no + ' 은(는) 이미 진행 중입니다' + (note ? ' — 메모: ' + note : ''));
    return done(bt.act, { same: 1 });
  }
  if (cur.status === 'decide') return { ok: false, error: no + ' 은(는) 결정을 기다리는 일입니다. 결정 버튼으로 답해 주세요' };
  /* 대기·다음 단계 대기·멈춤 → 대기(지금 진행 = 맨 위, 나중에 = 나중에 칸). 멈췄던 일은 가져갈 때 "[다시 시작]" 안내가 붙는다 */
  const later = bt.act === '나중에' ? 1 : 0;
  const set = { later: later, pc: null, taken_ts: null, wait_on: null };
  if (cur.status !== 'sent') set.result = null;
  if (cur.status === 'stop') set.rs = 1;
  if (!later) {
    const mn = await env.DB.prepare("SELECT MIN(COALESCE(ord, id)) m FROM agent_inbox WHERE status = 'sent' AND COALESCE(later, 0) = 0").first();
    set.ord = Math.min(num(mn && mn.m) || id, id) - 1;
  }
  const u = await itemSet(env, id, 'sent', by, { on: true, from: [cur.status], set: set, now: now });
  if (!u.ok) return { ok: false, error: '그새 상태가 바뀌었습니다. 다시 눌러 주세요' };
  await lockRelease(env, id);
  await memo();
  await say(no + (later ? ' 나중에로 미룸' : ' 대기 맨 위로 — 다음에 바로 가져갑니다') + (note ? ' — 메모: ' + note : ''));
  return done(bt.act);
}
/* 옮기기 본문 글: 줄바꿈은 살리고 제어 문자만 뺀다(8천 자) */
function migBody(s) { return String(s == null ? '' : s).replace(/\r/g, '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim().slice(0, 8000); }
async function migrateApply(env, plan, archive, pc, now) {
  await ordEnsure(env);
  /* ① 이미 옮겼나 · 스위치 · 두 팀 일시정지 */
  const mk = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'migrated'").first();
  if (mk) return { ok: false, error: '이미 한 번 옮겼습니다 — 다시 옮기지 않습니다', migrated: mk.v };
  if (await itemsOn(env)) return { ok: false, error: '한 목록 스위치가 이미 켜져 있습니다' };
  const run = [];
  for (const t of Object.keys(TEAMS)) { const c = await ctlGet(env, t); if (!c.paused) run.push(teamLabel(t)); }
  if (run.length) return { ok: false, error: '두 팀 모두 일시정지 중일 때만 옮길 수 있습니다(일시정지 안 된 팀: ' + run.join('·') + ')' };
  /* ② dry 와 같은 검사(번호 겹침·없는 지시·시험 지시·지금 가장 큰 번호 < 134) */
  const dry = await migrateDry(env, plan);
  if (!dry.ok) return { ok: false, error: 'dry 검사에서 ' + dry.errors.length + '건 걸렸습니다', errors: dry.errors };
  const items = plan.items.slice(0, 400), n = items.length;
  if (!n) return { ok: false, error: '옮길 항목이 없습니다' };
  const first = ITEM_BASE, last = ITEM_BASE + n - 1, errors = [];
  if (first <= dry.max_id) errors.push('가장 작은 새 번호 ' + first + ' 가 지금 가장 큰 번호 ' + dry.max_id + ' 보다 크지 않음');
  /* ③ 옛 지시 행이 아직 열려 있는지(dry 뒤에 끝났으면 계획을 다시 만들어야 함) */
  const allIds = [];
  items.forEach(function (it, i) {
    if (it.no != null && num(it.no) !== ITEM_BASE + i) errors.push('계획 번호가 차례가 아님: ' + it.no + ' (' + (ITEM_BASE + i) + ' 자리)');
    (Array.isArray(it.from_ids) ? it.from_ids : []).map(num).filter(Boolean).slice(0, 10).forEach(function (x) { allIds.push(x); });
  });
  const rowOf = {};
  for (const id of allIds) {
    const x = await env.DB.prepare('SELECT id, ts, status, team, pc, taken_ts, steps, decide_json, answer, answer_note, answer_ts, answer_sent, result, test FROM agent_inbox WHERE id = ?1').bind(id).first();
    if (!x || ['done', 'cancel', 'moved'].indexOf(x.status) >= 0) errors.push('#' + id + ' 이 계획 뒤에 끝났거나 옮겨짐(' + (x ? x.status : '없음') + ') — dry 를 다시');
    else rowOf[id] = x;
  }
  if (errors.length) return { ok: false, error: '적용 전 검사에서 ' + errors.length + '건 걸렸습니다', errors: errors.slice(0, 30) };
  const OPEN_OLD = ['sent', 'taken', 'doing', 'wait', 'decide', 'answered', 'stop'];
  const stmts = [];
  const lockIds = [], lockMap = [];
  let kept = 0;
  for (let i = 0; i < n; i++) {
    const it = items[i], no = ITEM_BASE + i;
    const T = ITEM_TO[String(it.to || '').trim()];
    let st = T.st;
    const ids = (Array.isArray(it.from_ids) ? it.from_ids : []).map(num).filter(Boolean).slice(0, 10);
    const rows = ids.map(function (x) { return rowOf[x]; }).filter(Boolean);
    const withTeam = rows.find(function (r) { return r.pc; }) || null;
    /* [132-5 보강] 진행 중(팀이 지금 하고 있는 일): 그 옛 행의 상태·컴퓨터·팀·받은 시각·단계·결정 답을 그대로 새 행으로 — 켜져 있던 옛 채널이 옛 번호로 계속 일한다(서버가 moved_to 를 따라감).
       계획 뒤에 진행 중이 아니게 됐으면 멈춤으로 */
    const prog = st === 'doing' ? rows.find(function (r) { return IN_PROG.indexOf(r.status) >= 0; }) || null : null;
    if (st === 'doing' && !prog) st = 'stop';
    if (prog) st = prog.status;
    const title = clean(it.title, 120), body = migBody(it.body);
    const text = (title + (body ? '\n' + body : '')).slice(0, 8000);
    const needs = (Array.isArray(it.needs) ? it.needs : []).map(num).filter(function (x) { return x && x >= first && x <= last && x !== no; });
    let result = null, waitOn = null;
    if (st === 'wait') {
      if (!needs.length) st = 'sent';
      else { waitOn = JSON.stringify({ repos: [], needs: needs }); result = needs.map(refNo).join('·') + ' 뒤'; }
    }
    if (st === 'stop') {
      const was = rows.some(function (r) { return IN_PROG.indexOf(r.status) >= 0; }) || (Array.isArray(it.why) && it.why.some(function (w) { return /진행 중→멈춤/.test(String(w)); }));
      result = '멈춤: ' + (was ? '바꿔 탈 때 진행 중이던 일' : '바꿔 타기 전부터 멈춘 일');
    }
    if (st === 'decide') { const r0 = rows.find(function (r) { return r.result; }); if (r0) result = clean(r0.result, 100); }
    if (prog && prog.result) result = clean(prog.result, 100);
    let dj = null;
    if (prog && prog.decide_json) dj = prog.decide_json;
    if (!dj && typeof it.decide_json === 'string' && it.decide_json) { try { const d = cleanDecide(JSON.parse(it.decide_json)); if (d) dj = JSON.stringify(d); } catch (e) {} }
    if (!dj && st === 'decide') {
      const to = taskOpts(body);
      if (to.opts.length) dj = JSON.stringify({ what: [cut(first(body) || title, 200)], options: to.opts.map(function (o) { return { key: o.key, title: o.title, desc: '', rec: !!o.rec }; }), task: it.md_n ? String(it.md_n) : '' });
    }
    const steps = prog && prog.steps ? prog.steps : (rows.find(function (r) { return r.steps; }) || {}).steps || null;
    const owner = ownerKey(it.owner) || null;
    const kind = ['order', 'task', 'decide'].indexOf(it.kind) >= 0 ? it.kind : (ids.length ? 'order' : 'task');
    const ts = rows.length ? Math.min.apply(null, rows.map(function (r) { return r.ts; })) : now;
    stmts.push(env.DB.prepare('INSERT INTO agent_inbox (id, ts, text, status, pc, team, result, test, decide_json, wait_on, steps, title, body, old_refs, kind, parent, later, owner, touch_ts, src, taken_ts, answer, answer_note, answer_ts, answer_sent) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24)')
      .bind(no, ts, text, st, prog ? prog.pc : null, prog ? rowTeam(prog) : withTeam ? rowTeam(withTeam) : null, result, dj, waitOn, steps, title, body, clean(it.old_refs, 200) || null, kind, clean(it.parent, 20) || null, T.later ? 1 : 0, owner, now, 'migrate',
        prog ? prog.taken_ts : null, prog ? prog.answer : null, prog ? prog.answer_note : null, prog ? prog.answer_ts : null, prog ? prog.answer_sent || 0 : 0));
    if (prog) kept++;
    for (const x of ids) {
      stmts.push((await itemSet(env, x, 'moved', 'sys', { on: false, from: OPEN_OLD, set: { moved_to: no }, now: now, stmt: true })).stmt);
      /* 진행 중으로 넘긴 행의 잠금(저장소·배포)은 새 번호로 남기고, 나머지 옛 행 잠금은 푼다 */
      if (prog && x === prog.id) lockMap.push([x, no]); else lockIds.push(x);
    }
  }
  /* 작업이 끝났는데 열려 있던 지시 → 완료(빼기 버튼이면 뺌) */
  let closed = 0;
  for (const c of (Array.isArray(plan.close) ? plan.close : []).slice(0, 100)) {
    const out = /빼기|뺌/.test(String(c.why || ''));
    for (const x of (Array.isArray(c.ids) ? c.ids : []).map(num).filter(Boolean).slice(0, 10)) {
      stmts.push((await itemSet(env, x, out ? 'cancel' : 'done', 'sys', { on: false, from: OPEN_OLD, set: { done_ts: now, end_kind: out ? 'out' : 'done', result: clean(c.why, 100) || '옮길 때 닫음' }, now: now, stmt: true })).stmt);
      lockIds.push(x); closed++;
    }
  }
  lockMap.forEach(function (p) { stmts.push(env.DB.prepare('UPDATE agent_lock SET inbox_id = ?1 WHERE inbox_id = ?2').bind(p[1], p[0])); });
  if (lockIds.length) stmts.push(env.DB.prepare('DELETE FROM agent_lock WHERE inbox_id IN (' + lockIds.map(function (_, k) { return '?' + (k + 1); }).join(', ') + ')').bind(...lockIds));
  /* 일정 칸을 서버 칸('sched')으로 한 번 옮겨 둔다(옛 목록 'list' 는 그대로 보관) */
  const hasSched = await env.DB.prepare("SELECT k FROM agent_tasks WHERE k = 'sched'").first();
  if (!hasSched) { const sl = await schedLines(env); stmts.push(env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('sched', ?1, ?2, '', 0) ON CONFLICT(k) DO NOTHING").bind(sl.join('\n'), now)); }
  /* 옛 번호 찾기용 보관함 줄(번호·제목·상태, 400줄) */
  if (typeof archive === 'string' && archive.trim()) {
    const al = archive.replace(/\r/g, '').split('\n').map(function (l) { return clean(l, 200); }).filter(Boolean).slice(0, 400);
    stmts.push(env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('archive', ?1, ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind(al.join('\n'), now, pc));
  }
  /* 한 번만: 표시를 같은 묶음에 넣는다(이미 있으면 묶음 전체가 실패 → 아무것도 안 바뀜) */
  const mark = JSON.stringify({ ts: now, pc: pc, n: n, first: first, last: last, moved: allIds.length, closed: closed, kept: kept });
  stmts.push(env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('migrated', ?1, ?2, ?3, 0)").bind(mark, now, pc));
  try { await env.DB.batch(stmts); } catch (e) { return { ok: false, error: '적용 실패 — 아무것도 바뀌지 않았습니다(' + clean(e && e.message, 120) + ')' }; }
  /* 확인: 새 행 수·옮겨진 행 수 */
  const cn = await env.DB.prepare('SELECT COUNT(*) n FROM agent_inbox WHERE id BETWEEN ?1 AND ?2').bind(first, last).first();
  const mv = allIds.length ? await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status = 'moved' AND id IN (" + allIds.map(function (_, k) { return '?' + (k + 1); }).join(', ') + ')').bind(...allIds).first() : { n: 0 };
  const lo = await env.DB.prepare("SELECT id FROM agent_inbox WHERE id < ?1 AND test = 0 AND status IN ('sent', 'taken', 'doing', 'wait', 'decide', 'answered', 'stop') ORDER BY id LIMIT 50").bind(first).all();
  const leftOpen = ((lo && lo.results) || []).map(function (x) { return x.id; });
  await lvBump(env);
  await chatAdd(env, 'main', null, '한 목록으로 옮겼어요: [' + first + ']~[' + last + '] ' + n + '건, 옛 지시 ' + allIds.length + '건은 새 번호로 옮김' + (kept ? '(하던 일 ' + kept + '건은 진행 중 그대로 — 옛 번호로 보고해도 새 번호에 들어감)' : '') + (closed ? ', ' + closed + '건은 닫음' : '') + (leftOpen.length ? '. 옮기지 않은 옛 지시 ' + leftOpen.length + '건은 옛 번호로 남음' : ''), pc, 0);
  return { ok: true, mode: 'apply', n: n, first: first, last: last, inserted: (cn && cn.n) || 0, moved: (mv && mv.n) || 0, moved_want: allIds.length, closed: closed, kept: kept, left_open: leftOpen };
}
async function itemsSwitch(env, on, pc, now) {
  on = on === true || on === 1 || on === '1';
  if (on) {
    const mk = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'migrated'").first();
    if (!mk) return { ok: false, error: '옮기기(apply)를 먼저 해야 켤 수 있습니다' };
  }
  const was = await itemsOn(env);
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('items-on', ?1, ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc").bind(on ? '1' : '0', now, pc).run();
  await lvBump(env);
  if (was !== on) await chatAdd(env, 'main', null, on ? '한 목록을 켰어요. 번호는 [' + ITEM_BASE + ']부터 하나로 이어지고, 작업목록.md 는 서버가 만드는 사본입니다.' : '한 목록을 껐어요. 예전처럼 지시함과 작업목록.md 를 따로 씁니다.', pc, 0);
  return { ok: true, on: on ? 1 : 0, was: was ? 1 : 0 };
}

/* ===================== [132-2]·[132-3] 옮기기 재료·컴퓨터 도구 (2026-12-18, 설계 ②·④) =====================
   - ev 'migrate' {mode:'src'}: 옮기기 계획을 만드는 재료(읽기만). 열린 지시 전체 글 + 최근 7일 지시 첫 줄(중복 의심 찾기용).
   - ev 'item-add'·'item-note'·'sched'·'md-writer': 스위치(items-on)가 켜진 뒤에만(꺼져 있으면 '아직 꺼져 있음').
     상태는 넣을 때만 정하고(대기·나중에·다음 단계 대기·결정 필요), 그 뒤 바꾸기는 item-set(itemSet 한 길). */
const OPEN_ST = ['sent', 'taken', 'doing', 'wait', 'decide', 'answered', 'stop'];
async function migrateSrc(env, now) {
  await ordEnsure(env);
  const rs = await env.DB.prepare("SELECT id, ts, text, status, pc, team, taken_ts, done_ts, result, wait_on, ord, later, decide_json, answer, answer_note, steps, title, body, old_refs, owner FROM agent_inbox WHERE test = 0 AND status IN ('sent', 'taken', 'doing', 'wait', 'decide', 'answered', 'stop') ORDER BY id LIMIT 200").all();
  const rc = await env.DB.prepare('SELECT id, ts, status, substr(text, 1, 200) head FROM agent_inbox WHERE test = 0 AND ts >= ?1 ORDER BY id LIMIT 400').bind(now - 7 * 86400000).all();
  const mx = await env.DB.prepare('SELECT COALESCE(MAX(id), 0) m FROM agent_inbox').first();
  const mk = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'migrated'").first(); /* [132-5] 바꿔 타기 스크립트가 "이미 옮김"을 알아보게 */
  /* [132-5 보강] 팀 켜짐 신호(thb-팀) — 진행 중 일을 그대로 넘길지(3분 안) 멈춤으로 할지 계획이 정한다 */
  const team_hb = {}; for (const t of Object.keys(TEAMS)) { const h = await env.DB.prepare('SELECT ts FROM agent_tasks WHERE k = ?1').bind('thb-' + t).first(); team_hb[t] = h ? h.ts : null; }
  return { ok: true, mode: 'src', now: now, max_id: (mx && mx.m) || 0, items_on: (await itemsOn(env)) ? 1 : 0, migrated: mk ? mk.v : null, team_hb: team_hb, open: (rs && rs.results) || [], recent: (rc && rc.results) || [] };
}
/* 번호 여러 개(needs) → 번호. 134·"134" = 그 번호(옮겨졌으면 새 번호), "#101"·"[128]"·"132-D1" 은 resolveNo */
async function resolveNeeds(env, arr, self) {
  const ids = [], bad = [];
  for (const x of (Array.isArray(arr) ? arr : arr == null || arr === '' ? [] : [arr]).slice(0, 10)) {
    const s = String(x).trim();
    let id = null;
    if (/^\d{1,7}$/.test(s)) {
      const r = await env.DB.prepare('SELECT id, status, moved_to FROM agent_inbox WHERE id = ?1').bind(Number(s)).first();
      id = r ? (r.status === 'moved' && r.moved_to ? r.moved_to : r.id) : null;
    } else id = await resolveNo(env, s);
    if (!id) { bad.push(clean(s, 20)); continue; }
    if (id !== self && ids.indexOf(id) < 0) ids.push(id);
  }
  return { ids: ids, bad: bad };
}
/* 본문 글(줄바꿈 살림, 줄마다 clean) */
function cleanBody(s, max) {
  const out = [];
  String(s == null ? '' : s).replace(/\r/g, '').split('\n').forEach(function (l) { l = clean(l, 1000); if (l || (out.length && out[out.length - 1])) out.push(l); });
  while (out.length && !out[out.length - 1]) out.pop();
  return out.slice(0, 80).join('\n').slice(0, max);
}
function ownerKey(o) {
  const s = String(o == null ? '' : o).trim();
  if (!s) return null;
  if (OWNER_LABEL[s]) return s;
  const a = AGENT_LIST.find(function (x) { return x[1] === s; });
  return a ? a[0] : undefined;
}
const ADD_TO = { '대기': { st: 'sent', later: 0 }, '나중에': { st: 'sent', later: 1 }, '대기(나중에)': { st: 'sent', later: 1 }, '다음 단계 대기': { st: 'wait' }, '결정 필요': { st: 'decide' } };
const ITEM_OPEN_MAX = 200;
/* 새 항목 넣기(list_add) */
async function itemAdd(env, b, pc, now) {
  await ordEnsure(env);
  const title = clean(b.title, 100);
  if (!title) return { ok: false, error: '제목(title)이 필요합니다' };
  const stName = String(b.status || '').trim() || (b.later ? '나중에' : '대기');
  const T = ADD_TO[stName];
  if (!T) return { ok: false, error: 'status 는 대기·나중에·다음 단계 대기·결정 필요 중 하나입니다(진행 중은 팀이 가져갈 때만)' };
  const owner = ownerKey(b.owner);
  if (owner === undefined) return { ok: false, error: 'owner 는 담당 이름(design·디자인팀 등)이어야 합니다' };
  const later = T.st === 'sent' ? (T.later || (b.later ? 1 : 0)) : 0;
  const body = cleanBody(b.body, 4000);
  const parent = clean(b.parent, 12).replace(/[^0-9A-Za-z-]/g, '') || null;
  const kind = ['order', 'task', 'decide'].indexOf(b.kind) >= 0 ? b.kind : T.st === 'decide' ? 'decide' : 'task';
  const nd = await resolveNeeds(env, b.needs, 0);
  if (nd.bad.length) return { ok: false, error: '앞 일 번호를 찾지 못했습니다: ' + nd.bad.join(', ') };
  const oc = await env.DB.prepare("SELECT COUNT(*) n FROM agent_inbox WHERE status IN ('sent', 'taken', 'doing', 'wait', 'decide', 'answered', 'stop')").first();
  if (((oc && oc.n) || 0) >= ITEM_OPEN_MAX) return { ok: false, error: '열린 항목이 ' + ITEM_OPEN_MAX + '건이 넘습니다' };
  const result = clean(b.result, 100);
  const po = pcOnlyKey(b.pc_only); /* [159] */
  if (po === undefined) return { ok: false, error: 'pc_only 는 없음·집 컴·사무실 컴 중 하나' };
  let waitOn = null, res = null, dj = null, doneTs = null;
  if (T.st === 'wait') { waitOn = JSON.stringify({ repos: [], needs: nd.ids }); res = result || (nd.ids.length ? nd.ids.map(refNo).join('·') + ' 뒤' : '다음 단계 대기'); }
  else if (T.st === 'decide') { doneTs = now; res = result || null; const d = b.decide ? cleanDecide(b.decide) : null; if (d) dj = JSON.stringify(d); }
  const text = (title + (body ? '\n' + body : '')).slice(0, 4000);
  const r = await env.DB.prepare('INSERT INTO agent_inbox (ts, text, status, test, title, body, kind, parent, later, owner, touch_ts, src, wait_on, result, decide_json, done_ts, pc_only) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?1, ?11, ?12, ?13, ?14, ?15, ?16) RETURNING id')
    .bind(now, text, T.st, b.test ? 1 : 0, title, body || null, kind, parent, later, owner, 'team', waitOn, res, dj, doneTs, po || null).first();
  if (!r) return { ok: false, error: '넣지 못했습니다' };
  await lvBump(env);
  const nm = st6({ status: T.st, later: later }).label;
  await chatAdd(env, cardOf(teamOf(b)), r.id, refNo(r.id) + ' 목록에 넣었어요: ' + title + ' — ' + nm + (po ? ' (' + pcOnlyLabel(po) + ')' : ''), pc, b.test ? 1 : 0);
  return { ok: true, id: r.id, no: refNo(r.id), status: T.st, label: nm, pc_only: po };
}
/* 메모 붙이기(list_note): 본문 끝에 "메모(12-18 14:20 본부1팀): …" 한 줄. 상태는 그대로 */
async function itemNote(env, b, pc, now) {
  await ordEnsure(env);
  const id = num(b.id) || (b.no != null ? await resolveNo(env, b.no) : null);
  if (!id) return { ok: false, error: '번호가 없거나 찾지 못했습니다' };
  const text = cleanBody(b.text, 1000).replace(/\n/g, ' / ');
  if (!text) return { ok: false, error: 'text 가 필요합니다' };
  const x = await env.DB.prepare('SELECT id, text, body, status FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!x || x.status === 'moved') return { ok: false, error: '그 번호가 없습니다' };
  let base = x.body;
  if (base == null) { const t = String(x.text || ''), f = cut(first(t), 60); base = t.trim() !== f ? t : ''; } /* itemsMd 가 보여 주던 본문과 같게 시작 */
  const line = '메모(' + kstDay(now).slice(5) + ' ' + kstHm(now) + ' ' + teamLabel(teamOf(b)) + '): ' + text;
  const nb = (base ? String(base).replace(/\s+$/, '') + '\n' : '') + line;
  if (nb.length > 8000) return { ok: false, error: '본문이 너무 깁니다(8천 자)' };
  await env.DB.prepare('UPDATE agent_inbox SET body = ?1, touch_ts = ?2 WHERE id = ?3').bind(nb, now, id).run();
  await lvBump(env);
  return { ok: true, id: id, no: refNo(id) };
}
/* ===================== [132-4] 화면 한 목록 (2026-12-18, 설계 ⑤) =====================
   - agentsData.list(스위치가 켜졌을 때만): 열린 항목 전부 + 끝난 항목(134 이상) 최근 200. 화면이 상태별로 묶어 itemRow 하나로 그린다.
   - 화면 op 'item' {id, act, note, choice, pos} → 상태가 바뀌는 건 전부 itemSet(또는 itemSet 을 쓰는 inboxRestart·ctlSet). 스위치가 꺼져 있으면 거절.
     act: up·down·top·pos(끌어 옮기기, pos=같은 묶음 안 1부터) / later·now(나중에·지금 할 일로) / date(날짜 바꾸기 {day,time}, [153]) / out(빼기) / note(메모) / restart(다시 시작) / stop(즉시 멈춤 = 그 팀) / answer(결정 답)
   - 화면 op 'item-find' {q}: 옛 번호 찾기(끝난 옛 지시·보관함 줄까지). 읽기만. */
const ITEM_DONE_MAX = 200;
const ITEM_SEL = 'pc_only, id, ts, text, status, pc, team, taken_ts, done_ts, result, wait_on, steps, ord, title, body, old_refs, owner, later, end_kind, decide_json, answer, answer_note, answer_ts, touch_ts, kind, parent, test, att';
function itemTitle(x) { return x.title || textTitle(x.text); }
function itemBody(x) {
  if (x.body != null) return String(x.body);
  const t = String(x.text || ''), f = cut(first(t), 60);
  return t.trim() !== f ? t : '';
}
async function itemsList(env, now, locks) {
  await ordEnsure(env);
  const HS = await healViews(env); /* [252] */
  const a = await env.DB.prepare('SELECT ' + ITEM_SEL + " FROM agent_inbox WHERE status NOT IN ('moved', 'done', 'cancel') ORDER BY id LIMIT 300").all();
  const d = await env.DB.prepare('SELECT ' + ITEM_SEL + " FROM agent_inbox WHERE status IN ('done', 'cancel') AND id >= ?1 ORDER BY COALESCE(done_ts, ts) DESC LIMIT ?2").bind(ITEM_BASE, ITEM_DONE_MAX).all();
  const rows = ((a && a.results) || []).concat((d && d.results) || []);
  /* 대기 차례: 나중에가 아닌 대기만, 가져갈 순서대로 1, 2, 3… */
  const q = {}; rows.filter(function (x) { return x.status === 'sent' && !x.later; }).sort(function (x, y) { return (x.ord == null ? x.id : x.ord) - (y.ord == null ? y.id : y.ord) || x.id - y.id; }).forEach(function (x, i) { q[x.id] = i + 1; });
  /* [150] 예약 칸(나중에) 시작 날짜 — 일정 칸에서 */
  let starts = {}; if (rows.some(function (x) { return x.status === 'sent' && x.later; })) { try { starts = await schedStarts(env, now); } catch (e) {} }
  const out = [];
  for (const x of rows) {
    const s = st6(x), t = rowTeam(x);
    let dj = null; if (x.decide_json) { try { dj = JSON.parse(x.decide_json); } catch (e) {} }
    let why = '';
    if (x.status === 'wait') { if (x.wait_on) { try { why = (await waitWhy(env, x.id, parseWo(x.wait_on), locks)) || ''; } catch (e) {} } if (!why) why = x.result || '앞 일이 끝나길 기다리는 중'; why = why.replace(/지시 #(\d+)/g, function (m, n) { return Number(n) >= ITEM_BASE ? '[' + n + ']' : m; }); }
    const hv = s.k === 'doing' ? HS.find(function (h) { return h.team === t && h.pc === x.pc && h.ids.indexOf(x.id) >= 0; }) : null, ho = ceoHold(x);
    const body = itemBody(x);
    out.push({
      id: x.id, title: itemTitle(x), body: body.length > 2000 ? body.slice(0, 1999) + '…' : body,
      refs: String(x.old_refs || '').split(',').map(function (r) { return r.trim(); }).filter(Boolean),
      owner: x.owner || '', owner_label: x.owner ? (OWNER_LABEL[x.owner] || clean(x.owner, 20)) : '',
      k: s.k, label: s.label, end: s.end || '', later: x.later ? 1 : 0, status: x.status, ord: x.ord == null ? x.id : x.ord, q: q[x.id] || 0,
      pc: x.pc ? (PC_LABEL[x.pc] || x.pc) : '', team: x.pc ? t : '', team_label: x.pc ? teamLabel(t) : '',
      ts: x.ts, taken_ts: x.taken_ts, touch_ts: x.touch_ts, done_ts: x.done_ts, result: x.result || '', why: why,
      steps: stepsOf(x.steps), stall: !!(hv && hv.phase === 'fail'), heal: hv && hv.phase !== 'fail' ? hv.text : '', ceo: ho ? { what: ho.what || '', todo: ho.todo || 0, ts: ho.ts || null } : null, /* [252] */
      decide: dj, answer: x.answer || '', answer_note: x.answer_note || '', answer_ts: x.answer_ts || null,
      kind: x.kind || '', parent: x.parent || '', test: !!x.test,
      pc_only: x.pc_only || '', pc_only_label: pcOnlyLabel(x.pc_only), /* [159] */
      att: attOf(x.att), /* [163] 붙인 사진 번호 */
      start: x.status === 'sent' && x.later && starts[x.id] ? starts[x.id] : null
    });
  }
  return out;
}
/* 대기 순서 바꾸기(같은 묶음 — 대기끼리, 나중에끼리). 순서 값 묶음은 그대로 두고 자리만 바꿔 다시 나눠 준다 */
async function itemMove(env, cur, act, pos) {
  if (cur.status !== 'sent') return { ok: false, error: '시작했거나 대기가 아닌 항목은 순서를 바꿀 수 없습니다' };
  const rows = ((await env.DB.prepare("SELECT id, ord FROM agent_inbox WHERE status = 'sent' AND COALESCE(later, 0) = ?1 " + ORD_BY + ' LIMIT 300').bind(cur.later ? 1 : 0).all()).results) || [];
  const i = rows.findIndex(function (r) { return r.id === cur.id; });
  if (i < 0) return { ok: false, error: '대기 줄에서 찾지 못했습니다' };
  const n = rows.length;
  const j = act === 'top' ? 0 : act === 'up' ? Math.max(0, i - 1) : act === 'down' ? Math.min(n - 1, i + 1) : Math.max(0, Math.min(n - 1, (pos || 1) - 1));
  if (j === i) return { ok: true, id: cur.id, pos: i + 1, moved: false };
  const keys = rows.map(function (r) { return r.ord == null ? r.id : r.ord; });
  for (let k = 1; k < keys.length; k++) if (keys[k] <= keys[k - 1]) keys[k] = keys[k - 1] + 1;
  const ids = rows.map(function (r) { return r.id; });
  ids.splice(i, 1); ids.splice(j, 0, cur.id);
  await env.DB.batch(ids.map(function (x, k) { return env.DB.prepare("UPDATE agent_inbox SET ord = ?1 WHERE id = ?2 AND status = 'sent'").bind(keys[k], x); }));
  await lvBump(env);
  return { ok: true, id: cur.id, pos: j + 1, moved: true };
}
/* 본문·글 끝에 한 줄(상태는 그대로). 글(text)에도 붙여야 팀이 가져갈 때 본다 */
async function itemAppend(env, cur, line, now) {
  let base = cur.body;
  if (base == null) base = itemBody(cur);
  const nb = (base ? String(base).replace(/\s+$/, '') + '\n' : '') + line;
  const nt = String(cur.text || '').replace(/\s+$/, '') + '\n' + line;
  if (nb.length > 8000 || nt.length > 8000) return false;
  await env.DB.prepare('UPDATE agent_inbox SET body = ?1, text = ?2, touch_ts = ?3 WHERE id = ?4').bind(nb, nt, now, cur.id).run();
  return true;
}
async function itemAct(env, b) {
  if (!(await itemsOn(env))) return { ok: false, error: '한 목록이 아직 꺼져 있습니다' };
  await ordEnsure(env);
  const id = num(b.id), act = String(b.act || ''), now = Date.now();
  const cur = id ? await env.DB.prepare('SELECT id, text, title, body, status, pc, team, later, decide_json, test, pc_only FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
  if (!cur || cur.status === 'moved') return { ok: false, error: '그 번호가 없습니다' };
  const no = refNo(id), note = clean(b.note, 200);
  /* [201] 비서실장이 대표님 대신 누른 버튼(ev sec-item, 대표님 말 1시간 안만): 채팅에 표시하고 멈춤·다시 시작 기록은 secretary */
  const SEC = !!b._sec, SECN = b._by || '비서실장', SECBY = SEC ? (SECN === '대화' ? '(대화로 말씀하심) ' : '(' + SECN + '이 대신) ') : '', BY = SEC ? 'secretary' : 'me';
  /* [159] 컴퓨터 전용 고르기 {pc: ''|'home'|'office'} */
  if (act === 'pconly') {
    const v = pcOnlyKey(b.pc);
    if (v === undefined) return { ok: false, error: '컴퓨터는 없음·집 컴·사무실 컴 중 하나입니다' };
    if ((cur.pc_only || '') === v) return { ok: true, id: id, pc_only: v };
    const u = await pcOnlySet(env, cur, v, now);
    if (!u.ok) return u;
    await chatAdd(env, 'me', id, SECBY + no + (v ? ' ' + pcOnlyLabel(v) + '으로 정함 — 그 컴퓨터만 가져가요' : ' 컴퓨터 전용 표시 지움 — 아무 컴퓨터나 가져가요'), '', cur.test);
    return { ok: true, id: id, pc_only: v };
  }
  if (['up', 'down', 'top', 'pos'].indexOf(act) >= 0) return await itemMove(env, cur, act, num(b.pos));
  /* [153] 날짜 바꾸기 {day:'YYYY-MM-DD'|''(날짜 미정), time:'HH:MM'|''} — 일정 칸 줄을 고친다(schedSetDate). 이미 지난 시각이면 지금 할 일 맨 앞으로 */
  let dateMsg = '';
  if (act === 'date') {
    if (cur.status !== 'sent') return { ok: false, error: '대기·예약 중인 항목만 날짜를 바꿀 수 있습니다' };
    const day = String(b.day == null ? '' : b.day).trim(), time = String(b.time == null ? '' : b.time).trim();
    /* 없는 날짜(2027-02-31 등)는 시각으로 바꿨다 되돌린 글이 달라지므로 거절. 받는 범위: 1년 전 ~ 2년 뒤(지난 날짜는 아래에서 바로 지금 할 일로) */
    if (day) {
      const dm = Date.parse(day + 'T00:00:00Z');
      if (!DAY_RE.test(day) || isNaN(dm) || new Date(dm).toISOString().slice(0, 10) !== day) return { ok: false, error: '날짜가 맞지 않습니다' };
      const tm = dayMs(kstDay(now));
      if (dm < tm - 365 * 86400000) return { ok: false, error: '1년 넘게 지난 날짜는 고를 수 없습니다' };
      if (dm > tm + 731 * 86400000) return { ok: false, error: '2년 안의 날짜만 고를 수 있습니다' };
    }
    if (time && (!day || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(time))) return { ok: false, error: '시각이 맞지 않습니다' };
    const r = await schedSetDate(env, cur, day, time, now);
    if (!r.ok) return r;
    const was = r.before ? startTxt(r.before, now) : '날짜 미정';
    if (!r.past) {
      await lvBump(env);
      const st = (await schedStarts(env, now))[id] || null;
      await chatAdd(env, 'me', id, SECBY + no + ' 시작 날짜 ' + was + ' → ' + (st && st.day ? startTxt(st, now) : '날짜 미정'), '', cur.test);
      return { ok: true, id: id, start: st };
    }
    dateMsg = no + ' 시작 날짜 ' + was + ' → 지난 시각(' + day + (time ? ' ' + time : '') + ')이라 지금 할 일 맨 앞으로 — 다음에 바로 가져갑니다';
  }
  if (act === 'later' || act === 'now' || dateMsg) {
    if (cur.status !== 'sent') return { ok: false, error: '대기 중인 항목만 나중에로 바꿀 수 있습니다' };
    /* [150] 예약 칸의 '대기로' = 지금 진행 버튼(itemButton)·일정 깨우기와 같게 지금 할 일 맨 앞으로 */
    const set = { later: act === 'later' ? 1 : 0 };
    if (act !== 'later') {
      const mn = await env.DB.prepare("SELECT MIN(COALESCE(ord, id)) m FROM agent_inbox WHERE status = 'sent' AND COALESCE(later, 0) = 0 AND id != ?1").bind(id).first();
      const mv = mn && mn.m != null && Number.isFinite(Number(mn.m)) ? Number(mn.m) : id; /* 순서 값은 0·음수일 수 있어 num() 을 쓰지 않는다 */
      set.ord = Math.min(mv, id) - 1;
    }
    const u = await itemSet(env, id, 'sent', 'web', { on: true, from: ['sent'], set: set, now: now });
    if (!u.ok) return u;
    await chatAdd(env, 'me', id, SECBY + (dateMsg || (no + (act === 'later' ? ' 나중에로 미룸(예약 칸)' : ' 지금 할 일 맨 앞으로 — 다음에 바로 가져갑니다'))), '', cur.test);
    return { ok: true, id: id };
  }
  if (act === 'out') {
    const set = { done_ts: now, end_kind: 'out' }; if (note) set.result = note;
    /* [201] 비서실장은 결정 필요 카드도 뺄 수 있다(결정 카드 취소) */
    const u = await itemSet(env, id, 'cancel', SEC ? 'sec' : 'web', { on: true, from: SEC ? ['sent', 'wait', 'stop', 'decide'] : ['sent', 'wait', 'stop'], set: set, now: now });
    if (!u.ok) return { ok: false, error: SEC ? '대기·다음 단계 대기·멈춤·결정 필요 항목만 뺄 수 있습니다(진행 중이면 먼저 멈춤)' : '대기·다음 단계 대기·멈춤 항목만 뺄 수 있습니다' };
    await lockRelease(env, id);
    await chatAdd(env, 'me', id, SECBY + no + ' 목록에서 뺌' + (note ? ' — ' + note : ''), '', cur.test);
    return { ok: true, id: id };
  }
  if (act === 'note') {
    if (!note) return { ok: false, error: '메모를 적어 주세요' };
    if (END_ST.indexOf(cur.status) >= 0) return { ok: false, error: '끝난 항목에는 메모를 붙이지 않습니다' };
    if (!(await itemAppend(env, cur, '메모(' + kstDay(now).slice(5) + ' ' + kstHm(now) + (SEC ? ' ' + SECN + '이 대표님 말씀대로' : ' 대표님') + '): ' + note, now))) return { ok: false, error: '본문이 너무 깁니다(8천 자)' };
    await lvBump(env);
    await chatAdd(env, 'me', id, SECBY + no + ' 메모: ' + note, '', cur.test);
    return { ok: true, id: id };
  }
  if (act === 'restart') return await inboxRestart(env, id, BY);
  if (act === 'stop') {
    if (IN_PROG.indexOf(cur.status) < 0) return { ok: false, error: '진행 중인 항목만 멈출 수 있습니다' };
    /* 한 팀은 세션 하나로 일하므로 멈춤은 그 팀 전체(진행 중 일은 모두 멈춤으로) */
    return await ctlSet(env, rowTeam(cur), 'stop', BY);
  }
  if (act === 'answer' && SEC) return { ok: false, error: '결정 답은 decide_answer 로 기록해 주세요' };
  if (act === 'answer') return await itemAnswer(env, cur, String(b.choice || ''), cleanLines(b.note, ANS_NOTE_MAX, 80), 'web', now, false);
  return { ok: false, error: 'act 가 맞지 않습니다' };
}
/* 결정 선택지 키: decide_json 의 options, 없으면 본문의 "A …"/"B …" 줄(옛 작업목록 결정) */
function itemKeys(cur) {
  let keys = []; try { keys = (JSON.parse(cur.decide_json || '{}').options || []).map(function (o) { return o.key; }); } catch (e) {}
  if (!keys.length && !cur.decide_json && (cur.body != null || cur.text)) keys = taskOpts(itemBody(cur)).opts.map(function (o) { return o.key; });
  return keys;
}
/* 결정 답 한 길(화면 op item answer·버튼 글·비서실장). loose = 선택지와 안 맞는 글은 "의견"으로 받기(버튼 글·비서실장).
   [197] 선택지 없이 글만 보내면(choice 빈칸 + note) 화면에서도 "의견"(대표님 의견)으로 받는다. 옛 기록의 '메모대로'도 같은 뜻
   by: 'web'(대표님)·'sec'(비서실장이 대신) */
async function itemAnswer(env, cur, choice, note, by, now, loose) {
  const id = cur.id;
  if (cur.status !== 'decide') return { ok: false, error: '결정을 기다리는 항목이 아닙니다' };
  const keys = itemKeys(cur);
  choice = String(choice || '');
  note = String(note || '');
  if (choice === '의견' || choice === '메모대로') choice = '';
  if (loose && choice !== '보류' && keys.indexOf(choice) < 0) { if (choice) note = cut(choice + (note ? ' — ' + note : ''), ANS_NOTE_MAX); choice = ''; }
  if (choice && choice !== '보류' && keys.indexOf(choice) < 0) return { ok: false, error: '선택지가 맞지 않습니다' };
  if (!choice && !note) return { ok: false, error: keys.length ? '의견을 적어 주세요' : '답을 적어 주세요' };
  const ch = choice || '의견', said = ansSaid(ch);
  const who = by === 'sec' ? '비서실장이 대신' : '대표님';
  if (cur.pc) {
    /* 맡은 팀이 있는 결정: 예전 op answer 와 같다(채널이 가져가 그 팀에 넘김) */
    const u = await itemSet(env, id, 'answered', by, { on: true, from: ['decide'], set: { answer: ch, answer_note: note, answer_ts: now, answer_sent: 0 }, now: now });
    if (!u.ok) return { ok: false, error: '이미 답했습니다' };
  } else if (ch === '보류') {
    const u = await itemSet(env, id, 'cancel', by, { on: true, from: ['decide'], set: { answer: ch, answer_note: note, answer_ts: now, answer_sent: 1, done_ts: now, end_kind: 'hold', result: '보류' + (note ? ' — ' + note : '') }, now: now });
    if (!u.ok) return { ok: false, error: '이미 답했습니다' };
  } else {
    /* 맡은 팀이 없는 결정(옛 작업목록 결정): 답을 글 끝에 붙이고 대기 맨 위로 — 다음에 가져가는 팀이 답대로 이어서 한다 */
    if (!(await itemAppend(env, cur, '결정 답(' + kstDay(now).slice(5) + ' ' + kstHm(now) + ' ' + who + '): ' + said + (note ? ' — ' + note : ''), now))) return { ok: false, error: '본문이 너무 깁니다(8천 자)' };
    const mn = await env.DB.prepare("SELECT MIN(COALESCE(ord, id)) m FROM agent_inbox WHERE status = 'sent' AND COALESCE(later, 0) = 0").first();
    const top = Math.min(num(mn && mn.m) || id, id) - 1;
    const u = await itemSet(env, id, 'sent', by, { on: true, from: ['decide'], set: { answer: ch, answer_note: note, answer_ts: now, answer_sent: 1, later: 0, ord: top, done_ts: null }, now: now });
    if (!u.ok) return { ok: false, error: '이미 답했습니다' };
  }
  await chatAdd(env, 'me', id, (by === 'sec' ? refNo(id) + ' ' : '') + '결정: ' + said + (note ? ' — ' + (note.length > 400 ? note.slice(0, 399) + '…' : note) : ''), '', cur.test);
  return { ok: true, id: id, choice: ch };
}
/* 옛 번호 찾기: "#101"·"[128]"·"134"·글자. 목록 행(옮겨졌으면 새 번호) + 보관함 줄(agent_tasks 'archive') */
async function itemFind(env, q) {
  await ordEnsure(env);
  const s = clean(q, 40);
  if (!s) return { ok: false, error: '찾을 번호를 적어 주세요' };
  const rows = [], seen = {};
  const add = function (x) { if (!x || seen[x.id] || x.status === 'moved') return; seen[x.id] = 1; const st = st6(x); rows.push({ id: x.id, title: itemTitle(x), label: st.label, k: st.k, refs: String(x.old_refs || '') }); };
  const id = await resolveNo(env, s);
  if (id) add(await env.DB.prepare('SELECT ' + ITEM_SEL + ' FROM agent_inbox WHERE id = ?1').bind(id).first());
  const m = s.match(/^[#\[]?\s*([0-9]{1,4}(?:-[A-Za-z0-9]{1,4})?)\s*\]?$/);
  if (m) {
    const r = await env.DB.prepare('SELECT ' + ITEM_SEL + " FROM agent_inbox WHERE status != 'moved' AND (',' || REPLACE(COALESCE(old_refs, ''), ' ', '') || ',') LIKE ?1 ORDER BY id DESC LIMIT 5").bind('%' + (s.charAt(0) === '#' ? '#' + m[1] : '[' + m[1] + ']') + ',%').all();
    ((r && r.results) || []).forEach(add);
  }
  let arch = [];
  try {
    const ar = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'archive'").first();
    const tok = m ? (s.charAt(0) === '#' ? '#' + m[1] : '[' + m[1] + ']') : s;
    arch = String((ar && ar.v) || '').split('\n').filter(function (l) { return l.indexOf(tok) >= 0; }).slice(0, 5).map(function (l) { return clean(l, 200); });
  } catch (e) {}
  return { ok: true, q: s, rows: rows.slice(0, 8), arch: arch };
}
/* ===== 2026-12-23 [222]·[224] 대표님이 직접 할 일 =====
   팀이 대신 못 하는 대표님 손일(사이트맵 제출·열쇠 넣기·스크립트 붙여넣기·서치콘솔 확인 등)을 한 칸에 모은다.
   agent_tasks 'ceo-todo' = { n: 다음 번호, rows: [{ id, t(할 일 글), no(관련 목록 번호), imp(1=중요), due(YYYY-MM-DD), ts, done_ts, by }] }
   - 넣기·끝내기: 팀 도구 ev 'ceo'({act:'add', text, no, imp, due} / {act:'done', id} / {act:'list'}) — 명령줄 list.mjs ceo …
   - 화면 버튼: op 'ceo-act' {id, act:'done'|'later'|'skip'|'undo'}(옛 op 'ceo-done'·'ceo-undo' 도 받음). [했어요] → 끝냄 + 보고 채팅 한 줄(관련 번호가 있으면 그 번호로) → 팀이 이어서 함
   - 작업목록 사본 맨 위(일정 다음) '## 대표님이 직접 할 일' 칸 → 비서실장 아침 브리핑이 중요한 것부터 남은 것만 매일 알림
   - 끝낸 것은 3일 동안만 화면에 '끝냄'으로 보이고 그 뒤 지움. 같은 제목이 남아 있으면 새로 안 넣고 그 줄을 고침 */
/* 2026-12-26 [231]·[232] 버튼 3개(했어요·나중에·안 할래요)와 쉬운 설명 칸
   행에 더해진 칸: why(왜) miss(안 하면) mins(걸리는 시간) rec('must'|'good'|'skip') rec_why(추천 이유) steps([{s, copy, url}]) chk(저절로 확인할 조건)
     later_ts(나중에로 미룸) skip_ts(안 할래요) done_by('대표님'|'자동 확인'|팀) done_note(확인한 근거) fu(이 버튼으로 만든 지시 번호)
   o.skips = [{ id, t, no, chk, ts }] — 안 하겠다고 하신 일. 화면에서 사라진 뒤에도 남겨 같은 일을 다시 올리지 못하게 한다(300개)
   한 줄(JSON)을 통째로 읽고 쓰므로, 읽은 뒤 다른 곳이 먼저 썼으면(값이 달라졌으면) 다시 읽어 되풀이한다 — 버튼을 잇달아 눌러도 앞의 것이 안 지워진다 */
/* 2026-12-26 [240] "할까요?" 방식: who 'team'(팀이 할 일 — 대표님은 [네, 해 주세요]만) | 'me'(대표님만 되는 일). 옛 행은 who 없음 = 'me'
   team 행: how(팀이 하는 일) hand(대표님 손 — '없음' 또는 '구글 로그인 한 번') risk(위험) perm(CEO_PERM) go_ts([네] 누른 시각 → 팀이 하는 중)
   me 행: need(CEO_NEED — 이 다섯 가지뿐) then(그 뒤 팀이 이어서 하는 일) steps
   ask 행 [242]: who 'ask'(대표님께 묻는 것) — q(질문 한 줄) opts(답 단추 2~4개, '모르겠어요'는 늘 저절로 붙음) then(답을 받으면 할 일) looked(먼저 찾아본 곳) ans(고른 답)
   [네]·답은 화면 단추로만(비서실장·팀 도구로는 못 누름). 지우기·돈·공개 글은 한 건에 하나씩 perm 을 달아 매번 따로 묻는다 */
const CEO_PERM = { none: '', account: '대표님 계정에서 바꿔요', delete: '지우는 일이에요', money: '돈이 드는 일이에요', public: '밖에 보이는 글이에요' };
const CEO_NEED = { login: '로그인', password: '비밀번호', code: '인증번호', card: '카드', key: '열쇠 입력' };
const CEO_DUNNO = '모르겠어요';
const CEO_DONE_KEEP = 3 * 86400000, CEO_SKIP_KEEP = 30 * 86400000, CEO_SKIPS = 300;
/* 읽기 실패·값 깨짐이면 err:1 — 넣기·끝내기는 이때 저장하지 않는다(빈 목록으로 덮어써 통째로 지워지지 않게). 보기·브리핑은 빈 목록으로 */
async function ceoGet(env) {
  let r = null;
  try { r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'ceo-todo'").first(); } catch (e) { return { n: 1, rows: [], skips: [], err: 1 }; }
  if (!r) return { n: 1, rows: [], skips: [], raw: null };
  if (r.v == null || r.v === '') return { n: 1, rows: [], skips: [], raw: '' };
  try {
    const o = JSON.parse(r.v);
    if (!o || typeof o !== 'object' || !Array.isArray(o.rows)) return { n: 1, rows: [], skips: [], err: 1 };
    return { n: num(o.n) || 1, rows: o.rows, skips: Array.isArray(o.skips) ? o.skips : [], raw: r.v };
  } catch (e) { return { n: 1, rows: [], skips: [], err: 1 }; }
}
/* 진짜 있는 날짜만(2027-13-45 거절) */
function ceoDay(d) { d = String(d || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null; const t = Date.parse(d + 'T00:00:00Z'); return !isNaN(t) && new Date(t).toISOString().slice(0, 10) === d ? d : null; }
const CEO_AGAIN = 'ceo-again';
async function ceoPut(env, o, now) {
  const rows = o.rows.filter(function (x) { return x.done_ts ? now - x.done_ts < CEO_DONE_KEEP : x.skip_ts ? now - x.skip_ts < CEO_SKIP_KEEP : true; });
  const v = JSON.stringify({ n: o.n, rows: rows, skips: (o.skips || []).slice(-CEO_SKIPS) });
  const r = o.raw == null
    ? await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('ceo-todo', ?1, ?2, '', 0) ON CONFLICT(k) DO NOTHING RETURNING k").bind(v, now).first()
    : await env.DB.prepare("UPDATE agent_tasks SET v = ?1, ts = ?2 WHERE k = 'ceo-todo' AND COALESCE(v, '') = ?3 RETURNING k").bind(v, now, o.raw).first();
  if (!r) throw new Error(CEO_AGAIN);
  o.raw = v;
  await lvBump(env);
}
async function ceoTry(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) { if (!e || e.message !== CEO_AGAIN) throw e; if (i >= 5) return { ok: false, error: '다른 곳에서 같은 목록을 고치는 중입니다 — 한 번 더 눌러 주세요' }; }
  }
}
/* 남은 일: 중요 먼저 → 기한 빠른 순(기한 없음 뒤) → 넣은 순. '나중에'·'안 할래요'는 빠진다(브리핑·알림·기한 지남도 여기만 봄) */
export function ceoOpen(rows) {
  return (rows || []).filter(function (x) { return !x.done_ts && !x.later_ts && !x.skip_ts && !x.go_ts; }).sort(function (a, b) {
    return (b.imp ? 1 : 0) - (a.imp ? 1 : 0) || String(a.due || '9999').localeCompare(String(b.due || '9999')) || a.id - b.id;
  });
}
/* 화면·비서실장이 쓰는 네 묶음 */
export function ceoParts(rows) {
  const by = function (k) { return (rows || []).filter(function (x) { return x[k] && (k === 'done_ts' || !x.done_ts); }).sort(function (a, b) { return b[k] - a[k]; }); };
  return { open: ceoOpen(rows), go: by('go_ts'), later: by('later_ts').filter(function (x) { return !x.skip_ts; }), done: by('done_ts'), skipped: by('skip_ts') };
}
const CEO_REC = { must: '꼭 하세요', good: '하면 좋아요', skip: '안 해도 돼요' };
function ceoLine(x) { return (x.imp ? '(중요) ' : '') + (x.who === 'team' ? '할까요? ' : x.who === 'ask' ? '여쭤볼 것: ' : '') + x.t + (x.due ? ' — 기한 ' + x.due : '') + (x.no ? ' [' + x.no + ']' : ''); }
/* 같은 일인지: 글자만 남겨 견줌 */
function ceoNorm(t) { return String(t || '').toLowerCase().replace(/[^0-9a-z가-힣]+/g, ''); }
function ceoLike(a, b) {
  a = ceoNorm(a); b = ceoNorm(b); if (!a || !b) return 0; if (a === b) return 1;
  const g = function (s) { const m = {}; for (let i = 0; i < s.length - 1; i++) { const k = s.substr(i, 2); m[k] = (m[k] || 0) + 1; } return m; };
  const A = g(a), B = g(b); let hit = 0; for (const k in A) if (B[k]) hit += Math.min(A[k], B[k]);
  return 2 * hit / Math.max(1, a.length + b.length - 2);
}
/* 여러 줄 붙여넣기 글은 줄바꿈·들여쓰기를 그대로 둔다 */
function ceoCopy(s) { return String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').trim(); }
/* 저절로 확인할 조건 — 정해진 모양만(sites-tools/agentlog/ceo-check.mjs 가 읽는다) */
function ceoChk(c) {
  if (c == null || c === '') return { v: null };
  if (typeof c !== 'object') return { err: 'chk 모양이 맞지 않습니다' };
  const k = String(c.k || ''), host = String(c.host || ''), path = String(c.path || '');
  if (k === 'secret') { const d = String(c.dir || ''), n = String(c.name || ''); if (!/^[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+){0,4}$/.test(d) || !/^[A-Z0-9_]{2,40}$/.test(n)) return { err: 'chk secret 은 dir(폴더)·name(비밀값 이름)' }; return { v: { k: k, dir: d, name: n } }; }
  if (k === 'crawl') { const ua = String(c.ua || ''); if (!/^[a-z0-9.-]{4,80}$/.test(host) || !/^\/[A-Za-z0-9_./-]{0,120}$/.test(path) || !/^[A-Za-z0-9./]{3,30}$/.test(ua)) return { err: 'chk crawl 은 host·path·ua(로봇 이름)' }; return { v: { k: k, host: host, path: path, ua: ua, since: num(c.since) || Date.now() } }; }
  return { err: 'chk 종류는 secret·crawl' };
}
/* [240] 제목·하는 일에 지우기·돈·공개 글 낱말이 있는데 perm 이 다르면 거절. 낱말만 겹친 것이면 safe:'이유' 로(지우지 않는다는 뜻 등) */
const CEO_WORD = { delete: /지우|지운|지워|지웁|삭제|없애|없앱|내려요|내립|내리기|내려서|빼요|뺍니다|빼기|폐기|비워요|제거|해지|탈퇴|초기화/, money: /결제해|결제하|결제를|구매|구입|유료|입금|송금|충전|돈을|돈이|요금제|[0-9천만] ?원/, public: /게시|발행|공개|답글|후기를|글을 올|글 올|올려요|올리기|올립/ };
function ceoRisk(x, safe) {
  if (safe) return '';
  const t = (x.t || '') + ' ' + (x.how || ''), hit = Object.keys(CEO_WORD).filter(function (k) { return CEO_WORD[k].test(t); });
  if (hit.length > 1) return '지우기·돈·공개 글이 한 카드에 섞여 보입니다(' + hit.map(function (k) { return CEO_PERM[k]; }).join(', ') + ') — 한 건씩 나누세요. 낱말만 겹쳤으면 safe:"이유"';
  if (hit.length && x.perm !== hit[0]) return '글에 "' + (t.match(CEO_WORD[hit[0]]) || [''])[0] + '"가 있습니다 — perm:' + hit[0] + '(' + CEO_PERM[hit[0]] + ') 로 따로 물으세요. 낱말만 겹쳤으면 safe:"이유"';
  return '';
}
/* 제목·설명 칸을 검사해 x 에 담는다. need=1 이면 새 규격 칸이 다 있어야 한다. 틀리면 이유 글 */
function ceoFill(x, b, need) {
  const one = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); };
  if (need || b.text != null) {
    const t = one(b.text); if (!t) return '제목(text)이 필요합니다';
    if (t.length > 40) return '제목은 쉬운 말 한 줄 40자 안으로(지금 ' + t.length + '자) — 누르는 순서·주소는 steps 로';
    if (/https?:|www\.|\.(com|kr|net|xml)\b|→/i.test(t)) return '제목에 주소나 누르는 순서(→)를 넣지 않습니다 — steps 로';
    const en = (t.match(/[A-Za-z]{2,}/g) || []).filter(function (w) { return !/^(PC|CCTV|TV|QR|AI)$/.test(w); });
    if (en.length) return '제목에 영어를 넣지 않습니다(' + en.slice(0, 3).join(', ') + ') — 쉬운 우리말로';
    x.t = clean(t, 40);
  }
  /* [240] 누가 하는 일인지: 팀이 할 수 있으면 순서를 드리지 않고 묻는다 */
  if (need || b.who != null) {
    const w = String(b.who || '');
    if (w !== 'team' && w !== 'me' && w !== 'ask') return 'who 는 team(팀이 할 일 — "할까요?"로 물음)·ask(질문 — 답 단추)·me(대표님만 되는 일: 로그인·비밀번호·인증번호·카드·열쇠 입력) 중 하나';
    if (x.who !== w) { ['steps', 'need', 'then', 'how', 'hand', 'risk', 'perm', 'safe', 'q', 'opts', 'looked'].forEach(function (k) { delete x[k]; }); need = 1; }
    x.who = w;
  }
  if (x.who === 'team' && (b.steps != null || b.need != null)) return '팀이 할 일에는 누르는 순서(steps)·need 를 넣지 않습니다 — 대표님은 [네, 해 주세요]만 누르시고, 로그인이 필요하면 hand 에 적은 뒤 팀이 준비되면 who:me 로 그 한 번만 부탁';
  if (x.who === 'ask' && b.steps != null) return '질문에는 누르는 순서(steps)를 넣지 않습니다 — 질문 한 줄(q)과 답 단추(opts)만';
  if (x.who === 'ask' && (need || b.opts != null)) {
    const os = Array.isArray(b.opts) ? b.opts.map(one).filter(Boolean) : [];
    if (os.indexOf(CEO_DUNNO) >= 0) os.splice(os.indexOf(CEO_DUNNO), 1);
    if (os.length < 2 || os.length > 4 || new Set(os).size !== os.length || os.some(function (v) { return v.length > 14; })) return '답 단추(opts)는 서로 다른 2~4개, 하나에 14자 안으로("' + CEO_DUNNO + '"는 저절로 붙음)';
    x.opts = os.map(function (v) { return clean(v, 14); });
  }
  if (x.who === 'me' && (need || b.need != null)) {
    if (!Object.prototype.hasOwnProperty.call(CEO_NEED, String(b.need))) return '대표님만 할 일은 need 가 login(로그인)·password(비밀번호)·code(인증번호)·card(카드)·key(열쇠 입력) 중 하나일 때뿐 — 아니면 who:team 으로 "할까요?"';
    x.need = String(b.need);
  }
  if (x.who === 'team' && (need || b.perm != null)) {
    if (!Object.prototype.hasOwnProperty.call(CEO_PERM, String(b.perm))) return 'perm 은 none·account(계정에서 바꿈)·delete(지우기)·money(돈)·public(공개 글) 중 하나 — 지우기·돈·공개 글은 다른 일에 섞지 말고 한 건으로 따로';
    x.perm = String(b.perm);
  }
  const F = (x.who === 'team' ? [['how', '팀이 하는 일', 140], ['hand', '대표님 손', 40], ['risk', '위험', 110]] : x.who === 'me' ? [['then', '그 뒤 팀이 이어서 하는 일', 110]] : x.who === 'ask' ? [['q', '질문 한 줄', 60], ['then', '답을 받으면 할 일', 110], ['looked', '먼저 찾아본 곳(메모·저장소·지난 보고)', 90]] : []).concat([['why', '왜 하는지', 90], ['miss', '안 하면 어떻게 되는지', 90], ['mins', '걸리는 시간', 20], ['rec_why', '추천 이유', 90]]);
  for (const f of F) {
    if (!need && b[f[0]] == null) continue;
    const v = one(b[f[0]]); if (!v) return f[1] + '(' + f[0] + ')가 필요합니다';
    if (v.length > f[2]) return f[1] + '(' + f[0] + ')는 ' + f[2] + '자 안으로(지금 ' + v.length + '자)';
    x[f[0]] = clean(v, f[2]);
  }
  if (need || b.rec != null) { if (!Object.prototype.hasOwnProperty.call(CEO_REC, String(b.rec))) return '추천(rec)은 must(꼭 하세요)·good(하면 좋아요)·skip(안 해도 돼요) 중 하나'; x.rec = String(b.rec); }
  if (x.who !== 'team' && x.who !== 'ask' && (need || b.steps != null)) {
    if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > 12) return '하는 법(steps)은 1~12단계';
    const st = [];
    for (const q of b.steps) {
      const s = one(q && q.s); if (!s || s.length > 140) return '하는 법 한 단계는 1~140자';
      const y = { s: clean(s, 140) }, c = ceoCopy(q.copy), u = one(q.url);
      if (c) { if (c.length > 600) return '복사할 글은 600자 안으로'; y.copy = c; }
      if (u) { if (!/^https:\/\/[^\s"'<>]{4,300}$/.test(u)) return '열 주소(url)는 https:// 로'; y.url = u; }
      st.push(y);
    }
    x.steps = st;
  }
  if (x.who === 'team') { const sf = clean(one(b.safe), 90), w = ceoRisk(x, sf || (b.text == null && b.how == null && b.perm == null ? x.safe : '')); if (w) return w; if (sf) x.safe = sf; else if (b.text != null || b.how != null || b.perm != null) delete x.safe; }  /* 예외 이유(safe)는 남겨 둔다. 글을 고치면 다시 검사 */
  if (b.imp != null && b.imp !== '') x.imp = Number(b.imp) ? 1 : 0;
  if (b.due != null) { if (b.due === '') x.due = ''; else { const d = ceoDay(b.due); if (!d) return '기한은 2027-01-05 처럼 있는 날짜로 — 지금 "' + clean(b.due, 20) + '"'; x.due = d; } }
  /* 관련 번호는 목록 번호 숫자만(예 214, [214]) — 132-D1 같은 글은 거절(엉뚱한 번호로 지시가 가지 않게) */
  if (b.no != null) { const n0 = String(b.no).trim().replace(/^\[|\]$/g, ''); if (n0 && !/^\d{1,6}$/.test(n0)) return '관련 번호는 숫자만(예 214) — 지금 "' + clean(n0, 20) + '"'; x.no = n0; }
  if (b.chk !== undefined) { const c = ceoChk(b.chk); if (c.err) return c.err; if (c.v) x.chk = c.v; else delete x.chk; }
  return '';
}
export async function ceoEv(env, b, by, now) { return await ceoTry(function () { return ceoEv1(env, b, by, now); }); }
/* [240] 대표님이 화면에서 읽으신 글(seen)이 지금 저장된 글과 같을 때만 [네]·답을 받는다 — 읽는 사이 글이 바뀌면 다시 읽으시게. 화면 ceoSeen 과 같은 차례 */
function ceoSeen(x) { return JSON.stringify([x.t || '', x.how || '', x.hand || '', x.risk || '', x.perm || '', x.q || '', x.opts || [], x.then || '', String(x.no || ''), x.why || '', x.miss || '', x.mins || '', x.rec || '', x.rec_why || '']); }
async function ceoEv1(env, b, by, now) {
  const act = String(b.act || '');
  const o = await ceoGet(env);
  if (o.err && act !== 'list') return { ok: false, error: '대표님 할 일 목록을 읽지 못했습니다 — 잠시 뒤 다시(지금 목록은 그대로 둠)' };
  if (act === 'list' && o.err) return { ok: false, error: '대표님 할 일 목록을 읽지 못했습니다 — 잠시 뒤 다시' };
  if (act === 'list') return Object.assign({ ok: true, skips: o.skips }, ceoParts(o.rows));
  if (act === 'add') {
    const x = { id: 0, t: '', no: '', imp: 0, due: '', ts: now, by: clean(by, 20) };
    const bad = ceoFill(x, b, 1); if (bad) return { ok: false, error: bad };
    /* 안 하겠다고 하신 일은 다시 올리지 않는다. 비슷하기만 한 다른 일이면 force:'이유' 로 */
    if (!b.force) {
      const ck = x.chk ? JSON.stringify(Object.assign({}, x.chk, { since: 0 })) : '';
      const sk = o.skips.find(function (s) { return ceoLike(s.t, x.t) >= 0.6 || (ck && s.chk && JSON.stringify(Object.assign({}, s.chk, { since: 0 })) === ck); });
      const sn = !sk && x.no && o.skips.find(function (s) { return s.no === x.no; });
      if (sn) return { ok: false, skipped: sn.id, error: '같은 일 [' + x.no + '] 에서 대표님이 안 하겠다고 하신 것이 있습니다(할일' + sn.id + ' "' + sn.t + '") — 말만 바꾼 같은 일이면 올리지 마세요. 정말 다른 일이면 --force "이유"' };
      if (sk) return { ok: false, skipped: sk.id, error: '대표님이 안 하겠다고 하신 일과 같거나 비슷합니다(할일' + sk.id + ' "' + sk.t + '") — 올리지 말고 그 부분을 빼고 마무리하세요. 정말 다른 일이거나 대표님이 다시 시키셨을 때만 --force "이유"' };
    }
    const gone = o.rows.find(function (q) { return q.go_ts && !q.done_ts && ceoLike(q.t, x.t) >= 0.8; });
    if (gone && !b.force) return { ok: false, error: '이미 [네]를 받아 팀이 하고 있는 일입니다(할일' + gone.id + ' "' + gone.t + '") — 다시 묻지 마세요' };
    const same = o.rows.find(function (q) { return !q.done_ts && !q.skip_ts && !q.go_ts && ceoNorm(q.t) === ceoNorm(x.t); });
    if (same) { const bad2 = ceoFill(same, Object.assign({}, b, { imp: x.imp || same.imp, due: x.due || same.due || '', no: x.no || same.no || '' }), 0); if (bad2) return { ok: false, error: bad2 }; await ceoPut(env, o, now); return { ok: true, id: same.id, same: 1 }; }
    x.id = o.n++; o.rows.push(x);
    await ceoPut(env, o, now);
    return { ok: true, id: x.id };
  }
  const id = num(b.id), i = o.rows.findIndex(function (r) { return r.id === id; });
  if (['done', 'undo', 'later', 'skip', 'yes', 'answer', 'edit', 'del'].indexOf(act) < 0) return { ok: false, error: 'act 는 add·done·later·skip·undo·edit·del·list 중 하나' };
  if ((act === 'yes' || act === 'answer') && by !== '대표님') return { ok: false, error: '[네, 해 주세요]와 답은 대표님이 화면에서만 누르십니다' };
  if (i < 0) return { ok: false, error: '그 번호가 없습니다' };
  const x = o.rows[i], was = x.done_ts ? 'done' : x.skip_ts ? 'skip' : x.go_ts ? 'go' : x.later_ts ? 'later' : 'open';
  if (act === 'del') { o.rows.splice(i, 1); await ceoPut(env, o, now); return { ok: true, id: id, del: 1 }; }
  /* [240] 팀이 할 일·질문은 대표님의 [네]·답 없이 '했어요'로 끝낼 수 없다(팀 도구·비서실장·저절로 확인 모두). 물을 필요가 없어졌으면 del */
  if (act === 'done' && (x.who === 'team' || x.who === 'ask') && (was === 'open' || was === 'later')) return { ok: false, error: '대표님이 아직 ' + (x.who === 'team' ? '[네, 해 주세요]를' : '답을') + ' 누르지 않으신 일입니다 — 끝냄으로 바꿀 수 없어요. 물을 필요가 없어졌으면 ceo del ' + id };
  if (act === 'yes' && was === 'go') return { ok: true, id: id, already: 1, row: x };
  if (act === 'yes' && x.who !== 'team') return { ok: false, error: '팀이 대신 할 수 있는 일이 아닙니다' };
  if (act === 'answer' && (x.who !== 'ask' || (x.opts || []).concat(CEO_DUNNO).indexOf(String(b.ans)) < 0)) return { ok: false, error: '고를 수 있는 답이 아닙니다' };
  if ((act === 'yes' || act === 'answer') && (was === 'open' || was === 'later') && String(b.seen || '') !== ceoSeen(x)) return { ok: false, error: '읽으시는 사이에 카드 글이 바뀌었어요. 바뀐 글을 한 번 더 읽고 눌러 주세요' };
  if (act === 'edit') {
    /* 대표님이 읽고 [네] 하신 글은 바꾸지 않는다 — 할 일이 달라지면 새로 묻는다 */
    if (was === 'go') return { ok: false, error: '대표님이 이미 [네]를 누르신 일입니다 — 하는 일이 달라지면 새 카드로 다시 물으세요' };
    const bad = ceoFill(x, b, 0); if (bad) return { ok: false, error: bad };
    await ceoPut(env, o, now);
    return { ok: true, id: id, row: x };
  }
  if ((act === 'undo' && was === 'open') || act === was) return { ok: true, id: id, already: 1, row: x };
  if (was === 'go' && (act === 'later' || act === 'skip')) return { ok: false, error: '팀이 하고 있는 일입니다 — 먼저 되돌리기를 눌러 주세요' };
  if (act !== 'undo' && (was === 'done' || was === 'skip')) return { ok: false, error: was === 'done' ? '이미 끝낸 일입니다 — 먼저 되돌리기를 눌러 주세요' : '안 하기로 하신 일입니다 — 먼저 되돌리기를 눌러 주세요' };
  if (was === 'skip') o.skips = o.skips.filter(function (s) { return s.id !== id; });
  const fu0 = num(x.fu), ans0 = x.ans || '', wk0 = (Array.isArray(x.wk) ? x.wk : [x.wk]).map(num).filter(Boolean);
  if (act === 'undo' && x.done_by === '자동 확인') delete x.chk; /* 저절로 끝냄을 대표님이 되돌리셨으면 다시 저절로 끝내지 않는다 */
  delete x.done_ts; delete x.done_by; delete x.done_note; delete x.skip_ts; delete x.later_ts; delete x.go_ts; delete x.fu; delete x.ans; delete x.wk;
  if (act === 'done') { x.done_ts = now; x.done_by = clean(by, 20); if (b.note) x.done_note = clean(b.note, 160); }
  if (act === 'later') x.later_ts = now;
  if (act === 'yes') x.go_ts = now;
  if (act === 'answer') { x.done_ts = now; x.done_by = clean(by, 20); x.ans = String(b.ans); }
  if (act === 'skip') { x.skip_ts = now; o.skips.push(Object.assign({ id: id, t: x.t, no: x.no || '', ts: now }, x.chk ? { chk: x.chk } : {})); }
  await ceoPut(env, o, now);
  return { ok: true, id: id, row: x, was: was, fu0: fu0, ans0: ans0, wk0: wk0 };
}
/* 한 건을 쉬운 글로(비서실장이 꺼져 있을 때 [무슨 말이에요?] 기본 답) */
export function ceoPlain(x) {
  return { head: '‘' + x.t + '’ 이 일은 이런 거예요.', groups: [{ key: 'ceo', title: '', more: 0, items: [['여쭤볼 것', x.q], [x.who === 'ask' ? '답을 받으면' : '그 뒤 팀이', x.then], ['팀이 하는 일', x.how], ['대표님 손', x.hand], ['위험', x.risk], ['왜 하나요', x.why], ['안 하면', x.miss], ['걸리는 시간', x.mins], ['팀 추천', x.rec ? CEO_REC[x.rec] + (x.rec_why ? ' — ' + x.rec_why : '') : '']]
    .filter(function (p) { return p[1]; }).map(function (p) { return { text: p[0] + ': ' + p[1], sub: '' }; }) }], notes: [] };
}
/* 일정 칸 줄(앞 "- " 없이). agent_tasks 'sched' 가 없으면 옛 작업목록(훅이 보낸 'list')의 일정 칸 */
async function schedLines(env) {
  const sr = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'sched'").first();
  if (sr && sr.v != null) return String(sr.v).split('\n').map(function (l) { return l.trim().replace(/^-\s+/, ''); }).filter(Boolean);
  const tr = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'list'").first();
  let t = {}; try { t = JSON.parse((tr && tr.v) || '{}') || {}; } catch (e) {}
  return (Array.isArray(t.sched) ? t.sched : []).map(function (x) { return x.from + (x.to && x.to !== x.from ? '~' + x.to.slice(5) : '') + (x.time ? ' ' + x.time : '') + ' ' + x.text + (x.ref ? ' ' + String(x.ref).split(',').map(function (r) { return '[' + r + ']'; }).join('') : ''); });
}
/* 일정 칸 넣기·빼기(list_sched {act:'add'|'del', line}). 줄은 "2026-12-30 18:00 무엇 [92]" 모양, 날짜순 */
async function schedEv(env, b, now) {
  const act = String(b.act || '').trim();
  const line = clean(String(b.line == null ? '' : b.line).replace(/^\s*[-*]\s+/, ''), 200);
  if (['add', 'del'].indexOf(act) < 0 || !line) return { ok: false, error: 'act(add|del) 와 line 이 필요합니다' };
  const L = await schedLines(env);
  if (act === 'add') {
    if (!/^\d{4}-\d{2}-\d{2}(~(\d{4}-)?\d{2}-\d{2})?( \d{1,2}:\d{2})? \S/.test(line)) return { ok: false, error: '줄은 "2026-12-30 18:00 무엇 [92]" 처럼 날짜로 시작해야 합니다' };
    if (L.indexOf(line) < 0) { if (L.length >= 60) return { ok: false, error: '일정이 60줄을 넘습니다' }; L.push(line); L.sort(); }
  } else {
    let i = L.indexOf(line);
    if (i < 0) { const hit = L.map(function (l, k) { return l.indexOf(line) >= 0 ? k : -1; }).filter(function (k) { return k >= 0; }); if (hit.length === 1) i = hit[0]; else return { ok: false, error: hit.length ? '여러 줄에 맞습니다 — 줄 전체를 적어 주세요' : '그 줄이 없습니다' }; }
    L.splice(i, 1);
  }
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('sched', ?1, ?2, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind(L.join('\n'), now).run();
  await lvBump(env);
  return { ok: true, n: L.length, lines: L };
}
/* [148] 일정 칸 시각이 되면 그 줄의 [번호] 를 깨운다(2026-12-18).
   - 날짜 하나짜리 줄만(범위 줄 "~" 은 매일 도는 일 안내라 건너뜀). 줄 날짜(한국 시간)가 오늘이고 시각이 지났으면(시각 없으면 09:00) 그 줄의 [번호]·#번호 항목이
     대기·나중에(status 'sent')일 때만 대기 맨 앞으로(itemSet 한 길, by '일정'). 진행 중·다음 단계 대기·결정 필요·멈춤·완료·뺌·보류는 그대로.
   - 같은 줄·같은 날은 한 번만: agent_tasks 'schedwake-<날짜>-<줄 해시>' 를 먼저 넣은 쪽만 깨운다(두 길이 동시에 와도 한 번).
   - 부르는 곳: 채널 가져가기(ev 'inbox-claim', 15초마다)에서 1분에 한 번('schedwake-at' 시각으로 조절) + worker.js 크론 맨 앞(force).
   - 스위치(items-on)가 꺼져 있으면 아무것도 안 함. 8일 지난 기록은 지운다. */
const SCHED_WAKE_MS = 60 * 1000;
function lineHash(s) { let h = 2166136261; s = String(s); for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
function hm5(t) { const m = String(t || '').match(/^(\d{1,2}):(\d{2})$/); return m ? (m[1].length < 2 ? '0' : '') + m[1] + ':' + m[2] : '09:00'; }
export async function schedWake(env, now, o) {
  o = o || {};
  now = Number(now) || Date.now();
  if (!env || !env.DB || !(await itemsOn(env))) return { ok: true, off: 1, woke: [] };
  if (!o.force) {
    const g = await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('schedwake-at', '', ?1, '', 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts WHERE excluded.ts - agent_tasks.ts >= ?2 RETURNING k").bind(now, SCHED_WAKE_MS).first();
    if (!g) return { ok: true, skip: 1, woke: [] };
  } else {
    await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('schedwake-at', '', ?1, '', 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts").bind(now).run();
  }
  await ordEnsure(env);
  const today = kstDay(now), hm = kstHm(now), woke = [];
  const lines = await schedLines(env);
  for (const l of lines) {
    const x = schedObjs([l])[0];
    /* 범위 줄("12-18~12-24 18:00 …")은 '매일 저절로 도는 일' 안내라 깨우지 않는다 — 날짜 하나짜리 줄만 */
    if (!x || x.from !== x.to || x.from !== today || hm < hm5(x.time)) continue;
    const refs = [];
    String(x.text).replace(/\[\s*(\d{1,7}(?:-[A-Za-z0-9]{1,4})?)\s*\]|#\s*(\d{1,7})/g, function (m0, a, b) { refs.push(a ? '[' + a + ']' : '#' + b); return m0; });
    if (!refs.length) continue;
    /* 같은 줄·같은 날 한 번만 — 먼저 넣은 쪽만 RETURNING 을 받는다 */
    const got = await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, '', 0) ON CONFLICT(k) DO NOTHING RETURNING k").bind('schedwake-' + today + '-' + lineHash(l), clean(l, 200), now).first();
    if (!got) continue;
    const seen = {};
    for (const ref of refs) {
      const id = await resolveNo(env, ref);
      if (!id || seen[id]) continue;
      seen[id] = 1;
      const cur = await env.DB.prepare('SELECT id, text, title, status, later, test FROM agent_inbox WHERE id = ?1').bind(id).first();
      if (!cur || cur.status !== 'sent') continue;
      const mn = await env.DB.prepare("SELECT MIN(COALESCE(ord, id)) m FROM agent_inbox WHERE status = 'sent' AND COALESCE(later, 0) = 0 AND id != ?1").bind(id).first();
      const mv = mn && mn.m != null && Number.isFinite(Number(mn.m)) ? Number(mn.m) : id;
      const ord = Math.min(mv, id) - 1;
      const u = await itemSet(env, id, 'sent', '일정', { on: true, from: ['sent'], set: { later: 0, ord: ord, pc: null, taken_ts: null, wait_on: null }, now: now });
      if (!u.ok) continue;
      woke.push(id);
      await chatAdd(env, cardOf('bonbu1'), id, '일정 시각: ' + refNo(id) + ' ' + cut(itemTitle(cur), 40) + ' → 대기 맨 앞', '', cur.test);
    }
  }
  try { await env.DB.prepare("DELETE FROM agent_tasks WHERE k LIKE 'schedwake-2%' AND ts < ?1").bind(now - 8 * 86400000).run(); } catch (e) {}
  return { ok: true, woke: woke };
}
/* [150] 예약 칸 날짜(2026-12-18): 일정 줄의 [번호]·#번호 → 항목 번호(resolveNo, 옛 번호도)마다
   { day, time }: 날짜 하나짜리 줄 중 아직 안 지난 가장 이른 것(지난 기준은 schedWake 와 같음 — 시각 없으면 09:00),
   { rf, rt, rtime }: 날짜 하나짜리가 없을 때 참고용 — 아직 안 끝난 범위 줄 중 시작이 가장 이른 것. 일정 칸을 읽기만 한다 */
async function schedStarts(env, now) {
  now = Number(now) || Date.now();
  const today = kstDay(now), hm = kstHm(now), out = {}, ids = {};
  for (const l of await schedLines(env)) {
    const x = schedObjs([l])[0]; if (!x) continue;
    const one = x.from === x.to;
    if (one ? (x.from < today || (x.from === today && hm >= hm5(x.time))) : x.to < today) continue;
    const refs = [];
    String(x.text).replace(/\[\s*(\d{1,7}(?:-[A-Za-z0-9]{1,4})?)\s*\]|#\s*(\d{1,7})/g, function (m0, a, b) { refs.push(a ? '[' + a + ']' : '#' + b); return m0; });
    for (const ref of refs) {
      if (!(ref in ids)) { try { ids[ref] = await resolveNo(env, ref); } catch (e) { ids[ref] = null; } }
      const id = ids[ref]; if (!id) continue;
      const o = out[id] || (out[id] = {}), t = x.time ? hm5(x.time) : '';
      if (one) { if (!o.day || x.from + (t || '09:00') < o.day + (o.time || '09:00')) { o.day = x.from; o.time = t; } }
      else if (!o.rf || x.from < o.rf) { o.rf = x.from; o.rt = x.to; o.rtime = t; }
    }
  }
  Object.keys(out).forEach(function (k) { if (out[k].day) { delete out[k].rf; delete out[k].rt; delete out[k].rtime; } });
  return out;
}
/* 예약 칸 날짜 글: "12월 30일(수) 09:10", 범위는 "12월 18일(금)~12월 24일(목) 18:00" */
function mdDay(day, now) { const d = new Date(dayMs(day)); return (String(day).slice(0, 4) !== kstDay(now || Date.now()).slice(0, 4) ? d.getUTCFullYear() + '년 ' : '') + (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일(' + WEEK_KO[d.getUTCDay()] + ')'; }
function startTxt(s, now) {
  if (s && s.day) return mdDay(s.day, now) + (s.time ? ' ' + s.time : '');
  if (s && s.rf) return mdDay(s.rf, now) + '~' + mdDay(s.rt, now) + (s.rtime ? ' ' + s.rtime : '');
  return '';
}
/* 예약 칸 순서: 날짜 하나 → 범위(참고) → 날짜 미정, 같으면 원래 순서 */
function startKey(s) { return s && s.day ? '0' + s.day + (s.time || '09:00') : s && s.rf ? '1' + s.rf : '2'; }
/* [153] 예약 항목 시작 날짜 바꾸기(화면 act 'date' {id, day, time}). 일정 칸 고치기는 schedEv(add·del) 길만 쓴다.
   - 대상 줄 = 이 항목을 가리키는 날짜 하나짜리 줄 중 아직 안 지난 것(범위 줄·지난 줄은 손대지 않음).
   - 줄의 번호가 모두 이 항목이면 "내 줄", 다른 번호(못 찾는 번호 포함)가 섞이면 "여러 번호 줄" — 여러 번호 줄은 날짜를 바꾸지 않고 이 항목 번호만 떼어 낸다.
   - day 있음: 가장 이른 내 줄의 날짜·시각만 바꾸고(글은 그대로), 내 줄이 없으면 "날짜 [시각] 제목 [번호]" 새 줄. 새 날짜보다 이른 다른 줄에서는 이 항목 번호만 떼어
     (그 줄 글은 일정 안내로 남음) 보이는 날짜가 고른 날짜와 같게 한다.
   - day 빈 값(날짜 미정): 대상 줄 모두에서 이 항목 번호만 뗀다(줄 글은 일정 안내로 남아 지울 일이 없음).
   - 고른 시각이 이미 지났으면 줄을 쓰지 않고 바로 지금 할 일 맨 앞으로(일정 깨우기와 같은 결과 — 지난 날짜는 깨우기가 안 보므로 여기서 바로). */
function schedRefs(text) { const r = []; String(text).replace(/\[\s*(\d{1,7}(?:-[A-Za-z0-9]{1,4})?)\s*\]|#\s*(\d{1,7})/g, function (m0, a, b) { r.push({ m: m0, ref: a ? '[' + a + ']' : '#' + b }); return m0; }); return r; }
async function schedSetDate(env, cur, day, time, now) {
  const id = cur.id, today = kstDay(now), hm = kstHm(now), ids = {};
  const res = async function (ref) { if (!(ref in ids)) { try { ids[ref] = await resolveNo(env, ref); } catch (e) { ids[ref] = null; } } return ids[ref]; };
  const mine = [];
  for (const l of await schedLines(env)) {
    const x = schedObjs([l])[0]; if (!x || x.from !== x.to) continue;
    if (x.from < today || (x.from === today && hm >= hm5(x.time))) continue;
    const rf = schedRefs(x.text); let me = 0, other = 0;
    for (const r of rf) { if ((await res(r.ref)) === id) me++; else other++; }
    if (me) mine.push({ l: l, x: x, rf: rf, solo: !other });
  }
  mine.sort(function (a, b) { return (a.x.from + hm5(a.x.time)) < (b.x.from + hm5(b.x.time)) ? -1 : 1; });
  const before = await schedStarts(env, now);
  const strip = async function (o) { /* 이 항목 번호만 떼어 낸 줄로 바꾼다 */
    let t = o.x.text; for (const r of o.rf) { if (ids[r.ref] === id) t = t.split(r.m).join(' '); }
    t = t.replace(/\s{2,}/g, ' ').trim();
    const nl = o.x.from + (o.x.time ? ' ' + o.x.time : '') + ' ' + (t || '(번호 뗀 일정)');
    await schedEv(env, { act: 'del', line: o.l }, now); await schedEv(env, { act: 'add', line: nl }, now);
  };
  if (!day) { for (const o of mine) await strip(o); return { ok: true, before: before[id] || null }; }
  const t = time ? hm5(time) : '';
  if (day < today || (day === today && hm >= (t || '09:00'))) return { ok: true, past: true, before: before[id] || null };
  const key = day + (t || '09:00');
  const own = mine.find(function (o) { return o.solo; });
  for (const o of mine) { if (o === own) continue; if (!o.solo || o.x.from + hm5(o.x.time) < key) await strip(o); }
  if (own) {
    await schedEv(env, { act: 'del', line: own.l }, now);
    const r = await schedEv(env, { act: 'add', line: day + (t ? ' ' + t : '') + ' ' + own.x.text }, now);
    if (!r.ok) return r;
  } else {
    const ttl = cut(String(itemTitle(cur)).replace(/\[[^\]]*\]|#\s*\d+/g, ' ').replace(/\s+/g, ' ').trim(), 50) || '예약한 일';
    const r = await schedEv(env, { act: 'add', line: day + (t ? ' ' + t : '') + ' ' + ttl + ' [' + id + ']' }, now);
    if (!r.ok) return r;
  }
  return { ok: true, before: before[id] || null };
}
/* 작업목록 사본 커밋을 맡을 한 곳(컴퓨터·팀) — 10분 임대, 같은 곳이 다시 오면 연장. {release:1} 이면 내려놓기 */
const MDW_MS = 10 * 60 * 1000;
async function mdWriter(env, b, pc, now) {
  const me = pc + '/' + teamOf(b);
  if (b.release) { await env.DB.prepare("DELETE FROM agent_tasks WHERE k = 'md-writer' AND v = ?1").bind(me).run(); return { ok: true, writer: false }; }
  /* 비었거나 만료됐거나 나면 가져감(ts = 만료 시각). 두 곳이 같이 와도 한 문장 upsert 라 한쪽만 */
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('md-writer', ?1, ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts, pc = excluded.pc WHERE agent_tasks.v = excluded.v OR agent_tasks.ts < ?4")
    .bind(me, now + MDW_MS, pc, now).run();
  const r = await env.DB.prepare("SELECT v, ts FROM agent_tasks WHERE k = 'md-writer'").first();
  const who = r ? String(r.v) : '', p = who.split('/');
  return { ok: true, writer: who === me, holder: who ? (PC_LABEL[p[0]] || p[0]) + ' ' + teamLabel(p[1]) : '', exp: r ? r.ts : 0 };
}

/* ===================== 본부팀 2개·잠금 (2026-12-18 [128], 지시 #101) =====================
   - 팀: 채널·훅이 모든 요청에 team(bonbu1|bonbu2)을 싣는다. team 이 없는 옛 채널 요청은 무조건 bonbu1(사무실 컴 옛 코드가 끊기지 않게).
     조회는 COALESCE(team,'bonbu1'). 팀 카드 키: 본부1팀 'main'(옛 기록·사진 그대로), 본부2팀 'bonbu2'.
   - 잠금 agent_lock: k = 'repo:<폴더>'(sites-tools 는 'repo:sites-tools/<첫 폴더>') 또는 'deploy'. 지시가 doing 에서 다른 상태로 가면 그 지시 잠금을 모두 푼다.
     exp = 마지막 갱신 + 30분(그 팀 ctl 3초 신호·바쁨 신호가 갱신), 만든 지 6시간이면 무조건 푼다. 배포 잠금은 15분(다시 take 하면 연장).
   - 잠금 거절(다른 지시가 잡음·앞 지시 결과 필요): 그 지시를 wait + wait_on {repos,needs} + 이유 한 줄로 두고, 막힘이 풀리면 가져가기에서 '다시 시작'으로 준다.
   - 가져가기 순서: ① 이 팀의 기다리던 지시 중 막힘이 풀린 것 ② 대기(ord 순) ③ 다른 팀의 막힘 풀린 지시 — 그 팀 신호(thb-팀)가 10분 넘게 없을 때만. */
const LOCK_MS = 30 * 60 * 1000, LOCK_MAX_MS = 6 * 3600 * 1000, DEPLOY_MS = 15 * 60 * 1000, TEAM_GONE_MS = 10 * 60 * 1000;
function teamOf(b) { const t = b && b.team; return typeof t === 'string' && Object.prototype.hasOwnProperty.call(TEAMS, t) ? t : 'bonbu1'; }
function rowTeam(x) { return x && x.team && TEAMS[x.team] ? x.team : 'bonbu1'; }
function cardOf(team) { return (TEAMS[team] || TEAMS.bonbu1).card; }
function teamLabel(team) { return (TEAMS[team] || TEAMS.bonbu1).label; }
function busyKey(pc, team) { return team === 'bonbu1' ? 'busy-' + pc : 'busy-' + pc + '-' + team; }
function uniq(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
/* 저장소 이름 → 잠금 키. 글자·숫자·._- 와 슬래시 하나(sites-tools/첫 폴더)만 */
function repoKey(r) {
  r = String(r == null ? '' : r).trim().replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9._-]{1,60}(\/[A-Za-z0-9._-]{1,60})?$/.test(r) || /(^|\/)\.{1,2}(\/|$)/.test(r)) return '';
  return 'repo:' + r;
}
/* 같은 곳인지: 같거나, 한쪽이 다른 쪽의 위 폴더(repo:sites-tools ↔ repo:sites-tools/agentlog) */
function keyHit(a, b) { return a === b || a.indexOf(b + '/') === 0 || b.indexOf(a + '/') === 0; }
function parseWo(s) { try { const o = JSON.parse(s || 'null'); return o && typeof o === 'object' ? o : null; } catch (e) { return null; } }
async function lockSweep(env, now) {
  await env.DB.prepare('DELETE FROM agent_lock WHERE exp < ?1 OR ts < ?2').bind(now, now - LOCK_MAX_MS).run();
}
function lockView(x) {
  let files = []; try { files = JSON.parse(x.files || '[]') || []; } catch (e) {}
  return { k: x.k, kind: x.kind, team: x.team, team_label: teamLabel(x.team), pc: x.pc ? (PC_LABEL[x.pc] || x.pc) : '', inbox_id: x.inbox_id || null, label: x.label || '', files: files, ts: x.ts, exp: x.exp };
}
/* 지금 잠금 목록(만료 정리 뒤). 표가 없거나 오류면 빈 목록 */
async function lockList(env, now) {
  try {
    await ordEnsure(env);
    await lockSweep(env, now);
    const rs = await env.DB.prepare('SELECT k, kind, team, pc, inbox_id, label, files, ts, exp FROM agent_lock ORDER BY ts, k').all();
    return ((rs && rs.results) || []).map(lockView);
  } catch (e) { return []; }
}
function lockWho(l, on) {
  return l.kind === 'deploy' ? l.team_label + '이 ' + (l.label || '사이트') + ' 배포 중'
    : l.team_label + '이 ' + (l.label || l.k.replace(/^repo:/, '')) + ' 작업 중' + (l.inbox_id ? '(' + noLb(l.inbox_id, on) + ')' : '');
}
/* 앞 지시 결과가 필요한지: 끝나지(done·cancel) 않은 첫 지시 */
async function needWhy(env, needs, on) {
  if (!needs.length) return '';
  const q = function (cols) { return env.DB.prepare('SELECT ' + cols + ' FROM agent_inbox WHERE id IN (' + needs.map(function (_, i) { return '?' + (i + 1); }).join(', ') + ') ORDER BY id').bind(...needs).all(); };
  let rs; try { rs = await q('id, status, moved_to'); } catch (e) { rs = await q('id, status'); }
  for (const x0 of (rs && rs.results) || []) {
    /* [132] 옮겨진 옛 행(moved)은 새 번호(moved_to)를 따라가 그 상태로 본다. 새 번호를 모르면 끝나지 않은 것으로(저절로 시작하지 않게) */
    let x = x0, hop = 0;
    while (x && x.status === 'moved' && hop++ < 5) x = x.moved_to ? await env.DB.prepare('SELECT id, status, moved_to FROM agent_inbox WHERE id = ?1').bind(x.moved_to).first() : null;
    if (!x) return noLb(x0.id, on) + ' 결과가 필요해 기다림';
    if (x.status !== 'done' && x.status !== 'cancel') return noLb(x.id, on) + ' 결과가 필요해 기다림';
  }
  return '';
}
/* 기다리는 이유(지금 기준). 풀렸으면 '' */
async function waitWhy(env, id, wo, locks) {
  if (!wo) return '';
  /* [252] 대표님을 기다리는 일: 답이 와서 깨웠거나(woke) 다시 확인할 때(at)가 되면 풀림 */
  if (wo.ceo && !wo.ceo.woke && !(num(wo.ceo.at) && Date.now() >= num(wo.ceo.at))) return '대표님 기다리는 중: ' + (wo.ceo.what || '');
  const needs = (Array.isArray(wo.needs) ? wo.needs : []).map(num).filter(function (x) { return x && x !== id; }).slice(0, 10);
  const ks = (Array.isArray(wo.repos) ? wo.repos : []).filter(function (k) { return typeof k === 'string' && k.indexOf('repo:') === 0; });
  const on = needs.length || ks.length ? await itemsOn(env) : false;
  const why = await needWhy(env, needs, on);
  if (why) return why;
  const hit = (locks || []).find(function (l) { return l.kind === 'repo' && l.inbox_id !== id && ks.some(function (k) { return keyHit(k, l.k); }); });
  return hit ? lockWho(hit, on) : '';
}
/* 지시를 끝내거나 미루면 그 지시 잠금을 모두 푼다 */
async function lockRelease(env, id) {
  try { await env.DB.prepare('DELETE FROM agent_lock WHERE inbox_id = ?1').bind(id).run(); } catch (e) {}
}
/* 그 팀·컴퓨터의 잠금 만료를 30분 뒤로(1분에 한 번만 실제로 씀) */
async function lockTouch(env, team, pc, now) {
  try { await env.DB.prepare("UPDATE agent_lock SET exp = ?1 WHERE team = ?2 AND pc = ?3 AND kind = 'repo' AND exp < ?4").bind(now + LOCK_MS, team, pc, now + LOCK_MS - 60000).run(); } catch (e) {}
}
/* ev 'lock': 고칠 저장소·필요한 앞 지시를 알리고 잠근다. 전부 아니면 무 — 하나라도 막히면 방금 것까지 풀고 그 지시를 기다림으로 */
async function lockTake(env, b, pc, now) {
  await ordEnsure(env);
  const id = num(b.inbox_id), team = teamOf(b);
  if (!id) return { ok: false, error: 'inbox_id' };
  const cur = await env.DB.prepare('SELECT id, status, pc, team, test FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!cur) return { ok: false, error: '그 지시가 없습니다' };
  if (cur.pc !== pc || rowTeam(cur) !== team) return { ok: false, error: '다른 팀·컴퓨터가 맡은 지시입니다' };
  if (['done', 'cancel', 'sent', 'decide', 'stop', 'moved'].indexOf(cur.status) >= 0) return { ok: false, error: '진행 중인 지시가 아닙니다(' + (INBOX_STATUS[cur.status] || cur.status) + ')' };
  const keys = uniq((Array.isArray(b.repos) ? b.repos : []).map(repoKey).filter(Boolean)).slice(0, 8);
  const needs = uniq((Array.isArray(b.needs) ? b.needs : []).map(num).filter(function (x) { return x && x !== id; })).slice(0, 10);
  const label = clean(b.label, 60);
  const files = JSON.stringify((Array.isArray(b.files) ? b.files : []).map(function (f) { return clean(f, 120); }).filter(Boolean).slice(0, 20));
  await lockSweep(env, now);
  const on = await itemsOn(env);
  let why = await needWhy(env, needs, on), handTo = null;
  if (!why && keys.length) {
    await env.DB.batch(keys.map(function (k) {
      return env.DB.prepare("INSERT OR IGNORE INTO agent_lock (k, kind, team, pc, inbox_id, label, files, ts, exp) VALUES (?1, 'repo', ?2, ?3, ?4, ?5, ?6, ?7, ?8)").bind(k, team, pc, id, label, files, now, now + LOCK_MS);
    }));
    const all = await lockList(env, now);
    const hit = all.find(function (l) { return l.kind === 'repo' && l.inbox_id !== id && keys.some(function (k) { return keyHit(k, l.k); }); });
    if (hit) { why = lockWho(hit, on); if (hit.team && hit.team !== team && TEAMS[hit.team]) handTo = hit.team; }
  }
  if (why) {
    await lockRelease(env, id);
    /* [200] 다른 팀이 같은 사이트를 잡고 있으면 그 팀에 넘긴다(풀리면 그 팀이 ①로 이어서 받음) */
    const wset = { wait_on: JSON.stringify({ repos: keys, needs: needs }), result: clean(why, 100) };
    if (handTo) wset.team = handTo;
    await itemSet(env, id, 'wait', 'pc', { set: wset, now: now, noEnd: cur.status === 'doing' });
    if (handTo) await chatAdd(env, cardOf(team), id, noLb(id, on) + ' ' + teamLabel(handTo) + '에 넘겼어요: ' + why + '. 같은 사이트는 같은 팀이 이어서 해요.', pc, cur.test);
    else await chatAdd(env, cardOf(team), id, noLb(id, on) + ' 기다려요: ' + why + '. 풀리면 이어서 할게요.', pc, cur.test);
    /* 팀 카드에서 '하는 일'로 남지 않게 그 지시 기록을 닫는다(다시 시작하면 새로 열림) */
    if (cur.status === 'doing') await logAdd(env, [now, pc, cardOf(team), 'end', 'inbox-' + id, clean(noLb(id, on), 100), clean('기다림: ' + why, 100), null, null, cur.test ? 1 : 0], team);
    return { ok: true, locked: false, wait: true, reason: handTo ? teamLabel(handTo) + '이 같은 사이트를 하고 있어 그 팀에 넘김(' + why + ')' : why };
  }
  /* [200] 이 팀이 이 사이트를 맡았다고 적어 둔다(새 지시가 같은 사이트면 이 팀이 먼저 받음) */
  if (keys.length) { try { await affSet(env, keys, team, label, id, now); } catch (e) {} }
  /* 이미 잡고 있던 잠금은 이름·만료만 새로, 기다림 표시는 지운다 */
  if (keys.length) await env.DB.prepare("UPDATE agent_lock SET exp = ?1, label = ?2, files = ?3 WHERE inbox_id = ?4 AND kind = 'repo'").bind(now + LOCK_MS, label, files, id).run();
  await env.DB.prepare('UPDATE agent_inbox SET wait_on = NULL WHERE id = ?1 AND wait_on IS NOT NULL').bind(id).run();
  return { ok: true, locked: true, keys: keys, locks: await lockList(env, now) };
}
/* ev 'deploy-lock': 배포는 한 번에 한 팀만. 'deploy' 한 줄, 15분 뒤 자동 해제, 같은 팀·컴퓨터가 다시 take 하면 연장 */
async function deployLock(env, b, pc, now) {
  await ordEnsure(env);
  const team = teamOf(b), act = String(b.action || ''), id = num(b.inbox_id), repo = clean(b.repo, 60);
  await env.DB.prepare("DELETE FROM agent_lock WHERE k = 'deploy' AND (exp < ?1 OR ts < ?2)").bind(now, now - LOCK_MAX_MS).run();
  const get = async function () { const x = await env.DB.prepare("SELECT k, kind, team, pc, inbox_id, label, files, ts, exp FROM agent_lock WHERE k = 'deploy'").first(); return x ? lockView(x) : null; };
  if (act === 'take') {
    await env.DB.prepare("INSERT OR IGNORE INTO agent_lock (k, kind, team, pc, inbox_id, label, files, ts, exp) VALUES ('deploy', 'deploy', ?1, ?2, ?3, ?4, NULL, ?5, ?6)").bind(team, pc, id, repo, now, now + DEPLOY_MS).run();
    const r = await env.DB.prepare("UPDATE agent_lock SET exp = ?1, label = ?2, inbox_id = COALESCE(?3, inbox_id) WHERE k = 'deploy' AND team = ?4 AND pc = ?5 RETURNING exp").bind(now + DEPLOY_MS, repo, id, team, pc).first();
    if (r) return { ok: true, got: true, exp: r.exp };
    const h = await get();
    return { ok: true, got: false, holder: h, reason: h ? lockWho(h) : '다른 팀이 배포 중' };
  }
  if (act === 'release') {
    const r = await env.DB.prepare("DELETE FROM agent_lock WHERE k = 'deploy' AND team = ?1 AND pc = ?2 RETURNING k").bind(team, pc).first();
    return { ok: true, released: !!r };
  }
  if (act === 'status') return { ok: true, holder: await get() };
  return { ok: false, error: 'action 은 take·release·status 중 하나' };
}
/* 그 팀 채널 신호(thb-팀)가 10분 넘게 없으면 그 팀은 자리에 없는 것 */
async function teamGone(env, team, now) {
  const r = await env.DB.prepare('SELECT ts FROM agent_tasks WHERE k = ?1').bind('thb-' + team).first();
  return !r || now - (r.ts || 0) > TEAM_GONE_MS;
}
/* [196] 새 지시 번갈아 받기(2026-12-22 대표님 B안). agent_tasks 'turn-claim' 의 v = 다음에 받을 팀.
   차례가 아닌 팀은 새 지시(②)를 가져가지 않는다. 단, 차례인 팀이 받을 수 없으면 지금 팀이 받는다:
   45초 넘게 가져가러 오지 않음(꺼짐·메모리 80%·채널 3건 참) / 일시정지 / 진행 중 3건 꽉 참.
   차례 팀이 다른 컴퓨터면 그 컴퓨터가 볼 수 있는 지시가 있을 때만 막음(pc_only).
   막힘 풀린 지시(①·③)는 원래대로. 차례 기록이 없으면 먼저 온 팀이 받고 다음 차례를 넘긴다. */
const TURN_ALIVE_MS = 45 * 1000;
async function turnBlocks(env, team, now, on, pc) {
  const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'turn-claim'").first();
  const t = r && TEAMS[r.v] ? r.v : null;
  if (!t) return false;
  /* [281] 팀이 셋: 차례인 팀이 못 받으면 그다음 팀 차례로 본다. 내 앞에 받을 수 있는 팀이 있으면 기다린다 */
  const ks = Object.keys(TEAMS), at = ks.indexOf(t);
  for (let i = 0; i < ks.length; i++) {
    const k = ks[(at + i) % ks.length];
    if (k === team) return false;
    if (await turnCan(env, k, now, on, pc)) return true;
  }
  return false;
}
async function turnCan(env, t, now, on, pc) {
  const cl = await env.DB.prepare('SELECT ts, pc FROM agent_tasks WHERE k = ?1').bind('tcl-' + t).first();
  if (!cl || now - (cl.ts || 0) > TURN_ALIVE_MS) return false;
  /* 차례 팀이 다른 컴퓨터에 있으면, 그 컴퓨터가 볼 수 있는 새 지시가 남았을 때만 막는다(이 컴퓨터 전용 지시가 멈추지 않게) */
  if (cl.pc && cl.pc !== pc) {
    const v = await env.DB.prepare("SELECT id FROM agent_inbox WHERE status = 'sent' " + (on ? 'AND COALESCE(later, 0) = 0 ' : '') + pcOnlySql(cl.pc) + 'LIMIT 1').first();
    if (!v) return false;
  }
  if ((await ctlGet(env, t)).paused) return false;
  if (on && (await progCount(env, t)) >= TEAM_MAX_PROG) return false;
  return true;
}
async function turnPass(env, team, now) {
  const ks = Object.keys(TEAMS), next = ks[(ks.indexOf(team) + 1) % ks.length];
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('turn-claim', ?1, ?2, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind(next, now).run();
}
/* [200] 같은 사이트는 같은 팀이(2026-12-22 대표님). 새 지시 글에 사이트 이름이 있고, 그 사이트를 한 팀이
   지금 잡고 있거나(저장소 잠금) 최근 AFF_MS 안에 잡았으면(agent_tasks 'aff:repo:…' v={t,l,id}) 그 팀이 먼저 받는다.
   다시 시작한 지시는 전에 맡던 팀이 먼저. 그 팀이 못 받는 때(꺼짐 45초·일시정지·3건 참·다른 컴퓨터)는 번갈아([196])대로. */
const AFF_MS = 48 * 3600 * 1000;
const SITE_ALIAS = {
  allcarestudy: ['올케어스터디', '대시보드'], studyonlive: ['스터디온라이브'], semogwa: ['세상의모든과외', '세모과'],
  myclassup: ['우리동네과외'], 'king-study': ['공부끝판왕', 'kingstudy'], semoacademy: ['세상의모든학원'], classwawa: ['우리동네와와학원', '와와학원'],
  hakwon1: ['스터디스쿨핏', '스쿨핏', 'studyschoolfit'], hakwon2: ['스터디클래스핏', '클래스핏', 'studyclassfit'], hakwon3: ['스터디코치핏', '코치핏', 'studycoachfit'],
  allpaystore: ['올페이스토어', '올페이'], thecardpos: ['더카드포스'], danmalgi: ['단말기닷컴'], '24payshop': ['24페이'], '365posmall': ['365포스'],
  primeposkorea: ['프라임포스', '프라임pos'], primecardkorea: ['프라임카드'], primepaykorea: ['프라임페이', '프라임pay'], primebizkorea: ['프라임비즈', '프라임biz'],
  primeshopkorea: ['프라임샵', '프라임shop'], globaltalkup: ['글로벌톡업'], powerlandschool: ['우리아이회화'], powerlandprep: ['특목고회화'],
  powerlandtest: ['자격증대비'], powerlandbiz: ['비즈니스회화'], onepickpos: ['원픽포스'], protutorfit: ['프로튜터핏']
};
function affNorm(s) { return String(s == null ? '' : s).toLowerCase().replace(/[\s·.\-_]+/g, ''); }
/* 지시 글에 나온 저장소들(잠금 키 모양 'repo:…'). 별명표 + 저장소 이름 + 잠글 때 적은 한글 이름표(3자 이상) */
function affRepos(text, recs) {
  /* 첫 줄 앞부분에서만 찾는다(뒤쪽 예문·인용에 나온 이름 때문에 엉뚱한 팀으로 가지 않게). 다시 시작 안내 줄은 건너뜀 */
  const first = String(text == null ? '' : text).split('\n').map(function (l) { return l.trim(); }).filter(function (l) { return l && l.indexOf('[다시 시작]') !== 0; })[0] || '';
  const t = affNorm(first.slice(0, 60)), out = []; /* 첫 줄 앞 60자만(한 줄 긴 글 뒤쪽 예문에 걸리지 않게) */
  if (!t) return out;
  Object.keys(SITE_ALIAS).forEach(function (r) {
    const names = SITE_ALIAS[r].concat([r]);
    if (names.some(function (n) { n = affNorm(n); return n.length >= 2 && t.indexOf(n) >= 0; })) out.push('repo:' + r);
  });
  (recs || []).forEach(function (x) { const n = affNorm(x.l); if (n.length >= 3 && t.indexOf(n) >= 0 && out.indexOf(x.k) < 0) out.push(x.k); });
  return out;
}
async function affSet(env, keys, team, label, id, now) {
  await env.DB.batch(keys.map(function (k) {
    return env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind('aff:' + k, JSON.stringify({ t: team, l: label || '', id: id }), now);
  }));
}
/* 지금 사이트별 맡은 팀: 잠금이 먼저, 없으면 최근 기록 */
async function affLoad(env, now) {
  const recs = [];
  try {
    const rs = ((await env.DB.prepare("SELECT k, v, ts FROM agent_tasks WHERE k LIKE 'aff:repo:%' AND ts > ?1").bind(now - AFF_MS).all()).results) || [];
    rs.forEach(function (x) { let o = null; try { o = JSON.parse(x.v); } catch (e) {} if (o && TEAMS[o.t]) recs.push({ k: x.k.slice(4), t: o.t, l: o.l || '', ts: x.ts }); });
  } catch (e) {}
  const locks = (await lockList(env, now)).filter(function (l) { return l.kind === 'repo' && TEAMS[l.team]; });
  return { recs: recs, locks: locks };
}
/* 이 지시를 먼저 받을 팀(없으면 null). 여러 팀이 섞이면 null(번갈아대로) */
function affTeamOf(row, A) {
  if (row.rs && row.team && TEAMS[row.team]) return row.team;
  const ks = affRepos(row.text, A.recs.concat(A.locks.map(function (l) { return { k: l.k, l: l.label }; })));
  if (!ks.length) return null;
  const ts = [];
  ks.forEach(function (k) {
    const l = A.locks.find(function (x) { return keyHit(k, x.k); });
    let t = l ? l.team : null;
    if (!t) { const r = A.recs.filter(function (x) { return keyHit(k, x.k); }).sort(function (a, b) { return b.ts - a.ts; })[0]; t = r ? r.t : null; }
    if (t && ts.indexOf(t) < 0) ts.push(t);
  });
  return ts.length === 1 ? ts[0] : null;
}
/* 그 팀이 지금 그 지시를 받을 수 있는지(turnBlocks 와 같은 기준) */
async function teamCanTake(env, t, now, on, rowPcOnly) {
  try { return await teamCanTake0(env, t, now, on, rowPcOnly); } catch (e) { return false; } /* 오류면 '못 받음'(옛 방식으로 넘어가지 않게) */
}
async function teamCanTake0(env, t, now, on, rowPcOnly) {
  const cl = await env.DB.prepare('SELECT ts, pc FROM agent_tasks WHERE k = ?1').bind('tcl-' + t).first();
  if (!cl || now - (cl.ts || 0) > TURN_ALIVE_MS) return false;
  if (rowPcOnly && cl.pc && cl.pc !== rowPcOnly) return false;
  if ((await ctlGet(env, t)).paused) return false;
  if (on && (await progCount(env, t)) >= TEAM_MAX_PROG) return false;
  return true;
}
async function claimNext(env, pc, now, team) {
  team = TEAMS[team] ? team : 'bonbu1';
  await ordEnsure(env);
  /* [132] 스위치가 켜져 있으면: 팀마다 진행 중(taken+doing+answered) 3건까지, '나중에'(later=1) 는 가져가지 않음 */
  const on = await itemsOn(env);
  try {
    if (on && (await progCount(env, team)) >= TEAM_MAX_PROG) return null;
    /* ①·③ 기다리던 지시(잠금·앞 지시 결과 때문) 중 막힘이 풀린 것 */
    /* [159] 다른 컴퓨터 전용 항목은 건너뛴다(그 항목이 맨 앞이어도 다음 항목) */
    const ws = ((await env.DB.prepare("SELECT id, team, wait_on FROM agent_inbox WHERE status = 'wait' AND wait_on IS NOT NULL " + pcOnlySql(pc) + ORD_BY + ' LIMIT 40').all()).results) || [];
    let locks = null, ready = [];
    if (ws.length) {
      locks = await lockList(env, now);
      for (const x of ws) if (!(await waitWhy(env, x.id, parseWo(x.wait_on), locks))) ready.push(x);
    }
    const resume = async function (x) {
      const r = (await itemSet(env, x.id, 'taken', 'claim', { on: on, claim: true, team: team, from: ['wait'], same_wait: x.wait_on, set: { pc: pc, taken_ts: now, team: team, wait_on: null, result: null }, ret: 'id, text, ts, test, att, body', now: now })).row;
      const cw = (parseWo(x.wait_on) || {}).ceo;
      if (r && cw && cw.woke === 'ceo' && cw.note) { try { await itemAppend(env, r, cw.note, now); } catch (e) {} }
      if (r) delete r.body;
      if (r && cw) { r.ceo = 1; r.text = ceoWakeNote(cw) + '\n' + r.text; } /* [252] */
      if (r) { r.resume = 1; r.from_team = rowTeam(x); r.att = attOf(r.att); if (!r.att.length) delete r.att; }
      return r;
    };
    for (const x of ready) if (rowTeam(x) === team) { const r = await resume(x); if (r) return r; }
    /* ② 대기(대표님이 바꾼 순서 ord → id) — [196] 새 지시는 두 팀이 번갈아(차례가 아닌 팀은 건너뜀)
       [200] 단, 같은 사이트를 맡은 팀이 있으면 그 팀이 먼저(번갈아보다 앞). 그 팀이 못 받으면 번갈아대로 */
    const cands = ((await env.DB.prepare("SELECT id, text, team, rs, pc, pc_only, touch_ts FROM agent_inbox WHERE status = 'sent' " + (on ? 'AND COALESCE(later, 0) = 0 ' : '') + pcOnlySql(pc) + ORD_BY + ' LIMIT 10').all()).results) || [];
    if (!cands.length) return null;
    let A = null; try { A = await affLoad(env, now); } catch (e) { A = null; }
    let blocked = null, pickId = null, byAff = false;
    for (const c of cands) {
      /* [252] 다시 시작한 일은 하던 팀·컴퓨터가 먼저(고치던 것이 그 팀 폴더에 남아 있다). 10분 안에 못 가져가면 다른 팀도 */
      if (c.rs && c.pc && c.team && now - (num(c.touch_ts) || 0) < healT(env, HEAL_IDLE_MS)) { if (c.team !== team || c.pc !== pc) continue; pickId = c.id; byAff = true; break; }
      const a = A ? affTeamOf(c, A) : null;
      if (a === team) { pickId = c.id; byAff = true; break; }
      if (a && (await teamCanTake(env, a, now, on, c.pc_only || ''))) continue; /* 그 사이트 맡은 다른 팀 몫 */
      if (blocked === null) blocked = await turnBlocks(env, team, now, on, pc);
      if (blocked) continue; /* 차례가 아님 — 이 팀 몫(같은 사이트)이 뒤에 있는지만 더 본다 */
      pickId = c.id; break;
    }
    if (!pickId) return null;
    const r = (await itemSet(env, null, 'taken', 'claim', { on: on, claim: true, team: team, from: ['sent'], pick: 'SELECT ' + num(pickId), set: { pc: pc, taken_ts: now, team: team }, ret: 'id, text, ts, test, rs, att, answer, answer_note', now: now })).row;
    if (r) {
      if (!byAff) { try { await turnPass(env, team, now); } catch (e) {} }
      /* 다시 시작한 지시는 글 앞에 안내를 붙여 넘긴다(채널 코드는 그대로) */
      if (r.rs) r.text = (on ? RESTART_NOTE_ON : RESTART_NOTE) + (r.answer ? '\n대표님 답(이미 받음): ' + ansSaid(r.answer) + (r.answer_note ? ' / ' + String(r.answer_note).replace(/\n/g, ' ') : '') : '') + '\n' + r.text;
      delete r.rs; delete r.answer; delete r.answer_note;
      r.att = attOf(r.att); if (!r.att.length) delete r.att;
      return r;
    }
    /* ③ 다른 팀의 막힘 풀린 지시 — 그 팀이 10분 넘게 자리에 없을 때만 넘겨받는다 */
    const gone = {};
    for (const x of ready) {
      const t = rowTeam(x); if (t === team) continue;
      if (!(t in gone)) gone[t] = await teamGone(env, t, now);
      if (gone[t]) { const q = await resume(x); if (q) return q; }
    }
    return null;
  } catch (e) {
    return (await itemSet(env, null, 'taken', 'claim', { on: false, from: ['sent'], pick: "SELECT id FROM agent_inbox WHERE status = 'sent' " + pcOnlySql(pc) + "ORDER BY id LIMIT 1", set: { pc: pc, taken_ts: now }, ret: 'id, text, ts, test', now: now })).row || null;
  }
}
/* ===== 다시 시작([127] 대표님 추가 요청): 멈춘 지시를 다시 '보냄'(맨 앞)으로 되돌린다 =====
   멈춘 지시 = 앞 일 뒤(wait)이면서 결과가 "멈춤"으로 시작하는 것, 또는 즉시 멈춤을 누른 뒤에도 진행 중·받음으로 남은 것(멈춤 시각 > 받은 시각) */
/* [252] 두 번 하면 안 되는 일 */
const ONCE_NOTE = '배포·메일·시험 문의·공개 글·지우기처럼 두 번 하면 안 되는 일은 이미 됐는지(올린 기록·메모·라이브) 먼저 보고, 됐으면 다시 하지 마세요.';
const RESTART_NOTE = '[다시 시작] 앞서 멈춘 지시입니다. 작업목록·저장소에서 어디까지 됐는지 먼저 확인하고 이어서 하세요.';
/* [132-5] 켜진 뒤: 번호를 앞에 — 채널이 "[다시 시작] [134]" 로 알아보게 */
const RESTART_NOTE_ON = '[다시 시작] 앞서 멈춘 일입니다. 목록(작업목록 사본·list.mjs get 번호)·저장소에서 어디까지 됐는지 먼저 확인하고 이어서 하세요. ' + ONCE_NOTE;
function isStopped(x, ctl) {
  if (!x) return false;
  if (x.status === 'stop') return true; /* [132] 스위치가 켜진 뒤의 멈춤 */
  if (x.status === 'wait' && /^\s*멈춤/.test(x.result || '')) return true;
  return (x.status === 'doing' || x.status === 'taken') && !!(ctl && ctl.stop_ts && x.taken_ts && ctl.stop_ts > x.taken_ts);
}
async function stoppedRows(env, ctl, team) {
  await ordEnsure(env);
  const rs = await env.DB.prepare("SELECT id, status, result, taken_ts, team FROM agent_inbox WHERE status IN ('wait', 'doing', 'taken', 'stop') ORDER BY id LIMIT 50").all();
  return ((rs && rs.results) || []).filter(function (x) { return (!team || rowTeam(x) === team) && isStopped(x, ctl); });
}
/* ids 를 이 순서대로 대기 줄 맨 앞에 둔다 */
async function restartIds(env, ids, by) {
  if (!ids.length) return 0;
  await ordEnsure(env);
  const mn = await env.DB.prepare("SELECT MIN(COALESCE(ord, id)) m FROM agent_inbox WHERE status IN ('sent', 'wait')").first();
  let base = Math.min(Number(mn && mn.m) || ids[0], ids[0]) - ids.length;
  let n = 0;
  const from = ['wait', 'doing', 'taken', 'stop'].concat(by === 'sys' ? ['answered'] : []), on = await itemsOn(env);
  for (const id of ids) {
    let r = null;
    try { r = (await itemSet(env, id, 'sent', by, { from: from, set: Object.assign({ ord: base++, rs: 1, taken_ts: null, wait_on: null }, by === 'sys' ? {} : { pc: null }) })).row; } /* [252] 저절로 이어갈 땐 하던 컴퓨터를 남겨 그 창이 먼저 가져감 */
    catch (e) { r = (await itemSet(env, id, 'sent', by, { from: from, set: { pc: null, taken_ts: null } })).row; }
    if (r) { n++; await lockRelease(env, id); if (by !== 'sys') await chatAdd(env, by === 'secretary' ? 'main' : 'me', id, (by === 'secretary' ? '비서실장이 ' : '') + noLb(id, on) + ' 다시 시작', '', 0); }
  }
  return n;
}
export async function inboxRestart(env, id, by) {
  id = num(id);
  await ordEnsure(env);
  const x = id ? await env.DB.prepare('SELECT id, status, result, taken_ts, team FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
  if (!x) return { ok: false, error: '그 지시가 없습니다' };
  const ctl = await ctlGet(env, rowTeam(x));
  if (!isStopped(x, ctl)) return { ok: false, error: '멈춘 지시만 다시 시작할 수 있습니다' };
  const n = await restartIds(env, [id], by);
  return n ? { ok: true, id: id } : { ok: false, error: '다시 시작하지 못했습니다' };
}
/* 대기 줄(보냄·앞 일 뒤): 옮길 수 있는 것만, 가져갈 순서대로 */
async function queueRows(env) {
  await ordEnsure(env);
  try { return ((await env.DB.prepare("SELECT id, ord, status, text, test FROM agent_inbox WHERE status IN ('sent', 'wait') " + ORD_BY + ' LIMIT 50').all()).results) || []; }
  catch (e) { return ((await env.DB.prepare("SELECT id, NULL ord, status, text, test FROM agent_inbox WHERE status IN ('sent', 'wait') ORDER BY id LIMIT 50").all()).results) || []; }
}
/* 순서 바꾸기: 줄의 순서 값 묶음은 그대로 두고 자리만 바꿔 다시 나눠 준다(새 지시는 id 가 커서 늘 맨 뒤) */
export async function inboxMove(env, id, where) {
  id = num(id);
  if (!id || ['top', 'up', 'down'].indexOf(where) < 0) return { ok: false, error: '지시 번호와 옮길 곳(맨 위·위·아래)이 필요합니다' };
  const rows = await queueRows(env);
  const i = rows.findIndex(function (r) { return r.id === id; });
  if (i < 0) return { ok: false, error: '대기 중인 지시만 옮길 수 있습니다(시작한 지시는 순서를 바꿀 수 없음)' };
  const keys = rows.map(function (r) { return r.ord == null ? r.id : r.ord; });
  const ids = rows.map(function (r) { return r.id; });
  const j = where === 'top' ? 0 : where === 'up' ? Math.max(0, i - 1) : Math.min(rows.length - 1, i + 1);
  if (j === i) return { ok: true, id: id, pos: i + 1, moved: false };
  ids.splice(i, 1); ids.splice(j, 0, id);
  /* 같은 값이 겹치면(드묾) 1씩 벌린다 */
  for (let k = 1; k < keys.length; k++) if (keys[k] <= keys[k - 1]) keys[k] = keys[k - 1] + 1;
  await env.DB.batch(ids.map(function (x, k) { return env.DB.prepare("UPDATE agent_inbox SET ord = ?1 WHERE id = ?2 AND status IN ('sent', 'wait')").bind(keys[k], x); }));
  await lvBump(env);
  return { ok: true, id: id, pos: j + 1, moved: true };
}
/* 텔레그램 글자 보내기(대표님 대화방). 토큰은 주소에만 쓰고 응답·로그에 싣지 않는다 */
async function tgText(env, text) {
  if (!env.TG_TOKEN || !env.TG_CHAT) return false;
  try {
    const r = await fetch('https://api.telegram.org/bot' + env.TG_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: env.TG_CHAT, text: String(text).slice(0, 3500), disable_web_page_preview: true }) });
    return !!(r && r.ok);
  } catch (e) { return false; }
}
/* 텔레그램 웹훅 비밀 값: 새 시크릿 없이 토큰에서 만든다(SHA-256(토큰|sec) 16진 앞 32자) */
async function tgHookSecret(env) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(env.TG_TOKEN) + '|sec'));
  return Array.from(new Uint8Array(d)).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join('').slice(0, 32);
}
function kstHm(ms) { const d = new Date(Number(ms) + 9 * 3600000); return (d.getUTCHours() < 10 ? '0' : '') + d.getUTCHours() + ':' + (d.getUTCMinutes() < 10 ? '0' : '') + d.getUTCMinutes(); }
/* 기본 답(askAnswer 모양) → 줄글 */
function askText(a) {
  const L = [a.head || ''];
  (a.groups || []).forEach(function (g) {
    if (g.title) L.push(g.title);
    (g.items || []).forEach(function (it) { L.push('- ' + it.text + (it.sub ? ' (' + it.sub + ')' : '')); });
    if (g.more) L.push('- 외 ' + g.more + '건');
  });
  (a.notes || []).forEach(function (t) { L.push(t); });
  return L.filter(Boolean).join('\n');
}
/* [281] 본부3팀이 이 자리를 쓰고 있나: 켜진 기록이 있고, '비서실장 창만 켜져 있는' 때(되돌리기)가 아님 */
async function b3Live(env, now) {
  const r = await env.DB.prepare("SELECT ts FROM agent_tasks WHERE k = 'thb-bonbu3'").first();
  if (!r) return false;
  return now - (num(r.ts) || 0) < ONLINE_MS || !(await secAlive(env, now));
}
async function secLastHb(env) {
  const r = await env.DB.prepare("SELECT MAX(ts) ts FROM agent_tasks WHERE k LIKE 'sechb-%'").first();
  return (r && r.ts) || 0;
}
/* 기본 답으로 대신 답하기 — 아직 답이 없는 것만. 텔레그램에서 온 말이면 텔레그램으로도 */
async function secFallback(env, row, note, now) {
  let a; try { a = await askAnswer(env, row.text, now); } catch (e) { a = { head: '지금은 답을 만들지 못했습니다.', groups: [], notes: [] }; }
  a.notes = (a.notes || []).concat([note]);
  const txt = askText(a).slice(0, SEC_ANS_MAX);
  const r = await env.DB.prepare("UPDATE agent_sec SET status = 'done', answer = ?1, aj = ?2, fb = 1, answer_ts = ?3 WHERE id = ?4 AND status != 'done' RETURNING src").bind(txt, JSON.stringify(a), now, row.id).first();
  if (r && r.src === 'tg') await tgText(env, '나의 회사: ' + txt);
}
/* 답 없는 말 정리: 30초 넘게 아무도 안 가져갔거나, 가져가고 3분 넘게 답이 없으면 기본 답
   [226] 늦어진 원인은 비서실장이 답을 자기 화면에만 쓰고 보내지 않은 것 — 이제 비서실장 세션의 훅이 턴이 끝날 때 빠진 답을 보낸다.
   그래서 찾아보는 중인 답을 기본 답이 앞지르지 않게 90초 → 3분. 비서실장이 꺼진 게 분명하면(신호 끊김) 90초 그대로.
   앱에서 한 말(app)은 앱에 답이 이미 보이므로 기본 답을 만들지 않는다 */
async function secSweep(env, now) {
  if (!(await secEnsure(env))) return;
  const rs = await env.DB.prepare("SELECT id, ts, src, text, status, taken_ts FROM agent_sec WHERE status IN ('sent', 'taken', 'hold') AND ts > ?1 ORDER BY id LIMIT 10").bind(now - 86400000).all();
  const rows = (rs && rs.results) || [];
  const lateMs = rows.length && !(await secOnline(env, now)) ? 90 * 1000 : SEC_LATE_MS;
  /* [281] 비서실장 창이 막 꺼진 때는 팀이 30초 뒤부터 받으므로, 받을 팀이 켜져 있으면 기본 답을 30초 더 기다린다 */
  const offMs = rows.length && (await askTeamOn(env, now)) ? SEC_ON_MS * 2 : SEC_ON_MS;
  for (const x of rows) {
    if (x.src === 'app') { if (now - x.ts > 10 * 60000) await env.DB.prepare("UPDATE agent_sec SET status = 'done', answer = '앱에서 이어서 이야기했어요.', answer_ts = ?1 WHERE id = ?2 AND status = 'taken'").bind(now, x.id).run(); continue; }
    if (x.status === 'hold') { if (now - x.ts > SEC_ON_MS) await askPut(env, x, ASK_ERR, now, '나의 회사'); continue; }
    if (x.status === 'sent' && now - x.ts > offMs) await secFallback(env, x, SEC_OFF_NOTE, now);
    else if (x.status === 'taken' && now - (x.taken_ts || x.ts) > lateMs) await secFallback(env, x, SEC_LATE_NOTE, now);
  }
}
/* 대표님 말 저장(화면·텔레그램). 비서실장이 꺼져 있으면 바로 기본 답 */
async function secAdd(env, src, text, uid, test) {
  if (!(await secEnsure(env))) return { ok: false, error: '대화를 저장하지 못했습니다' };
  const now = Date.now();
  if (uid) { const dup = await env.DB.prepare('SELECT id FROM agent_sec WHERE tg_uid = ?1').bind(uid).first(); if (dup) return { ok: true, id: dup.id, dup: 1 }; }
  /* [281] 서버가 바로 처리할 말("본부1팀 멈춰" 등)은 'hold' 로 넣어 그 사이 다른 창이 가져가 두 번 처리하지 않게 한다. 처리할 말이 아니었으면 아래에서 'sent' 로 푼다 */
  const dir = (src === 'web' || src === 'tg') && !!askCmd(text) && !(await secAlive(env, now));
  const r = await env.DB.prepare("INSERT INTO agent_sec (ts, src, text, status, tg_uid, test) VALUES (?1, ?2, ?3, ?6, ?4, ?5) RETURNING id").bind(now, src, text, uid || null, test ? 1 : 0, dir ? 'hold' : 'sent').first();
  /* [281] 결정 답·멈춤처럼 팀이 대신 누르면 안 되는 것은 대표님 글자가 분명할 때만 서버가 바로 처리한다(비서실장 창이 켜져 있으면 예전처럼 그 창이) */
  if (r && dir) {
    let d = null; try { d = await askDirect(env, r.id, text, now); } catch (e) { d = ASK_ERR; }
    if (d) { await askPut(env, { id: r.id, src: src }, d, now, '나의 회사'); return { ok: true, id: r.id, online: true, direct: 1 }; }
    await env.DB.prepare("UPDATE agent_sec SET status = 'sent' WHERE id = ?1 AND status = 'hold'").bind(r.id).run();
  }
  const on = await secOnline(env, now);
  if (!on && r) await secFallback(env, { id: r.id, text: text }, SEC_OFF_NOTE, now);
  if (Math.random() < 0.02) { try { await env.DB.prepare('DELETE FROM agent_sec WHERE ts < ?1').bind(now - 60 * 86400000).run(); } catch (e) {} }
  return { ok: true, id: r && r.id, online: on };
}
async function secChat(env, now) {
  if (!(await secEnsure(env))) return { rows: [], online: false };
  await secSweep(env, now);
  const rs = await env.DB.prepare('SELECT * FROM (SELECT id, ts, src, text, status, taken_ts, answer, answer_ts, aj, fb, test, team FROM agent_sec WHERE ts > ?1 ORDER BY id DESC LIMIT ?2) ORDER BY id').bind(now - 7 * 86400000, SEC_HIST).all();
  const hb = await secLastHb(env);
  const rows = ((rs && rs.results) || []).map(function (x) {
    let aj = null; if (x.aj) { try { aj = JSON.parse(x.aj); } catch (e) {} }
    return { id: x.id, ts: x.ts, src: x.src, text: x.text, status: x.status === 'hold' ? 'sent' : x.status, answer: x.answer || '', answer_ts: x.answer_ts, aj: aj, fb: !!x.fb, test: !!x.test, by: x.team && TEAMS[x.team] ? teamLabel(x.team) : '' };
  });
  return { rows: rows, online: await secOnline(env, now), hb: hb || null };
}
/* ===================== [281] 대표님 말에 세 본부팀이 답하기 (2027-01-01) =====================
   비서실장을 본부3팀으로 바꾸면서, 화면·텔레그램·채팅에서 온 말은 쉬는 본부팀이 나눠 답한다.
   - 비서실장 창(sechb)이 30초 안에 살아 있으면 아무것도 하지 않는다 → 그 창이 예전처럼 답한다. 창을 끄면 저절로 팀이 받고, 다시 켜면 저절로 예전으로 돌아간다(되돌리기).
   - 팀 채널이 ev 'ctl' 에 ask 를 붙여 오면 'tak-<팀>' 에 표시하고, 답할 말이 있으면 한 팀만 가져간다(한 문장 UPDATE). 하던 일이 적은 팀 먼저, 같으면 본부3팀 먼저, 20초 넘게 기다린 말은 아무 팀이나.
   - 팀이 할 수 있는 것(askDo): 답하기, 지시 대신 넣기, 목록 단추 몇 가지, 대표님 할 일의 [했어요]·[나중에]·[안 할래요]. 모두 자기가 맡은 말(화면·텔레그램, 1시간 안)에만.
   - 팀이 못 하는 것: 결정 답·멈춤·일시정지·다시 시작·창 다시 켜기. 대표님 글자가 분명하면 서버가 바로 하고(askDirect), 아니면 화면 단추를 안내한다. [네, 해 주세요]와 답 단추는 늘 대표님만. */
const ASK_WAIT_MS = 20 * 1000, ASK_AGE_MS = 10 * 60000, ASK_DIR_MS = 3 * 60000;
const ASK_ERR = '안 됐어요. 처리하다 멈춰서 됐는지 확실하지 않아요.\n나의 회사 화면에서 팀 카드와 [결정 필요] 카드를 보시고 단추로 눌러 주세요.';
async function askTeamOn(env, now) { const r = await env.DB.prepare("SELECT MAX(ts) ts FROM agent_tasks WHERE k LIKE 'tak-%'").first(); return now - ((r && r.ts) || 0) < SEC_ON_MS; }
async function secResting(env) { const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'sec-rest'").first(); return !!(r && r.v === '1'); }
async function secAlive(env, now) { return now - (await secLastHb(env)) < SEC_ON_MS; }
/* 지금 답할 창이 있나: 비서실장 창 또는 말 받기를 아는 팀 창 */
async function secOnline(env, now) {
  const r = await env.DB.prepare("SELECT MAX(ts) ts FROM agent_tasks WHERE k LIKE 'sechb-%' OR k LIKE 'tak-%'").first();
  return now - ((r && r.ts) || 0) < SEC_ON_MS;
}
async function askStep(env, team, pc, now, ask) {
  const out = {};
  await hbPut(env, 'tak-' + team, pc, now);
  if (!(await secEnsure(env))) return out;
  /* 창이 새로 켜졌으면(ask 2), 앞 창이 가져가고 답 못 한 말(10분 안)을 다시 내놓는다 */
  if (Number(ask) === 2) await env.DB.prepare("UPDATE agent_sec SET status = 'sent', team = NULL, apc = NULL WHERE status = 'taken' AND team = ?1 AND apc = ?2 AND ts > ?3").bind(team, pc, now - ASK_AGE_MS).run();
  if (await secAlive(env, now)) return out;
  try { await secResultsTell(env, now); } catch (e) {}
  try { const rv = await healDead(env, pc, now); if (rv.length) out.revive = rv; } catch (e) {}
  /* 비서실장 창이 가져간 채 꺼진 말(앱에서 한 말은 앱에 답이 보이므로 빼고)도 팀이 이어 받는다 */
  await env.DB.prepare("UPDATE agent_sec SET status = 'sent' WHERE status = 'taken' AND team IS NULL AND src != 'app' AND ts > ?1 AND taken_ts < ?2").bind(now - ASK_AGE_MS, now - SEC_ON_MS).run();
  const w = await env.DB.prepare("SELECT id, ts FROM agent_sec WHERE status = 'sent' AND ts > ?1 ORDER BY id LIMIT 1").bind(now - ASK_AGE_MS).first();
  if (!w || (now - w.ts < ASK_WAIT_MS && !(await askTurn(env, team, now)))) return out;
  const rs = await env.DB.prepare("UPDATE agent_sec SET status = 'taken', taken_ts = ?1, team = ?2, apc = ?3 WHERE id IN (SELECT id FROM agent_sec WHERE status = 'sent' AND ts > ?4 ORDER BY id LIMIT 3) AND status = 'sent' RETURNING id, ts, src, text, test").bind(now, team, pc, now - ASK_AGE_MS).all();
  const rows = [];
  for (const x of ((rs && rs.results) || []).sort(function (a, c) { return a.id - c.id; })) {
    /* 창이 바뀌는 30초 사이에 온 "본부1팀 멈춰"·"281 A안으로"도 팀에 넘기지 않고 서버가 바로 처리(3분 안의 말만) */
    let d = null;
    if ((x.src === 'web' || x.src === 'tg') && now - x.ts < ASK_DIR_MS && askCmd(x.text)) { try { d = await askDirect(env, x.id, x.text, now); } catch (e) { d = ASK_ERR; } }
    if (d) await askPut(env, x, d, now, '나의 회사'); else rows.push(x);
  }
  if (rows.length) {
    out.asks = rows;
    /* 팀마다 대화를 따로 기억하므로, 바로 앞 대화(하루 안, 5개까지)를 짧게 함께 준다("그거 해 줘"를 알아듣게) */
    try {
      const hs = await env.DB.prepare("SELECT id, text, answer, team, fb FROM agent_sec WHERE id < ?1 AND ts > ?2 AND COALESCE(test, 0) = 0 ORDER BY id DESC LIMIT 5").bind(rows[0].id, now - 86400000).all();
      out.ask_hist = ((hs && hs.results) || []).reverse().map(function (x) { return { q: cut(first(x.text), 160), a: cut(String(x.answer || '').replace(/\s*\n\s*/g, ' / '), 300), by: x.fb ? '' : x.team && TEAMS[x.team] ? teamLabel(x.team) : '비서실장' }; });
    } catch (e) {}
  }
  return out;
}
/* 지금 답하기 좋은 팀인가: 켜져 있고 일시정지가 아닌 팀 가운데 맡은 일(지시 + 답하는 중인 말)이 가장 적은 팀. 같으면 본부3팀 → 본부1팀 → 본부2팀 */
async function askTurn(env, team, now) {
  const order = ['bonbu3', 'bonbu1', 'bonbu2'];
  let best = null, bn = 0;
  for (const t of order) {
    const h = await env.DB.prepare('SELECT ts FROM agent_tasks WHERE k = ?1').bind('tak-' + t).first();
    if (!h || now - (num(h.ts) || 0) > SEC_ON_MS || (await ctlGet(env, t)).paused) continue;
    const q = await env.DB.prepare("SELECT COUNT(*) n FROM agent_sec WHERE status = 'taken' AND team = ?1 AND taken_ts > ?2").bind(t, now - SEC_LATE_MS).first();
    const n = (await progCount(env, t)) * 10 + ((q && q.n) || 0);
    if (best == null || n < bn) { best = t; bn = n; }
  }
  return best == null || best === team;
}
/* 답 적기(화면 대화칸) + 텔레그램에서 온 말이면 텔레그램으로도. 기본 답이 먼저 나갔으면 바꾸고, 이미 답했으면 이어 붙인다 */
async function askPut(env, x, text, now, who, interim) {
  const cur = await env.DB.prepare('SELECT id, src, status, answer, fb FROM agent_sec WHERE id = ?1').bind(x.id).first();
  if (!cur) return { ok: false, error: '그 말을 찾지 못했습니다' };
  if (interim && cur.status === 'done') return { ok: true, skip: 1 };
  const ans = cur.answer && !cur.fb ? (cur.answer + '\n\n' + text).slice(0, SEC_ANS_MAX) : text;
  await env.DB.prepare("UPDATE agent_sec SET status = CASE WHEN ?4 = 1 THEN status ELSE 'done' END, answer = ?1, aj = NULL, fb = 0, answer_ts = ?2 WHERE id = ?3").bind(ans, now, cur.id, interim ? 1 : 0).run();
  if (cur.src === 'tg') await tgText(env, who + ': ' + text);
  return { ok: true };
}
/* 이 팀이 맡은 말인지. 바꾸는 일은 화면·텔레그램 말(대표님이 로그인·대화방으로 하신 말)이고 1시간 안일 때만 */
async function askRow(env, secId, team, now, write) {
  if (!(await secEnsure(env))) return null;
  const x = await env.DB.prepare('SELECT id, ts, src, text, test, team FROM agent_sec WHERE id = ?1').bind(num(secId) || 0).first();
  if (!x || x.team !== team) return null;
  if (write && ((x.src !== 'web' && x.src !== 'tg') || now - x.ts > SEC_AUTH_MS)) return null;
  return x;
}
/* 대신 넣는 글이 허락·결정 단추 글을 흉내 내는지. 보통 괄호("(올페이스토어) 사진 바꾸기")는 괜찮다 */
function askFake(text) {
  const t = String(text).normalize('NFKC').replace(/[\p{Cf}\p{Cc}]/gu, function (c) { return c === '\n' ? c : ''; });
  return /^\s*[[【〔「『〖〘〚]/m.test(t)
    || /[[【〔「『〖〘〚<〈《]\s*(?:대표님|결정|작업\s*목록|다시\s*시작|살펴보기)/.test(t)
    || /\(\s*(?:대표님\s*(?:네|답|했어요|안\s*할래요|되돌리기)|결정\s*답)/.test(t);
}
async function askDo(env, b, team, now) {
  const ko = teamLabel(team);
  if (b.ev === 'ask-reply') {
    const x = await askRow(env, b.id, team, now, false), text = cleanLines(b.text, SEC_ANS_MAX);
    if (!x) return { ok: false, error: '이 팀이 맡은 말이 아닙니다' };
    if (!text) return { ok: false, error: '답이 비어 있습니다' };
    return await askPut(env, x, text, now, ko, b.interim ? 1 : 0);
  }
  const x = await askRow(env, b.sec_id, team, now, true);
  if (!x) return { ok: false, error: '대표님이 화면·텔레그램에서 하신 말(1시간 안) 가운데 이 팀이 맡은 것에만 할 수 있습니다' };
  if (b.ev === 'ask-add') {
    const text = String(b.text == null ? '' : b.text).trim();
    /* 단추 글("[작업목록] …", "[결정] …", "[대표님 네] …")을 흉내 내 결정·허락을 대신 적지 못하게 */
    if (askFake(text)) return { ok: false, error: '대신 넣는 지시는 대괄호로 시작할 수 없습니다. 결정 답과 [네]는 대표님이 화면 단추로 누르셔야 합니다' };
    if (!text) return { ok: false, error: '지시가 비어 있습니다' };
    /* 받는 팀이 대표님이 직접 적으신 글과 구분하도록 끝줄에 표시를 붙인다(허락으로 읽지 않게) */
    const said = '(' + ko + '이 대신 넣음. 대표님 말씀: ' + cut(first(x.text).replace(/\s+/g, ' '), 100) + ')';
    const dup = await env.DB.prepare("SELECT id FROM agent_inbox WHERE (text = ?1 OR substr(text, 1, ?3) = ?4) AND ts > ?2 AND status != 'cancel' ORDER BY id DESC LIMIT 1").bind(text, now - 600000, text.length + 2, text + '\n(').first();
    if (dup) return { ok: true, id: dup.id, dup: 1 };
    const r = await inboxInsert(env, text.slice(0, INBOX_MAX_TEXT - said.length - 1) + '\n' + said, x.test);
    if (!r.ok) return r;
    await chatAdd(env, 'me', r.id, text + '\n(' + ko + '이 대신 넣음. 하신 말씀: ' + cut(x.text, 120) + ')', '', x.test);
    try { await secWatchAdd(env, r.id, x.id, now); } catch (e) {}
    return { ok: true, id: r.id };
  }
  if (b.ev === 'ask-item') {
    const act = String(b.act || '');
    if (['now', 'later', 'note', 'pconly', 'up', 'down', 'top', 'pos', 'date'].indexOf(act) < 0) return { ok: false, error: '팀이 대신 누를 수 없는 단추입니다. 대표님께 화면 단추를 안내해 주세요' };
    return await itemAct(env, { id: b.id, act: act, note: b.note, pc: b.pc, pos: b.pos, day: b.day, time: b.time, _sec: 1, _by: ko });
  }
  if (b.ev === 'ask-ceo') {
    const act = String(b.act || '');
    if (act === 'yes' || act === 'answer') return { ok: false, error: '[네, 해 주세요]와 답 단추는 대표님이 나의 회사 화면에서 직접 누르셔야 합니다 — 눌러 달라고 안내하세요' };
    if (['done', 'later', 'skip', 'undo'].indexOf(act) < 0) return { ok: false, error: '누를 수 있는 단추가 아닙니다(done·later·skip·undo)' };
    return await ceoPress(env, b.id, act);
  }
  return { ok: false, error: '없는 동작입니다' };
}
/* 대표님 글자가 통째로 정해진 말일 때만(앞뒤에 다른 말이 섞이면 null → 팀이 읽고 단추를 안내).
   "본부1팀 멈춰" "전부 멈춰" "2팀 일시정지" "본부3팀 다시 시작" "1팀 창 다시 켜 줘" "281 A안으로 해 줘" "281 추천대로" "281 보류" "281 빼 줘" */
const ASK_STOP = '(?:즉시\\s*멈춤|멈춰|멈춤|멈추|정지|중지|스톱|스탑)', ASK_TAIL = '\\s*(?:해|시켜|하게)?\\s*(?:줘|주세요|줄래|주십시오|라|요|하세요)?\\s*요?';
const ASK_TEAM = '(?:본부\\s*)?([123])\\s*팀(?:을|를|은|는|만|도)?', ASK_ALL = '(?:전부|모두|전체|다|세\\s*팀(?:\\s*(?:다|모두|전부))?|(?:모든|전체)\\s*팀(?:을|를)?|팀\\s*(?:다|전부|모두))';
const ASK_ADV = '(?:\\s*(?:지금|당장|바로|즉시|빨리|좀|일단))*\\s*';
const ASK_RE = {
  stop: new RegExp('^(?:' + ASK_TEAM + '|' + ASK_ALL + ')' + ASK_ADV + ASK_STOP + ASK_TAIL + '$'),
  lone: new RegExp('^' + ASK_ADV + ASK_STOP + ASK_TAIL + '$'),
  pause: new RegExp('^(?:' + ASK_TEAM + '|' + ASK_ALL + ')' + ASK_ADV + '일시\\s*정지' + ASK_TAIL + '$'),
  resume: new RegExp('^(?:' + ASK_TEAM + '|' + ASK_ALL + ')' + ASK_ADV + '(?:다시\\s*시작|재개|일시\\s*정지\\s*(?:를\\s*)?(?:풀어|해제))' + ASK_TAIL + '$'),
  window: new RegExp('^' + ASK_TEAM + '(?:\\s*창(?:을|도)?)?' + ASK_ADV + '(?:다시\\s*켜|새로\\s*켜|껐다\\s*켜|재시작)' + ASK_TAIL + '$'),
  out: /^\[?\s*(\d{3,4})\s*\]?\s*번?(?:은|는|을|를)?\s*(?:목록에서\s*)?(?:빼|취소\s*해)\s*(?:줘|주세요)\s*요?$/,
  decide: /^(?:결정\s*)?[#\[]?\s*(\d{1,4}(?:-[A-Za-z]?\d{1,3})?)\s*\]?\s*번?(?:은|는)?\s*[,:]?\s*(?:(?:([A-Ea-e])|(추천))\s*안(?:으로)(?:\s*(?:진행|결정|선택))?(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?|([A-Ea-e])안(?:\s*(?:진행|결정|선택)(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?)?|([A-Ea-e])(?:로)?(?:\s*(?:진행|결정|선택))?(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?|(추천)\s*대로(?:\s*(?:진행|결정|선택))?(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?|(추천)안(?:\s*(?:진행|결정|선택)(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?)?|(보류)(?:로)?(?:\s*(?:할게|갈게|가자|하자|해|하세요))?(?:\s*(?:줘|주세요))?\s*요?)$/
};
function askNormTxt(t) { return String(t == null ? '' : t).replace(/^\s*비서실장(?:님)?\s*[,.:：!]?\s*/, '').replace(/[.!~?…\s]+$/g, '').replace(/\s+/g, ' ').trim(); }
function askCmd(text) {
  const t = askNormTxt(text);
  if (!t || t.length > 40 || /[?？]/.test(String(text))) return null; /* 물음표가 하나라도 있으면 여쭤보시는 말일 수 있어 팀이 읽는다 */
  let m;
  if (ASK_RE.lone.test(t)) return { act: 'which' };
  /* 알려 주시는 말일 수 있으면 팀이 읽는다: "자꾸 멈춰요", "2팀 정지해요", "1팀 다시 켜요", "1팀은 지금 멈춤", "전부 정지" */
  if (/팀|^(?:전부|모두|전체|다)\s/.test(t) && (/(?:멈춰|멈춰\s*라|해|켜|시켜)\s*요$/.test(t) || (/(?:멈춤|정지|중지|스톱|스탑|재개|시작)$/.test(t) && !/즉시\s*멈춤$/.test(t) && (/팀\s*(?:은|는|도|만)|지금/.test(t) || !/[123]\s*팀/.test(t))))) return null;
  const tm = function (n) { return n ? ['bonbu' + n] : Object.keys(TEAMS); };
  if ((m = t.match(ASK_RE.stop))) return { act: 'stop', teams: tm(m[1]) };
  if ((m = t.match(ASK_RE.pause))) return { act: 'pause', teams: tm(m[1]) };
  if ((m = t.match(ASK_RE.resume))) return { act: 'restart', teams: tm(m[1]) };
  if ((m = t.match(ASK_RE.window))) return { act: 'window', teams: tm(m[1]) };
  if ((m = t.match(ASK_RE.out)) && num(m[1]) >= 134 && num(m[1]) !== 365) return { act: 'out', id: num(m[1]) }; /* 134 보다 작은 번호는 옛 번호, 365 는 사이트 이름일 수 있어 팀이 읽는다 */
  if ((m = t.match(ASK_RE.decide))) return { act: 'decide', target: m[1], choice: m[8] ? '보류' : m[3] || m[6] || m[7] ? '추천' : (m[2] || m[4] || m[5]).toUpperCase() };
  return null;
}
async function askDirect(env, secId, text, now) {
  const c = askCmd(text);
  if (!c) return null;
  if (c.act === 'which') return '어느 팀을 멈출까요?\n- “본부1팀 멈춰”처럼 팀 이름을 같이 적어 주세요.\n- 세 팀 모두면 “전부 멈춰”라고 적어 주세요.\n- 팀 카드의 [즉시 멈춤]을 누르셔도 돼요.';
  if (c.act === 'decide') {
    const r = await secDecide(env, { sec_id: secId, target: c.target, choice: c.choice, _srv: 1 }, now);
    if (r.ok) return '됐어요. ' + r.target + ' 결정을 ‘' + (r.choice === '보류' ? '보류' : r.choice + '안') + '’으로 적었어요. 맡은 팀이 이어서 할게요.';
    if (/^그런 결정이 없습니다/.test(String(r.error))) return null; /* 결정 번호가 아니면(할 일 번호 등) 팀이 읽고 답한다 */
    return '안 됐어요. ' + r.error + '.\n나의 회사의 [결정 필요] 카드에서 단추를 눌러 주셔도 돼요.';
  }
  if (c.act === 'out') {
    const x = await env.DB.prepare('SELECT title, text, status, team FROM agent_inbox WHERE id = ?1').bind(c.id).first();
    if (!x) return null;
    if (x.status === 'doing' || x.status === 'taken') return '안 됐어요. ' + refNo(c.id) + '은 지금 하고 있는 일이에요.\n먼저 “' + teamLabel(rowTeam(x)) + ' 멈춰”라고 적으신 뒤 다시 “' + c.id + ' 빼 줘”라고 해 주세요.\n멈추면 그 팀이 하던 다른 일도 함께 멈춰요.';
    const r = await itemAct(env, { id: c.id, act: 'out', _sec: 1, _by: '대화' });
    return r.ok ? '됐어요. ' + refNo(c.id) + ' ‘' + cut(x.title || first(x.text), 60) + '’을(를) 목록에서 뺐어요.' : '안 됐어요. ' + r.error + '.';
  }
  const ok = [], bad = [];
  for (const t of c.teams) {
    /* 한 번도 켜진 적 없는 팀은 건너뛴다 */
    if (!(await env.DB.prepare('SELECT 1 x FROM agent_tasks WHERE k = ?1').bind('thb-' + t).first())) { if (c.teams.length === 1) bad.push(teamLabel(t) + '은 아직 켜진 적이 없어요'); continue; }
    const r = c.act === 'window' ? await respawnSet(env, t, now) : await ctlSet(env, t, c.act, 'me');
    if (r.ok) { ok.push(teamLabel(t)); if (c.act !== 'window') await chatAdd(env, 'me', null, teamLabel(t) + ({ stop: ' 즉시 멈춤', pause: ' 일시정지', restart: ' 다시 시작' })[c.act] + ' (대화로 말씀하심)', '', 0); }
    else bad.push(teamLabel(t) + ': ' + r.error);
  }
  const KO = { stop: '을 멈추고 있어요. 다시 하려면 “본부1팀 다시 시작”처럼 적어 주세요.', pause: '을 일시정지했어요. 하던 일은 마저 하고 새 일은 받지 않아요.', restart: '이 다시 시작했어요.', window: ' 창을 다시 켜고 있어요. 하던 일은 저절로 이어서 할게요.' };
  return (ok.length ? '됐어요. ' + ok.join('·') + KO[c.act] : '안 됐어요.') + (bad.length ? '\n' + bad.join('\n') : '');
}
/* 대신 넣은 지시가 끝나면 서버가 바로 그 대화 줄(과 텔레그램)에 결과를 붙인다(전에는 비서실장이 알려 드림) */
async function secResultsTell(env, now) {
  for (const o of await secResults(env, now)) await askPut(env, { id: o.id }, o.say, now, '나의 회사');
}
/* 팀 제어 상태 */
async function ctlRaw(env, team) {
  const r = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind('ctl-' + team).first();
  let v = {}; if (r && r.v) { try { v = JSON.parse(r.v) || {}; } catch (e) {} }
  return v;
}
function ctlView(v) {
  return { seq: num(v.seq) || 0, ack: num(v.ack) || 0, ack_ts: num(v.ack_ts), ack_pc: v.ack_pc ? (PC_LABEL[v.ack_pc] || v.ack_pc) : '', stop_ts: num(v.stop_ts), stop_by: v.stop_by === 'secretary' ? 'secretary' : 'me', paused: v.paused ? 1 : 0, paused_ts: num(v.paused_ts),
    rseq: num(v.rseq) || 0, rack: num(v.rack) || 0, rseq_ts: num(v.rseq_ts), rack_ts: num(v.rack_ts), rseq_pc: v.rseq_pc || '', rack_err: v.rack_err || '' };
}
async function ctlGet(env, team) { return ctlView(await ctlRaw(env, team)); }
async function ctlPut(env, team, v) {
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind('ctl-' + team, JSON.stringify(v), Date.now()).run();
}
/* stop: 즉시 멈춤(번호 +1) / pause: 일시정지 / resume: 다시 시작. by = 'me'(화면) | 'secretary' */
export async function ctlSet(env, team, action, by) {
  if (!TEAMS[team]) return { ok: false, error: '팀 이름이 맞지 않습니다' };
  if (['stop', 'pause', 'resume', 'restart'].indexOf(action) < 0) return { ok: false, error: '할 일은 stop·pause·resume·restart 중 하나입니다' };
  const v = await ctlRaw(env, team), now = Date.now();
  if (action === 'stop') { v.seq = (num(v.seq) || 0) + 1; v.stop_ts = now; v.stop_by = by; }
  else {
    /* [281] 목록 스위치 도구(by 'switch')는 자기가 건 일시정지만 푼다 — 대표님이 거신 것은 그대로 둔다 */
    if (by === 'switch') {
      if (v.paused && v.paused_by !== 'switch') return action === 'pause' ? { ok: true, team: team, ctl: ctlView(v), restarted: 0, kept: 1 } : { ok: false, error: '이 도구가 건 일시정지가 아니라 풀 수 없습니다. 나의 회사 화면 팀 카드에서 눌러 주세요' };
    }
    v.paused = action === 'pause' ? 1 : 0; v.paused_ts = now; v.paused_by = action === 'pause' ? by : '';
  }
  await ctlPut(env, team, v);
  /* [132] 스위치가 켜져 있으면 즉시 멈춤 때 그 팀 진행 중 일을 상태 stop 으로 바꾼다(꺼져 있으면 예전처럼 멈춤 시각으로만 판단) */
  let stopped = null;
  if (action === 'stop' && (await itemsOn(env))) stopped = await stopRows(env, team, null, '멈춤: 즉시 멈춤', by === 'secretary' ? 'sec' : 'web');
  /* 다시 시작: 일시정지를 풀고, 멈춘 지시가 있으면 대기 줄 맨 앞으로 되돌린다 */
  let restarted = 0;
  if (action === 'restart') restarted = await restartIds(env, (await stoppedRows(env, ctlView(v), team)).map(function (x) { return x.id; }), by);
  const out = { ok: true, team: team, ctl: ctlView(v), restarted: restarted };
  if (stopped != null) out.stopped = stopped;
  return out;
}
/* 채널이 멈춤을 끝냈다고 알림 */
async function ctlAck(env, team, seq, pc) {
  const v = await ctlRaw(env, team), s = num(seq);
  if (!s || s > (num(v.seq) || 0) || s <= (num(v.ack) || 0)) return ctlView(v);
  v.ack = s; v.ack_ts = Date.now(); v.ack_pc = pc;
  await ctlPut(env, team, v);
  return ctlView(v);
}
/* 마지막 활동(바쁨 신호·담당 기록·보고 중 가장 최근)과 진행 중 지시 수 — [128] 팀마다.
   바쁨 키: 본부1팀 'busy-<pc>'(옛 그대로), 다른 팀 'busy-<pc>-<팀>'. 팀 이름은 TEAMS 키만 들어오므로 글자로 붙여도 안전 */
async function teamAct(env, team) {
  team = TEAMS[team] ? team : 'bonbu1';
  await ordEnsure(env);
  const bk = team === 'bonbu1' ? "k LIKE 'busy-%' AND k NOT LIKE 'busy-%-%'" : "k LIKE 'busy-%-" + team + "'";
  const r = await env.DB.prepare("SELECT (SELECT MAX(ts) FROM agent_tasks WHERE " + bk + ") b, (SELECT MAX(ts) FROM agent_log WHERE (agent != 'secretary' OR team = 'bonbu3') AND test = 0 AND COALESCE(team, 'bonbu1') = ?1) l, (SELECT MAX(ts) FROM agent_chat WHERE who = ?2 AND test = 0) c, (SELECT COUNT(*) FROM agent_inbox WHERE status IN ('doing', 'taken') AND test = 0 AND COALESCE(team, 'bonbu1') = ?1) n").bind(team, cardOf(team)).first();
  const last = Math.max((r && r.b) || 0, (r && r.l) || 0, (r && r.c) || 0);
  return { last: last || null, open: (r && r.n) || 0 };
}
/* 1분에 한 번 하는 정리(답 없는 비서실장 말). 멈춤은 [252] healStep 이 본다 */
async function stallCheck(env, now) {
  if (now - LAST_CHECK < healT(env, CHECK_EVERY_MS)) return;
  LAST_CHECK = now;
  try { await secSweep(env, now); } catch (e) {}
  try { await healWatch(env, now); } catch (e) {}
}
/* ===================== [252] 멈춤은 대표님께 묻기 전에 스스로 (2026-12-27) =====================
   agent_tasks 'heal-<팀>-<컴퓨터>' = { phase:''|'nudge'|'respawn'|'fail', n, ts, ids, rs:{지시번호:[다시 시작한 시각…]}, d0, d1 }
   ① 진행 중 일이 있는데 10분(올린 남은 시간 안이면 30분) 넘게 움직임이 없음 → 그 세션에 살펴보기 글 1번째(nudge)
   ② 5분 더 아무 반응이 없음 → 하던 것을 끊고(Esc) 2번째  ③ 5분 더 반응 없음 → 창을 저절로 다시 켬 → 새 세션이 저절로 이어서(bootCheck → autoRestart)
   ④ 켜기에 실패하거나 10분이 지나도 그대로면, 또는 같은 일이 2시간에 3번 되풀이해 끊기면 → 대표님께 한 번만 알림(빨간 표시)
   창이 통째로 꺼졌으면(채널 신호 없음 3분) 살펴보기 없이 비서실장 채널(sec-claim) 또는 [281] 켜져 있는 옆 팀 채널(ctl ask)이 다시 켠다(응답 revive).
   일시정지·즉시 멈춤 뒤에는 아무것도 하지 않는다. 대표님을 기다리는 일(wait_on.ceo)은 진행 중이 아니라서 세지 않는다.
   시험: 환경값 HEAL_SCALE(0~1)로 기다리는 시간을 줄인다. */
const HEAL_IDLE_MS = 10 * 60000, HEAL_LONG_MS = 30 * 60000, HEAL_GAP_MS = 5 * 60000, HEAL_BOOT_MS = 10 * 60000, HEAL_DEAD_MS = 3 * 60000, HEAL_REAL_MS = 60000, HEAL_RS_MS = 2 * 3600000, HEAL_RS_MAX = 3;
const HEAL_LAST = {};
function healT(env, ms) { const n = Number(env.HEAL_SCALE); return n > 0 && n < 1 ? ms * n : ms; }
async function beatPut(env, k, pc, now) {
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc WHERE excluded.ts - agent_tasks.ts >= ?4").bind(k, now, pc, healT(env, 30000)).run();
}
async function healGet(env, team, pc) {
  const r = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind('heal-' + team + '-' + pc).first();
  let o = {}; try { o = JSON.parse((r && r.v) || '{}') || {}; } catch (e) {}
  return { raw: r ? r.v : null, o: o };
}
/* 읽은 뒤 다른 요청이 바꿨으면 저장하지 않는다(같은 살펴보기·알림을 두 번 하지 않게) */
async function healPut(env, team, pc, S, now) {
  const k = 'heal-' + team + '-' + pc, v = JSON.stringify(S.o);
  if (v === S.raw) return true;
  const r = S.raw == null
    ? await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, ?4, 0) ON CONFLICT(k) DO NOTHING RETURNING k").bind(k, v, now, pc).first()
    : await env.DB.prepare('UPDATE agent_tasks SET v = ?1, ts = ?2 WHERE k = ?3 AND v = ?4 RETURNING k').bind(v, now, k, S.raw).first();
  if (r) S.raw = v;
  return !!r;
}
/* 그 팀·컴퓨터가 하던 일과 움직임. last = 무엇이든 마지막 움직임, real = 보고·단계·상태 바꿈, react = real 또는 도구를 실제로 쓴 때(글을 받기만 한 것은 빼고) */
async function healAct(env, team, pc, now) {
  await ordEnsure(env);
  const rs = ((await env.DB.prepare("SELECT id, text, title, taken_ts, touch_ts, answer_ts, status, steps FROM agent_inbox WHERE (status IN ('doing', 'taken') OR (status = 'answered' AND answer_sent = 1)) AND test = 0 AND pc = ?1 AND COALESCE(team, 'bonbu1') = ?2 ORDER BY id").bind(pc, team).all()).results) || [];
  if (!rs.length) return { rows: [], ids: [] };
  const a = await env.DB.prepare("SELECT (SELECT ts FROM agent_tasks WHERE k = ?1) b, (SELECT MAX(ts) FROM agent_log WHERE (agent != 'secretary' OR team = 'bonbu3') AND test = 0 AND pc = ?2 AND COALESCE(team, 'bonbu1') = ?3) l, (SELECT MAX(ts) FROM agent_chat WHERE who = ?4 AND pc = ?2 AND test = 0) c, (SELECT ts FROM agent_tasks WHERE k = ?5) t, (SELECT MAX(ts) FROM agent_log WHERE agent NOT IN ('secretary', 'main', 'bonbu2') AND test = 0 AND pc = ?2 AND COALESCE(team, 'bonbu1') = ?3) g").bind(busyKey(pc, team), pc, team, cardOf(team), 'act-' + team + '-' + pc).first() || {};
  let real = num(a.c) || 0, eta = 0;
  rs.forEach(function (x) {
    const st = stepsOf(x.steps);
    real = Math.max(real, num(x.taken_ts) || 0, num(x.touch_ts) || 0, x.status === 'answered' ? num(x.answer_ts) || 0 : 0, st ? num(st.ts) || 0 : 0);
    if (st && st.eta_min != null) eta = Math.max(eta, (num(st.ts) || 0) + Number(st.eta_min) * 60000);
  });
  return { rows: rs, ids: rs.map(function (x) { return x.id; }), real: real, react: Math.max(real, num(a.t) || 0, num(a.g) || 0), last: Math.max(real, num(a.b) || 0, num(a.l) || 0), eta: eta };
}
async function healStep(env, team, pc, now, o) {
  const lk = team + '-' + pc;
  if (o.alive && now - (HEAL_LAST[lk] || 0) < healT(env, 20000)) return null;
  HEAL_LAST[lk] = now;
  if (!(await itemsOn(env))) return null;
  const A = await healAct(env, team, pc, now), S = await healGet(env, team, pc), h = S.o;
  const reset = function () { delete h.phase; delete h.n; delete h.ts; delete h.ids; };
  if (!A.ids.length) { if (h.phase) { reset(); await healPut(env, team, pc, S, now); } return null; }
  const ctl = await ctlRaw(env, team);
  if (ctl.paused) return null;
  /* 살펴본 뒤 움직였으면 처음으로. 살펴보기 글에 무엇이든 반응했으면 살아 있는 창이다 — 끄지 않는다.
     반응은 했는데 보고·단계가 그대로면(뒤에서 도는 작업을 기다리는 중 등) 다음부터는 30분마다만 살펴본다(h.w) */
  if (h.w && A.real > h.w) { delete h.w; delete h.wn; }
  if (h.phase && (A.real > h.ts || (h.phase === 'nudge' ? A.react > h.ts : A.last > h.ts + healT(env, HEAL_REAL_MS)))) {
    if (A.real <= h.ts) { h.w = Math.max(A.real, 1); h.wn = (num(h.wn) || 0) + 1; }
    reset(); if (!(await healPut(env, team, pc, S, now))) return null; }
  const idle = now - A.last, since = now - (num(h.ts) || 0);
  const go = async function (phase, n) { h.phase = phase; h.n = n; h.ts = now; h.ids = A.ids; return await healPut(env, team, pc, S, now); };
  /* 대표님 알림은 한 번: 진짜 보고가 있거나 창이 새로 켜지기 전까지 다시 보내지 않는다(h.told) */
  if (h.told && A.real > h.told) delete h.told;
  const fail = async function (why) { const first = !h.told; if (first) h.told = now; if (await go('fail', 0) && first) await healTell(env, team, pc, A.rows, why); return null; };
  if (h.phase === 'fail') return null;
  if (h.phase === 'respawn') {
    if (num(ctl.rseq) && ctl.rack_err && num(ctl.rack_ts) >= h.ts) return await fail('창을 다시 켜지 못했어요');
    return since > healT(env, HEAL_BOOT_MS) ? await fail('두 번 살펴보고 다시 켜 봐도 이어지지 않아요') : null;
  }
  /* 살펴보기마다 움직이기는 하는데 네 번(약 두 시간) 이어서 보고가 없으면 일이 안 되고 있는 것 */
  if (h.wn >= 4 && !h.told && A.eta <= now && idle > healT(env, HEAL_IDLE_MS)) return await fail('여러 번 살펴봤는데 일이 나아가지 않아요');
  if (idle <= healT(env, A.eta > now || h.w ? HEAL_LONG_MS : HEAL_IDLE_MS)) return null;
  /* 창이 꺼져 있음: 비서실장 채널이 다시 켠다 */
  if (!o.alive) return (await go('respawn', 2)) ? { revive: team } : null;
  /* 옛 판 채널(살펴보기 글을 모름)은 30분 뒤 알림만 */
  if (!o.cap) return idle > healT(env, HEAL_LONG_MS) ? await fail('30분 넘게 움직임이 없어요') : null;
  if (!h.phase) return (await go('nudge', 1)) ? { nudge: { n: 1, esc: 0, ids: A.ids, text: healNote(1, A, idle) } } : null;
  if (since <= healT(env, HEAL_GAP_MS)) return null;
  if (h.n < 2) return (await go('nudge', 2)) ? { nudge: { n: 2, esc: 1, ids: A.ids, text: healNote(2, A, idle) } } : null;
  if (!(await go('respawn', 2))) return null;
  const r = await respawnSet(env, team, now, 1, pc);
  return r.ok ? null : await fail('창을 다시 켜지 못했어요');
}
function healNote(n, A, idle) {
  return '[살펴보기 ' + n + '/2] 진행 중인 ' + A.ids.map(refNo).join('·') + ' 이(가) ' + Math.max(1, Math.round(idle / 60000)) + '분째 움직임이 없습니다. 대표님께 묻지 말고 스스로 살펴보세요. '
    + '① 하던 일이면 어디까지 됐는지 확인하고 바로 이어서 하세요. ' + ONCE_NOTE + ' '
    + '② 대표님의 로그인·답·단추를 기다리는 일이면 inbox_wait_ceo(번호, 무엇을 기다리는지)로 바꾸고 다음 일을 하세요. '
    + '③ 뒤에서 오래 도는 작업(렌더 등)을 기다리는 중이면 정말 진행되는지 보고 work_progress 로 남은 시간을 올리세요. '
    + '④ 이미 끝났으면 검수를 확인하고 상태를 완료로 바꾸세요. 살펴봤으면 inbox_say 나 work_progress 를 꼭 한 번 부르세요(살아 있다는 표시).' + (n > 1 ? ' 이번에도 움직임이 없으면 이 창은 저절로 다시 켜집니다.' : '');
}
/* 이 컴퓨터의 본부팀 창이 꺼졌는데(채널 신호 없음) 하던 일이 남은 팀 → 다시 켤 팀 목록.
   꺼진 것을 3분 넘게 이어서 봤을 때만(컴퓨터를 막 켜서 창이 뜨는 중에 건드리지 않게) */
async function healDead(env, pc, now) {
  if (now - (HEAL_LAST['dead-' + pc] || 0) < healT(env, 30000)) return [];
  HEAL_LAST['dead-' + pc] = now;
  const out = [];
  for (const team of Object.keys(TEAMS)) {
    const b = await env.DB.prepare('SELECT ts FROM agent_tasks WHERE k = ?1').bind('chb-' + team + '-' + pc).first();
    if (!b || now - (num(b.ts) || 0) <= healT(env, 90000)) continue;
    if (!(await healAct(env, team, pc, now)).ids.length) continue;
    const S = await healGet(env, team, pc), h = S.o;
    if (!h.d1 || now - h.d1 > healT(env, 150000)) h.d0 = now;
    h.d1 = now;
    if (!(await healPut(env, team, pc, S, now)) || now - h.d0 < healT(env, HEAL_DEAD_MS)) continue;
    const r = await healStep(env, team, pc, now, { alive: 0 });
    if (r && r.revive) { out.push(team); await chatAdd(env, cardOf(team), null, teamLabel(team) + ' 창이 꺼져 있어 다시 켜고 있어요. 하던 일은 저절로 이어서 할게요.', '', 0); }
  }
  return out;
}
/* 아무도 스스로 못 고치는 경우(컴퓨터가 꺼짐, 팀 창과 비서실장이 함께 꺼짐): 켜져 있는 아무 팀·컴퓨터의 신호에서 1분에 한 번 본다.
   지켜보는 동안 창 신호가 10분 넘게 없고 하던 일이 30분 넘게 그대로면 대표님께 한 번. 창이 켜지면 저절로 이어지고 표시도 사라진다 */
async function healWatch(env, now) {
  if (!(await itemsOn(env))) return;
  const gs = ((await env.DB.prepare("SELECT DISTINCT COALESCE(team, 'bonbu1') team, pc FROM agent_inbox WHERE (status IN ('doing', 'taken') OR (status = 'answered' AND answer_sent = 1)) AND test = 0 AND pc IS NOT NULL AND pc != ''").all()).results) || [];
  for (const g of gs) {
    if (!TEAMS[g.team]) continue;
    const b = await env.DB.prepare('SELECT ts FROM agent_tasks WHERE k = ?1').bind('chb-' + g.team + '-' + g.pc).first();
    if (b && now - (num(b.ts) || 0) < healT(env, 90000)) continue;
    const A = await healAct(env, g.team, g.pc, now);
    if (!A.ids.length || (await ctlRaw(env, g.team)).paused) continue;
    const S = await healGet(env, g.team, g.pc), h = S.o;
    if (h.phase === 'fail') continue;
    /* 지켜보는 동안 10분 넘게 이어서 꺼져 있을 때만(w0 처음 본 때, w1 마지막 본 때). 밤새 다 꺼 두셨다가 막 켠 순간에는 알리지 않는다 */
    if (!h.w1 || now - h.w1 > healT(env, 5 * 60000)) h.w0 = now;
    h.w1 = now;
    if (now - h.w0 < healT(env, HEAL_BOOT_MS) || now - A.last < healT(env, HEAL_LONG_MS) || (h.phase === 'respawn' && now - h.ts < healT(env, HEAL_BOOT_MS))) { await healPut(env, g.team, g.pc, S, now); continue; }
    h.phase = 'fail'; h.n = 0; h.ts = now; h.ids = A.ids;
    if (await healPut(env, g.team, g.pc, S, now)) await healTell(env, g.team, g.pc, A.rows, (PC_LABEL[g.pc] || g.pc) + '이나 팀 창이 꺼져 있어요', 0, 1);
  }
}
/* 스스로 해도 안 될 때만, 한 번: 텔레그램 + 보고 채팅. 쉬운 말로 */
async function healTell(env, team, pc, rows, why, stopped, off) {
  const x = rows[0], pl = PC_LABEL[pc] || pc;
  const t = '대표님이 하실 일 있어요\n' + teamLabel(team) + '이 하던 일이 멈췄어요. ' + why + '.\n- 멈춘 일: ' + refNo(x.id) + ' ' + cut(itemTitle(x), 50) + (rows.length > 1 ? ' 외 ' + (rows.length - 1) + '건' : '')
    + '\n대표님이 하실 일\n1. ' + (stopped ? '나의 회사에서 [다시 시작]을 한 번 눌러 주세요. 급하면 대화칸에 무슨 일인지 물어보셔도 돼요.' : off ? pl + '을 켜고 회사 창(claude)을 켜 주세요. 켜지면 하던 일은 저절로 이어서 할게요.' : pl + '의 회사 창(claude)을 껐다가 다시 켜 주세요. 켜지면 하던 일은 저절로 이어서 할게요.') + '\n급한 일이 아니면 나중에 하셔도 돼요.';
  await chatAdd(env, cardOf(team), x.id, t, '', 0);
  await tgText(env, '나의 회사 알림: ' + t);
}
/* 세션이 새로 켜졌을 때: 하던 일은 대기 맨 앞으로(새 세션이 바로 가져감), 지켜보던 것이 꺼진 '대표님 기다리는 일'은 깨워 다시 지켜보게.
   같은 일이 2시간에 3번 넘게 되풀이하면 멈춤으로 두고 대표님께 한 번 알린다 */
async function autoRestart(env, team, pc, now) {
  const A = await healAct(env, team, pc, now), S = await healGet(env, team, pc), h = S.o, go = [], bad = [];
  const rs = h.rs && typeof h.rs === 'object' ? h.rs : {}, keep = {};
  Object.keys(rs).forEach(function (k) { const v = (Array.isArray(rs[k]) ? rs[k] : []).filter(function (t) { return now - t < HEAL_RS_MS; }); if (v.length) keep[k] = v; });
  /* 앞 다시 시작 뒤 1분 지나서 보고·단계가 있었으면 이어지고 있는 일 — 세지 않는다 */
  const say = {}; ((await env.DB.prepare('SELECT inbox_id id, MAX(ts) t FROM agent_chat WHERE who = ?1 AND pc = ?2 AND inbox_id IS NOT NULL AND ts > ?3 GROUP BY inbox_id').bind(cardOf(team), pc, now - HEAL_RS_MS).all()).results || []).forEach(function (q) { say[q.id] = q.t; });
  A.rows.forEach(function (x) { const st = stepsOf(x.steps), v0 = keep[x.id]; if (v0 && Math.max(num(say[x.id]) || 0, st ? num(st.ts) || 0 : 0) > v0[v0.length - 1] + healT(env, HEAL_REAL_MS)) delete keep[x.id]; });
  A.rows.forEach(function (x) { const v = keep[x.id] || []; if (v.length >= HEAL_RS_MAX) { bad.push(x); delete keep[x.id]; } else { keep[x.id] = v.concat(now); go.push(x.id); } });
  delete h.phase; delete h.n; delete h.ts; delete h.ids; delete h.w; delete h.wn; delete h.told; h.rs = keep;
  if (!(await healPut(env, team, pc, S, now))) { const S2 = await healGet(env, team, pc); S2.o.rs = keep; delete S2.o.phase; await healPut(env, team, pc, S2, now); }
  const n = await restartIds(env, go, 'sys');
  if (n) await chatAdd(env, cardOf(team), n === 1 ? go[0] : null, teamLabel(team) + '이 새로 켜져서 하던 일 ' + n + '건을 ' + ((await ctlRaw(env, team)).paused ? '맨 앞에 뒀어요. 일시정지를 푸시면 이어서 할게요.' : '저절로 이어서 할게요.'), '', 0);
  for (const x of bad) { const u = await itemSet(env, x.id, 'stop', 'sys', { on: true, from: IN_PROG, set: { wait_on: null, result: '멈춤: 여러 번 다시 해도 이어지지 않음' } }); if (u.row) await lockRelease(env, x.id); }
  if (bad.length) await healTell(env, team, pc, bad, '여러 번 다시 해도 이어지지 않아요', 1);
  for (const w of await ceoHolds(env, team)) if (w.pc === pc && !w.todo) await holdWake(env, w.id, 'boot', '', now);
  return n;
}
async function healViews(env) {
  let rs = []; try { rs = ((await env.DB.prepare("SELECT k, v, pc FROM agent_tasks WHERE k LIKE 'heal-%'").all()).results) || []; } catch (e) {}
  return rs.map(function (r) {
    let o = {}; try { o = JSON.parse(r.v) || {}; } catch (e) {}
    if (!o.phase) return null;
    return { team: r.k.slice(5, -(String(r.pc).length + 1)), pc: r.pc, phase: o.phase, n: o.n || 0, ids: Array.isArray(o.ids) ? o.ids : [], ts: o.ts, text: o.phase === 'nudge' ? '스스로 살펴보는 중이에요(' + o.n + '/2)' : o.phase === 'respawn' ? '창을 다시 켜서 이어 가는 중이에요' : '' };
  }).filter(Boolean);
}
/* ----- 대표님 기다리는 중 ----- */
async function ceoHolds(env, team) {
  const rs = ((await env.DB.prepare("SELECT id, pc, status, wait_on FROM agent_inbox WHERE status = 'wait' AND wait_on LIKE '%\"ceo\"%' AND COALESCE(team, 'bonbu1') = ?1 ORDER BY id").bind(team).all()).results) || [];
  return rs.map(function (x) { const c = ceoHold(x); return c ? { id: x.id, pc: x.pc, what: c.what || '', todo: c.todo || 0, ts: c.ts || null } : null; }).filter(Boolean);
}
/* ev 'ceo-hold' {inbox_id, what, todo, check_min} — 진행 중 일을 대표님 기다리는 중으로. 팀은 그 일에서 손을 떼고 다음 일을 받는다(잠금도 풀림) */
async function ceoHoldSet(env, b, pc, now) {
  if (!(await itemsOn(env))) return { ok: false, error: '아직 꺼져 있음' };
  await ordEnsure(env);
  const id = num(b.inbox_id), team = teamOf(b), what = clean(b.what, 60).replace(/^대표님\s*기다리는\s*중\s*[:：]\s*/, ''), todo = num(b.todo) || 0, cm = num(b.check_min) || 0;
  if (!id || !what) return { ok: false, error: '번호와 무엇을 기다리는지(what)가 필요합니다' };
  const cur = await env.DB.prepare('SELECT id, status, pc, team, wait_on, test FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!cur) return { ok: false, error: '그 번호가 없습니다' };
  if (cur.pc !== pc || rowTeam(cur) !== team) return { ok: false, error: '다른 팀·컴퓨터가 맡은 일입니다' };
  if (IN_PROG.concat('wait').indexOf(cur.status) < 0) return { ok: false, error: '진행 중인 일이 아닙니다' };
  if (todo) {
    const o = await ceoGet(env), x = o.err ? null : o.rows.find(function (q) { return q.id === todo; });
    if (o.err) return { ok: false, error: '대표님 할 일 목록을 읽지 못했습니다 — 잠시 뒤 다시' };
    if (!x) return { ok: false, error: '할일' + todo + ' 이 없습니다(list.mjs ceo list 로 번호 확인)' };
    if (x.done_ts || x.skip_ts || x.go_ts) return { ok: false, error: '할일' + todo + ' 은 이미 ' + (x.ans ? '답을 받았습니다(' + x.ans + ')' : x.skip_ts ? '안 하기로 하셨습니다' : x.go_ts ? '[네]를 받았습니다' : '끝났습니다') + ' — 기다리지 말고 이어서 하세요' };
  }
  const wo = { repos: [], needs: [], ceo: { what: what, todo: todo, ts: now } };
  /* 할 일 카드도 다시 볼 시간도 없으면 1시간 뒤 스스로 다시 확인(영영 잠들지 않게) */
  if (cm > 0 || !todo) wo.ceo.at = now + Math.min(Math.max(cm || 60, 5), 1440) * 60000;
  const u = await itemSet(env, id, 'wait', 'pc', { on: true, from: IN_PROG.concat('wait'), set: { wait_on: JSON.stringify(wo), result: clean('대표님 기다리는 중: ' + what, 100) }, now: now });
  if (!u.ok) return u;
  await lockRelease(env, id);
  const say = refNo(id) + ' 대표님을 기다리는 중이에요: ' + what + '. 그동안 다른 일을 할게요.';
  /* 다시 확인하고 그대로 기다릴 때마다 같은 말을 쌓지 않는다(하루 한 번) */
  if (cur.status !== 'wait' && !(await env.DB.prepare('SELECT id FROM agent_chat WHERE inbox_id = ?1 AND ts > ?2 AND text = ?3 LIMIT 1').bind(id, now - 86400000, say).first())) await chatAdd(env, cardOf(team), id, say, pc, cur.test);
  return { ok: true, id: id, what: what };
}
async function holdWake(env, id, woke, note, now, after) {
  const x = await env.DB.prepare('SELECT id, status, wait_on, text, body FROM agent_inbox WHERE id = ?1').bind(id).first();
  if (!ceoHold(x)) return 0;
  const wo = parseWo(x.wait_on); wo.ceo.woke = woke; if (note) wo.ceo.note = note; if (after) wo.needs = [after];
  const r = await env.DB.prepare("UPDATE agent_inbox SET wait_on = ?1, touch_ts = ?2 WHERE id = ?3 AND status = 'wait' AND wait_on = ?4 RETURNING id").bind(JSON.stringify(wo), now, id, x.wait_on).first();
  if (!r) return 0;
  await lvBump(env);
  return id; /* 답 글은 팀이 가져갈 때 본문에 붙인다(claimNext) — 그 전에 되돌리시면 남지 않게 */
}
/* 할 일 단추·답이 오면 그 할 일을 기다리던 지시를 모두 깨운다 → 대기 줄보다 먼저 저절로 이어진다. 돌려줌: 깨운 지시 번호들.
   [네](허락)와 답은 한 일만 받는다(같은 일이 두 번 되지 않게): 관련 번호와 같은 지시, 없으면 첫 지시. 나머지는 그 지시가 끝난 뒤 이어서 */
async function ceoWake(env, x, note, now, one) {
  const rs = (((await env.DB.prepare("SELECT id, status, wait_on FROM agent_inbox WHERE status = 'wait' AND wait_on LIKE '%\"ceo\"%' ORDER BY id").all()).results) || [])
    .filter(function (q) { const c = ceoHold(q); return c && num(c.todo) === num(x.id); });
  const out = [], first = rs.find(function (q) { return q.id === num(x.no); }) || rs[0];
  if (!first) return out;
  if (await holdWake(env, first.id, 'ceo', note, now)) out.push(first.id); else return out;
  for (const q of rs) if (q !== first && await holdWake(env, q.id, 'ceo', one ? (x.ans ? '답: ' + x.ans + ' — 이 답으로 할 일은 ' : '[네]를 누르셨고 그 일은 ') + refNo(first.id) + ' 이(가) 맡아 했습니다. 그 일을 따로 하지 말고 결과를 보고 이어서 하기' : note, now, one ? first.id : 0)) out.push(q.id);
  return out;
}
async function ceoWakeDel(env, todo, now) {
  const rs = ((await env.DB.prepare("SELECT id, status, wait_on FROM agent_inbox WHERE status = 'wait' AND wait_on LIKE '%\"ceo\"%'").all()).results) || [], out = [];
  for (const q of rs) { const c = ceoHold(q); if (c && num(c.todo) === num(todo) && await holdWake(env, q.id, 'del', '', now)) out.push(q.id); }
  return out;
}
/* 되돌리기: 아직 안 가져간 일은 다시 기다림으로(허락·답이 남지 않게), 벌써 가져간 일은 번호를 돌려준다 → 되돌리라는 지시를 보냄 */
async function ceoUnwake(env, x, ids, now) {
  const late = [];
  for (const id of ids) {
    let back = 0;
    for (let k = 0; k < 2 && !back; k++) {
      const q = await env.DB.prepare('SELECT id, status, wait_on, text, body FROM agent_inbox WHERE id = ?1').bind(id).first(), wo = q && parseWo(q.wait_on);
      if (q && q.status === 'wait' && wo && wo.ceo && wo.ceo.woke === 'ceo' && num(wo.ceo.todo) === x.id) {
        delete wo.ceo.woke; delete wo.ceo.note; wo.needs = [];
        back = await env.DB.prepare("UPDATE agent_inbox SET wait_on = ?1, touch_ts = ?2 WHERE id = ?3 AND status = 'wait' AND wait_on = ?4 RETURNING id").bind(JSON.stringify(wo), now, id, q.wait_on).first() ? 1 : 0;
      } else {
        if (q && END_ST.indexOf(q.status) < 0) { try { await itemAppend(env, q, '[대표님 되돌리기] 할일' + x.id + ' 단추를 되돌리셨습니다 — 위의 허락·답은 없던 것으로', now); } catch (e) {} }
        break;
      }
    }
    if (!back) late.push(id);
  }
  await lvBump(env);
  return late;
}
function ceoWakeNote(c) {
  return '[다시 시작] 대표님을 기다리던 일입니다(' + c.what + '). '
    + (c.woke === 'ceo' ? '대표님이 누르셨습니다: ' + String(c.note || '').replace(/\n/g, ' / ') + ' ' : c.woke === 'del' ? '기다리던 할 일 카드가 지워졌습니다. 왜 지웠는지 메모에서 보고, 더 기다릴 것이 없으면 이어서 끝내세요. ' : c.woke === 'boot' ? '창이 새로 켜져 지켜보던 것이 꺼졌습니다. 지금 됐는지 먼저 확인하고, 아직이면 다시 지켜보게 해 둔 뒤 inbox_wait_ceo 로 돌려놓으세요(대표님께 또 부탁하지 않기). ' : '다시 확인할 때가 됐습니다. 됐는지 보고, 아직이면 inbox_wait_ceo 로 돌려놓으세요(대표님께 또 부탁하지 않기). ')
    + '어디까지 됐는지 메모에서 보고 이어서 하세요. ' + ONCE_NOTE;
}
/* 심장 박동 기록: 10초에 한 번만 실제로 쓴다(행 쓰기 줄이기) */
async function hbPut(env, k, pc, now) {
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc WHERE excluded.ts - agent_tasks.ts >= ?4").bind(k, now, pc, HB_EVERY_MS).run();
}
/* [154] 팀 주인 컴퓨터(한 번에 한 곳만). thb-팀 의 pc 가 주인이다.
   - 주인이 나면 10초 간격으로 시각만 새로(hbPut 과 같음). 주인이 없거나 다른 컴퓨터 신호가 3분(OWNER_MS) 넘게 끊겼으면 내가 주인이 된다.
   - 한 문장 UPSERT 의 WHERE 로 정하므로 두 컴퓨터가 동시에 와도 한쪽만 주인. 대기 컴퓨터는 thb 를 덮지 않고 tsb-팀-pc 에만 남긴다.
   - 이미 진행 중인 지시는 그 지시의 pc 가 그대로 맡는다(가져가기만 막고, 넘겨주지 않음). 결정 답도 지시를 맡은 컴퓨터로 간다(answers-claim 이 pc 로 거름, [208] 그 컴퓨터가 10분 넘게 꺼져 있으면 켜진 같은 팀이 이어받음). */
const OWNER_MS = 3 * 60 * 1000;
/* 주인 컴퓨터 규칙을 쓰는 팀(대표님 A안: 본부2팀, [281] 본부3팀도 같게). 본부1팀은 예전처럼 두 컴퓨터가 함께 가져간다 */
const SINGLE_PC_TEAMS = ['bonbu2', 'bonbu3'];
async function teamBeat(env, team, pc, now) {
  const k = 'thb-' + team;
  if (SINGLE_PC_TEAMS.indexOf(team) < 0) { await hbPut(env, k, pc, now); return { owner: true }; }
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, '', ?2, ?3, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc WHERE (COALESCE(agent_tasks.pc, '') IN ('', excluded.pc) AND excluded.ts - agent_tasks.ts >= ?4) OR (COALESCE(agent_tasks.pc, '') NOT IN ('', excluded.pc) AND excluded.ts - agent_tasks.ts >= ?5)").bind(k, now, pc, HB_EVERY_MS, OWNER_MS).run();
  const r = await env.DB.prepare('SELECT ts, pc FROM agent_tasks WHERE k = ?1').bind(k).first();
  if (!r || !r.pc || r.pc === pc) return { owner: true };
  await hbPut(env, 'tsb-' + team + '-' + pc, pc, now);
  return { owner: false, owner_pc: r.pc, owner_ts: r.ts };
}
/* [154] 팀 카드용: 그 팀 대기 컴퓨터(1분 안 신호, 주인 컴퓨터 빼고) 이름 목록 */
function standbyPcs(hrs, team, ownerPc, now) {
  return hrs.filter(function (r) { return r.k === 'tsb-' + team + '-' + r.pc && r.pc !== ownerPc && now - r.ts < ONLINE_MS; }).map(function (r) { return PC_LABEL[r.pc] || r.pc; });
}
/* [226] 비서실장 주인 컴퓨터: 집 컴이 켜져 있으면 늘 집 컴. 다른 컴퓨터는 주인 신호가 1분 넘게 끊겼을 때만 */
async function secOwner(env, pc, now) {
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('secown', '', ?1, ?2, 0) ON CONFLICT(k) DO UPDATE SET ts = excluded.ts, pc = excluded.pc WHERE (agent_tasks.pc = excluded.pc AND excluded.ts - agent_tasks.ts >= ?3) OR (agent_tasks.pc != excluded.pc AND (excluded.pc = 'home' OR excluded.ts - agent_tasks.ts >= 60000))").bind(now, pc, HB_EVERY_MS).run();
  const r = await env.DB.prepare("SELECT pc FROM agent_tasks WHERE k = 'secown'").first();
  return !r || !r.pc || r.pc === pc;
}
/* [226] 비서실장이 대신 넣은 지시가 끝나면(완료·결정 필요·취소) 결과를 비서실장에게 돌려줘 대표님께 알리게 한다.
   agent_tasks 'sec-watch' = [{ i: 지시 번호, s: 대화 줄(sec_id), ts }]. 20초에 한 번만 보고, 14일 지난 것은 버린다 */
let WATCH_LAST = 0;
async function secWatchGet(env) { const r = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'sec-watch'").first(); if (!r || !r.v) return { v: '', rows: [] }; try { return { v: r.v, rows: JSON.parse(r.v) || [] }; } catch (e) { return { v: r.v, rows: [] }; } }
async function secWatchPut(env, rows, old, now) {
  /* 읽은 뒤 다른 요청이 바꿨으면(old 가 다르면) 저장하지 않는다 → 같은 결과를 두 번 알리지 않게 */
  return await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('sec-watch', ?1, ?2, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts WHERE agent_tasks.v = ?3 RETURNING k").bind(JSON.stringify(rows), now, old).first();
}
async function secWatchAdd(env, i, s, now) {
  for (let n = 0; n < 3; n++) { const w = await secWatchGet(env); if (await secWatchPut(env, w.rows.filter(function (x) { return x.i !== i; }).concat([{ i: i, s: s, ts: now }]).slice(-30), w.v, now)) return; }
}
async function secResults(env, now) {
  if (now - WATCH_LAST < 20000) return [];
  WATCH_LAST = now;
  const w = await secWatchGet(env);
  if (!w.rows.length) return [];
  const rs = await env.DB.prepare('SELECT id, status, text, result FROM agent_inbox WHERE id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(w.rows.map(function (x) { return x.i; }))).all();
  const by = {}; ((rs && rs.results) || []).forEach(function (x) { by[x.id] = x; });
  const KO = { done: '끝남', decide: '결정 필요', cancel: '취소됨' }, out = [], keep = [];
  w.rows.forEach(function (x) {
    const r = by[x.i];
    if (!r || now - x.ts > 14 * 86400000) return;
    if (KO[r.status]) out.push({ id: x.s, src: 'result', text: '지시 #' + x.i + ' ' + KO[r.status] + ' — 지시: ' + cut(first(r.text), 120) + ' / 결과: ' + cut(String(r.result || '적힌 결과 없음'), 300),
      say: '맡기신 일 ' + refNo(x.i) + ({ done: '이 끝났어요.', decide: '에 대표님이 정하실 것이 있어요. 나의 회사의 [결정 필요] 카드를 봐 주세요.', cancel: '은 취소됐어요.' })[r.status] + '\n- 맡기신 일: ' + cut(first(r.text), 80) + (r.status === 'decide' ? '' : '\n- 결과: ' + cut(String(r.result || '적힌 결과 없음'), 300)) });
    else keep.push(x);
  });
  if (keep.length === w.rows.length) return [];
  return (await secWatchPut(env, keep, w.v, now)) ? out : [];
}
/* 비서실장 도구 company_state: 대기 줄·진행 중·정할 것·팀 상태·오늘 브리핑(줄글) */
async function secState(env, now) {
  const ion = await itemsOn(env);
  await ordEnsure(env);
  /* [132-5] 켜진 뒤: 대기 줄은 가져갈 차례대로(나중에는 뒤, 차례 번호 없음), 번호 no 는 "[134]", 상태는 한 목록 이름(st6), 글은 제목 */
  const q = ion
    ? (((await env.DB.prepare("SELECT id, ord, status, text, title, later, result, test FROM agent_inbox WHERE status IN ('sent', 'wait') ORDER BY CASE WHEN status = 'sent' AND COALESCE(later, 0) = 0 THEN 0 WHEN status = 'wait' THEN 1 ELSE 2 END, COALESCE(ord, id), id LIMIT 60").all()).results) || [])
    : await queueRows(env);
  const dr = await env.DB.prepare('SELECT id, text, ' + (ion ? 'title, later, result, ' : '') + "status, taken_ts, pc, team, steps, result FROM agent_inbox WHERE status IN ('doing', 'taken', 'wait', 'decide', 'answered', 'stop') AND NOT (status = 'wait' AND LTRIM(COALESCE(result, '')) NOT LIKE '멈춤%') AND test = 0 ORDER BY id DESC LIMIT 20").all();
  const SL = function (x) { return ion ? st6(x).label : isStopped(x) ? '멈춤' : INBOX_STATUS[x.status] || x.status; };
  /* [135] working 은 진행 중·결정 필요·멈춤만. 다음 단계 대기(wait, 멈춤 아님)는 queue 에만(기다리는 이유 wait_why 와 함께) */
  const nextWait = function (x) { return x.status === 'wait' && !isStopped(x); };
  const TX = function (x) { return ion ? cut(itemTitle(x), 100) : cut(first(x.text), 100); };
  const hr = await env.DB.prepare("SELECT k, ts, pc FROM agent_tasks WHERE k LIKE 'hb-%' OR k LIKE 'thb-%' OR k LIKE 'tsb-%'").all();
  const hrs = (hr && hr.results) || [];
  const on = hrs.filter(function (r) { return r.k.indexOf('hb-') === 0 && now - r.ts < ONLINE_MS; }).map(function (r) { return PC_LABEL[r.pc] || r.pc; });
  const locks = await lockList(env, now);
  const teams = [], SV = await healViews(env);
  const B3 = await b3Live(env, now);
  for (const t of Object.keys(TEAMS)) {
    if (t === 'bonbu3' && !B3) continue;
    const act = await teamAct(env, t), ctl = await ctlGet(env, t), th = hrs.find(function (r) { return r.k === 'thb-' + t; });
    const ton = !!(th && now - th.ts < ONLINE_MS);
    teams.push({ team: t, label: TEAMS[t].label, on: ton, on_pc: ton ? PC_LABEL[th.pc] || th.pc : '', standby_pcs: standbyPcs(hrs, t, ton ? th.pc : '', now), computers_on: on, paused: !!ctl.paused, stop_pending: ctl.seq > ctl.ack, last_stop_done_kst: ctl.ack_ts ? kstHm(ctl.ack_ts) : '', last_activity_kst: act.last ? kstHm(act.last) : '', minutes_since_activity: act.last ? Math.floor((now - act.last) / 60000) : null, stall: SV.some(function (h) { return h.team === t && h.phase === 'fail'; }) && !!act.open, self_check: act.open ? (SV.find(function (h) { return h.team === t && h.phase !== 'fail'; }) || {}).text || '' : '', waiting_for_ceo: (await ceoHolds(env, t)).map(function (h) { return refNo(h.id) + ' ' + h.what + (h.todo ? ' (할일' + h.todo + ')' : ''); }),
      locked: locks.filter(function (l) { return l.team === t; }).map(function (l) { return (l.kind === 'deploy' ? '배포 ' : '') + (l.label || l.k.replace(/^repo:/, '')) + (l.inbox_id ? '(' + noLb(l.inbox_id, ion) + ')' : ''); }) });
  }
  let brief = ''; try { brief = briefText(await buildBrief(env, now)); } catch (e) {}
  let dl = []; try { dl = await decisionList(env); } catch (e) {}
  /* 대기 줄: 멈춘 행(wait+"멈춤…")은 working 쪽이라 빼고, 다음 단계 대기는 이유(wait_why)를 붙인다 */
  const queue = [];
  for (const x of q) {
    if (x.test) continue;
    let w = null;
    if (x.status === 'wait') {
      try { w = await env.DB.prepare('SELECT status, result, wait_on FROM agent_inbox WHERE id = ?1').bind(x.id).first(); } catch (e) {}
      if (w && isStopped(w)) continue;
    }
    const o = { pos: queue.filter(function (y) { return y.pos; }).length + 1, id: x.id, status: SL(x), text: TX(x) };
    if (ion) { o.no = refNo(x.id); if (x.later || x.status === 'wait') delete o.pos; }
    if (x.status === 'wait') {
      let why = '';
      if (w && w.wait_on) { try { why = (await waitWhy(env, x.id, parseWo(w.wait_on), locks)) || ''; } catch (e) {} }
      if (!why) why = (w && w.result) || '앞 일이 끝나길 기다리는 중';
      o.wait_why = ion ? noTxt(why) : why;
      if (why.indexOf('대표님 기다리는 중') === 0) o.status = '대표님 기다리는 중'; /* [252] */
    }
    queue.push(o);
  }
  return {
    ok: true, now_kst: kstDay(now) + ' ' + kstHm(now),
    queue: queue,
    working: ((dr && dr.results) || []).filter(function (x) { return !nextWait(x); }).map(function (x) {
      const st = stepsOf(x.steps), o = { id: x.id, team: x.pc ? teamLabel(rowTeam(x)) : '', status: SL(x), text: TX(x), since_kst: x.taken_ts ? kstHm(x.taken_ts) : '' };
      if (ion) o.no = refNo(x.id);
      /* [133] 단계 정보: "얼마나 남았어?" 답 재료. 없으면 progress 칸이 없음 → "단계 정보가 아직 없습니다" */
      if (st) { o.progress = stepsText(st, now); o.step_names = st.names || []; o.progress_updated_kst = kstHm(st.ts); const left = stepsLeft(st, now); if (left != null) o.minutes_left = Math.max(0, left); }
      return o;
    }),
    /* [133] 답을 기다리는 결정(지시함 #번호·작업목록 번호) — decide_answer 의 target 은 여기 target 그대로 */
    decisions: dl.filter(function (x) { return !x.test; }).map(function (x) { return { target: x.target, kind: ion ? '결정 필요' : x.kind === 'i' ? '지시함 결정' : '작업목록 결정', title: x.title, info: x.info || undefined, options: x.options.map(function (o) { return o.key + ' ' + o.title + (o.rec ? ' (추천)' : '') + (o.desc ? ' — ' + o.desc : ''); }), answered: x.answered ? '답함: ' + (x.kind === 'i' && x.answer ? ansSaid(x.answer) : (x.answer || '')) : '' }; }),
    teams: teams,
    brief: brief,
    /* [226] 할 일을 말하기 전에 보는 칸: 남은 것(todo)·이미 하신 것(done_recent). claude.ai 채팅 연결은 실제로 쓴 마지막 시각 */
    ceo_todo: await (async function () { const o = await ceoGet(env); if (o.err) return '확인 못 함'; const P = ceoParts(o.rows), sh = function (x) { return { id: x.id, t: x.t, who: x.who === 'team' ? '팀이 할 일(대표님이 화면에서 [네, 해 주세요]를 누르시면 시작)' : x.who === 'ask' ? '대표님께 여쭤볼 것(화면에서 답 단추를 누르심)' : '대표님만 할 일', q: x.q || '', opts: x.opts || [], how: x.how || '', hand: x.hand || '', risk: x.risk || '', kind: CEO_PERM[x.perm] || '', then: x.then || '', no: x.no || '', imp: !!x.imp, due: x.due || '', why: x.why || '', miss: x.miss || '', mins: x.mins || '', rec: x.rec ? CEO_REC[x.rec] + (x.rec_why ? ' — ' + x.rec_why : '') : '', steps: (x.steps || []).map(function (q) { return q.s; }) }; }; return { todo: P.open.map(sh), team_doing: P.go.map(function (x) { return { id: x.id, t: x.t, how: x.how || '', yes_kst: kstDay(x.go_ts) + ' ' + kstHm(x.go_ts) }; }), later: P.later.map(sh), skipped: P.skipped.map(function (x) { return { id: x.id, t: x.t }; }), done_recent: P.done.map(function (x) { return { id: x.id, t: x.t, done_kst: kstDay(x.done_ts) + ' ' + kstHm(x.done_ts) }; }) }; })(),
    chat_connector: await (async function () { try { const r = await env.DB.prepare("SELECT MAX(ts) ts FROM (SELECT ts FROM agent_tasks WHERE k = 'link-seen' UNION ALL SELECT ts FROM agent_inbox WHERE text LIKE ?1)").bind(LINK_TAG + '%').first(); return r && r.ts ? '연결돼 있음(마지막 사용 ' + kstDay(r.ts) + ' ' + kstHm(r.ts) + ')' : '아직 쓴 기록 없음'; } catch (e) { return '확인 못 함'; } })(),
    items_on: ion ? 1 : 0
  };
}

/* ===================== [133] 비서실장 결정 답 기록·지시 대신 넣기·단계 표시 (2026-12-18) =====================
   - 결정 답(ev 'sec-decide' {sec_id, target, choice, note}): 대표님이 대화칸·텔레그램에서 비서실장에게 한 말(agent_sec 의 그 줄)이 있어야만 기록한다.
     지시함 결정(#번호) = 화면 op 'answer' 와 같은 처리(answered → 채널이 가져가 본부팀에 전달). 선택지 없는 지시 결정은 화면처럼 "[결정] 지시 #n → 답" 지시를 넣는다.
     작업목록 결정([번호], 예 132-D1) = 화면 작업목록 결정 버튼과 같은 "[결정] 작업목록 [번호] 제목 → A안(제목)" 지시를 넣는다.
   - 지시 대신 넣기(ev 'sec-inbox-add' {sec_id, text}): 화면 op 'send' 와 같은 검사(500자·열린 지시 20건).
   - 단계 표시(ev 'progress'): agent_inbox.steps = {step,total,label,eta_min,names,ts}. step = 지금 하는 단계(1부터), eta_min = 그때 본 남은 분. [132] 가 이 칸을 그대로 쓴다. */
const SEC_AUTH_MS = 60 * 60 * 1000; /* 비서실장이 대신 기록할 수 있는 대표님 말: 1시간 안 */
const SEC_ON_BEHALF = '(비서실장이 대표님 말씀 대신 기록)';
const TASK_DC_RE = /^\[결정\] 작업목록 \[([^\]]+)\] /;
function nUp(n) { return String(n == null ? '' : n).replace(/^\[|\]$/g, '').trim().toUpperCase(); }
/* 작업목록 결정 본문에서 선택지(A …, B …)와 추천 키 */
export function taskOpts(d) {
  const opts = [], seen = {};
  String(d || '').split('\n').forEach(function (l) {
    const m = l.trim().match(/^([A-E])(?:\s+|[.)]\s*)(.+)$/);
    if (!m || seen[m[1]]) return; seen[m[1]] = 1;
    const r = m[2]; let c = r.search(/ [—–] /); if (!(c > 0 && c < 80)) c = r.indexOf(': '); if (!(c > 0 && c < 80)) c = r.indexOf(':');
    opts.push({ key: m[1], title: cut(c > 0 && c < 80 ? r.slice(0, c) : r, 40) });
  });
  const rm = String(d || '').match(/(?:^|\n)\s*추천\s*[:：]\s*([A-E])(?![A-Za-z])/);
  const rec = rm && seen[rm[1]] ? rm[1] : '';
  opts.forEach(function (o) { if (o.key === rec) o.rec = true; });
  return { opts: opts, rec: rec };
}
/* 화면 작업목록 결정 버튼과 같은 글자 — "A안(서버 한 곳)" */
function taskChoiceLabel(o) { return o.key + '안(' + o.title + ')'; }
/* 작업목록 결정에 이미 들어간 답(지시) — 번호 → {id, choice, status}. 끝났어도 작업목록이 그 뒤로 안 바뀌었으면 답한 것으로 본다 */
async function taskAnswers(env, tasksTs) {
  const out = {};
  try {
    const rs = await env.DB.prepare("SELECT id, ts, text, status, done_ts FROM agent_inbox WHERE text LIKE '[결정] 작업목록 [%' AND status != 'cancel' AND ts > ?1 ORDER BY id DESC LIMIT 100").bind(Date.now() - 14 * 86400000).all();
    for (const x of (rs && rs.results) || []) {
      const m = String(x.text || '').match(TASK_DC_RE); if (!m) continue;
      const n = nUp(m[1]); if (out[n]) continue;
      if (x.status === 'done' && tasksTs && (x.done_ts || x.ts) < tasksTs) continue; /* 처리 뒤 작업목록이 새로 왔는데 아직 결정 필요 = 다시 묻는 것 */
      const c = String(x.text).split(' → ').slice(1).join(' → ').split(' / 메모:')[0];
      out[n] = { id: x.id, choice: cut(c, 40), status: x.status, by_sec: String(x.text).indexOf(SEC_ON_BEHALF) >= 0 };
    }
  } catch (e) {}
  return out;
}
/* 결정 목록(비서실장 company_state·검증용): 지시함 결정 + 작업목록 결정 */
async function decisionList(env) {
  /* [132-5] 켜진 뒤에는 작업목록 결정도 한 목록 행(결정 필요)이라 지시함 쪽만 본다. 번호는 "[134]", 선택지는 decide_json 이 없으면 본문의 "A …/B …" 줄 */
  const LT = await legacyTasks(env), on = LT.on;
  const tasks = LT.tasks, tasksTs = LT.ts;
  const ir = await env.DB.prepare('SELECT id, text, ' + (on ? 'title, body, pc, ' : '') + "status, result, decide_json, answer, test FROM agent_inbox WHERE status IN ('decide', 'answered') ORDER BY id DESC LIMIT 40").all();
  const out = [], linked = {};
  for (const x of (ir && ir.results) || []) {
    let dj = null; if (x.decide_json) { try { dj = JSON.parse(x.decide_json); } catch (e) {} }
    if (dj && dj.task) linked[nUp(dj.task)] = 1;
    if (x.status !== 'decide' && !x.answer) continue;
    const opts = dj ? (dj.options || []).map(function (o) { return { key: o.key, title: cut(o.title, 40), rec: !!o.rec, desc: cut([o.desc, o.good && '좋은 점: ' + o.good, o.risk && '아쉬운 점: ' + o.risk].filter(Boolean).join(' / '), 300) }; }) : on ? taskOpts(itemBody(x)).opts : [];
    out.push({ kind: 'i', target: on ? refNo(x.id) : '#' + x.id, id: x.id, title: cut(first(x.result) || (on ? itemTitle(x) : first(x.text)), 80), test: !!x.test,
      info: dj ? { what: dj.what || [], why: dj.why || '', miss: dj.miss || '', mins: dj.mins || '', rec_why: dj.rec_why || '' } : null, options: opts, answered: x.status !== 'decide' || !!x.answer, answer: x.answer || '' });
  }
  const ta = await taskAnswers(env, tasksTs);
  (tasks.decide || []).forEach(function (x) {
    const n = nUp(x.n); if (!n || linked[n]) return;
    const o = taskOpts(x.d), a = ta[n];
    out.push({ kind: 't', target: n, n: n, title: cut(x.title, 80), options: o.opts, answered: !!a, answer: a ? a.choice : '', answer_id: a ? a.id : null, raw: x });
  });
  return out;
}
/* [했어요]·[나중에]·[안 할래요]·[되돌리기] — 화면 버튼과 비서실장(ev 'sec-ceo') 공용. 저절로 확인(ev 'ceo' act 'auto')도 여기로 */
/* 단추가 만든 지시(fu)·깨운 지시(wk) 번호를 그 할 일에 적어 둔다(되돌리기 때 씀) */
async function ceoMark(env, id, k, v) { await ceoTry(async function () { const o = await ceoGet(env), y = o.err ? null : o.rows.find(function (q) { return q.id === id; }); if (y) { y[k] = v; await ceoPut(env, o, Date.now()); } return { ok: true }; }); }
async function ceoPress(env, id, act, auto, ans, seen) {
  const r = await ceoEv(env, { act: act, id: id, note: auto || '', ans: ans, seen: seen }, auto ? '자동 확인' : '대표님', Date.now());
  if (!r.ok || !r.row || r.already) return r;
  const x = r.row, n = num(x.no), tag = n ? '[' + n + '] ' : '';
  const say = auto ? '확인해 보니 이미 끝나 있어서 할 일에서 뺐어요: ' : act === 'undo' ? '대표님이 되돌렸어요(다시 남은 일로): ' : act === 'later' ? '대표님이 나중에 하시기로 했어요: ' : act === 'skip' ? '대표님이 안 하시기로 했어요: ' : act === 'yes' ? '대표님이 [네, 해 주세요]를 누르셨어요: ' : act === 'answer' ? '대표님 답 [' + x.ans + ']: ' : '대표님이 했어요: ';
  try { await chatAdd(env, auto ? 'main' : 'me', n || null, say + x.t + (auto ? ' (' + auto + ')' : ''), '', 0); } catch (e) {}
  let woke = [];
  const send = async function (text) {
    /* [252] 이 할 일을 기다리던 지시가 있으면 새 지시를 넣지 않고 그 일을 깨워 저절로 이어서 하게 한다 */
    if (act !== 'undo') { try { woke = await ceoWake(env, x, text, Date.now(), act === 'yes' || act === 'answer'); } catch (e) { woke = []; } if (woke.length) return woke[0]; }
    let ins = null; try { ins = await inboxInsert(env, text, 0); } catch (e) {}
    if (ins && ins.ok && ins.id) return ins.id;
    r.warn = '눌러 주신 건 저장했는데, 팀에 이어서 하라는 지시는 못 넣었어요' + (ins && ins.error ? '(' + ins.error + ')' : '') + '. 지시 보내기에 한 줄 적어 주세요.';
    return 0;
  };
  let fu = 0;
  /* 관련 번호가 있으면 팀이 이어서 하도록 새 지시 한 줄(예: 열쇠를 넣었으면 그 일을 이어서) */
  if (act === 'done' && !n) { try { woke = await ceoWake(env, x, '[대표님 했어요] ' + x.t, Date.now()); } catch (e) {} }
  if (n && act === 'done') fu = await send('[대표님 했어요] ' + tag + x.t + (auto ? ' (저절로 확인: ' + auto + ')' : '') + ' — 이 일 뒤에 팀이 할 것이 있으면 ' + tag + '을 이어서, 없으면 확인만 하고 끝');
  /* [240] [네, 해 주세요] — 허락은 적힌 이 일 하나만. 못 넣었으면 다시 남은 일로 돌려 놓는다 */
  if (act === 'yes') {
    fu = await send('[대표님 네] ' + tag + x.t + ' (할일' + x.id + ')\n허락하신 것은 이 일만: ' + cut(x.how, 140) + (CEO_PERM[x.perm] ? '\n(' + CEO_PERM[x.perm] + ')' : '') + '\n대표님 손: ' + x.hand + '. 끝까지 하고 확인한 뒤 list.mjs ceo done ' + x.id + '. 비밀번호·열쇠는 읽지 않기. 지우기·돈·공개 글이나 적히지 않은 일이 더 필요하면 하지 말고 새로 묻기');
    if (!fu) { await ceoEv(env, { act: 'undo', id: x.id }, '대표님', Date.now()); return { ok: false, error: '팀에 일을 넣지 못했어요. 잠시 뒤 다시 눌러 주세요' }; }
  }
  if (act === 'answer') {
    fu = await send('[대표님 답] ' + tag + x.t + ' (할일' + x.id + ')\n질문: ' + x.q + '\n답: ' + x.ans + '\n' + (x.ans === CEO_DUNNO ? '대표님이 모르신다고 하셨어요. 같은 질문을 다시 드리지 말고 팀이 다른 방법으로 알아보기. 안 되면 확인 못 함으로 적고 그 부분 없이 진행' : '이 답으로 할 일: ' + x.then) + (n ? '. 답은 ' + tag + '메모에도 적기' : ''));
    if (!fu) { await ceoEv(env, { act: 'undo', id: x.id }, '대표님', Date.now()); return { ok: false, error: '답을 팀에 넣지 못했어요. 잠시 뒤 다시 눌러 주세요' }; }
  }
  if (act === 'skip' && !n) { try { woke = await ceoWake(env, x, '[대표님 안 할래요] ' + x.t + ' — 이 일을 기다리던 부분은 빼고 마무리', Date.now()); } catch (e) {} }
  if (n && act === 'skip') fu = await send('[대표님 안 할래요] ' + tag + x.t + ' — 대표님이 이 일은 안 하기로 하셨어요. ' + tag + '에서 이 일을 기다리던 부분은 빼고 마무리하고, 같은 일을 할 일 칸에 다시 올리지 않기. 뺄 것이 없으면 확인만 하고 끝');
  /* 되돌리면 앞 버튼이 만든 지시를 취소. 팀이 벌써 가져갔으면 되돌리라는 지시를 새로(잘못 누른 걸로 팀 일이 닫히지 않게) */
  let late = []; if (act === 'undo' && r.wk0.length) { try { late = await ceoUnwake(env, x, r.wk0, Date.now()); } catch (e) { late = r.wk0; } }
  if (late.length) await send('[대표님 되돌리기] ' + tag + x.t + ' — 앞에서 누르신 단추를 되돌리셨어요. 그 단추 때문에 ' + late.map(refNo).join('·') + '에서 바꾼 것이 있으면 되돌리고, 없으면 확인만 하고 끝');
  if (act === 'undo' && r.fu0) {
    let c = null, st = null;
    try { c = await env.DB.prepare("UPDATE agent_inbox SET status = 'cancel' WHERE id = ?1 AND status = 'sent' RETURNING id").bind(r.fu0).first(); if (c) await lvBump(env); else st = await env.DB.prepare('SELECT status FROM agent_inbox WHERE id = ?1').bind(r.fu0).first(); } catch (e) {}
    if (!c && st && st.status !== 'cancel') await send('[대표님 되돌리기] ' + tag + x.t + ' — 앞에서 ' + (r.was === 'skip' ? '[안 할래요]' : r.was === 'go' ? '[네, 해 주세요]' : r.ans0 ? '답 [' + r.ans0 + ']' : '[했어요]') + '를 되돌리셨어요. 지시 [' + r.fu0 + '] 때문에 바꾼 것이 있으면 되돌리고, 없으면 확인만 하고 끝');
  }
  if (!fu && woke.length) fu = woke[0];
  if (fu) await ceoMark(env, x.id, woke.length ? 'wk' : 'fu', woke.length ? woke : fu);
  return r;
}
/* [무슨 말이에요?] — 비서실장에게 그 일(또는 결정 카드)을 더 쉽게 풀어 달라고 묻는다. 대화칸에서 이어서 물을 수 있다 */
async function ceoAsk(env, b) {
  let q = '';
  if (b.target != null && b.target !== '') {
    const n = nUp(String(b.target).replace(/^#/, '')), d = (await decisionList(env)).find(function (x) { return !x.answered && (nUp(String(x.target).replace(/^#/, '')) === n || String(x.id || '') === n); });
    if (!d) return { ok: false, error: '그 결정을 찾지 못했습니다(이미 답하셨을 수 있어요)' };
    q = '결정 ' + d.target + ' ‘' + d.title + '’ 이게 무슨 말인지 모르겠어요. 무엇을 왜 정하는 건지, 고르면 각각 어떻게 되는지 더 쉽게 풀어서 설명해 주세요.';
  } else {
    const o = await ceoGet(env), id = num(b.id), x = o.rows.find(function (r) { return r.id === id; });
    if (!x) return { ok: false, error: '그 할 일을 찾지 못했습니다' };
    q = '할일' + x.id + ' ‘' + x.t + '’ 이 일이 무슨 말인지 모르겠어요. 무엇을 하는 일이고 제가 꼭 해야 하는지 더 쉽게 풀어서 설명해 주세요.';
  }
  const r = await secAdd(env, 'web', q, null, 0);
  return Object.assign(r, r.ok ? await secChat(env, Date.now()) : {});
}
/* 대표님이 한 말인지: 비서실장 대화 줄(화면·텔레그램)이 있고 1시간 안 */
async function secAuth(env, secId, now) {
  if (!(await secEnsure(env))) return null;
  const id = num(secId);
  const r = id ? await env.DB.prepare('SELECT id, ts, src, text, test FROM agent_sec WHERE id = ?1').bind(id).first() : null;
  if (!r || (r.src !== 'web' && r.src !== 'tg' && r.src !== 'app') || now - r.ts > SEC_AUTH_MS) return null; /* [226] app = 대표님이 Claude 앱에서 비서실장 세션에 직접 친 말 */
  return r;
}
/* 지시 넣기(화면 op send·비서실장 공용): 500자·열린 지시 한도 */
async function inboxInsert(env, text, test) {
  text = String(text == null ? '' : text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim();
  if (!text) return { ok: false, error: '지시가 비어 있습니다' };
  if (text.length > INBOX_MAX_TEXT) return { ok: false, error: INBOX_MAX_TEXT + '자까지 보낼 수 있습니다' };
  if ((await openCount(env)) >= INBOX_MAX_OPEN) return { ok: false, error: '끝나지 않은 지시가 너무 많습니다' };
  const r = await env.DB.prepare("INSERT INTO agent_inbox (ts, text, status, test) VALUES (?1, ?2, 'sent', ?3) RETURNING id").bind(Date.now(), text, test ? 1 : 0).first();
  await lvBump(env);
  return { ok: true, id: r && r.id, text: text };
}
/* 비서실장 결정 답 기록 */
async function secDecide(env, b, now) {
  const sm = await secAuth(env, b.sec_id, now);
  if (!sm) return { ok: false, error: '대표님이 대화칸·텔레그램에서 한 말(1시간 안)에만 기록할 수 있습니다' };
  const list = await decisionList(env);
  let t = String(b.target || '').trim().replace(/^(지시|작업목록|작업)\s*/, '');
  const choice0 = clean(b.choice, 100), note0 = clean(b.note, 150);
  let cands = [];
  if (/^#\s*\d+$/.test(t)) { const id = num(t.replace(/\D/g, '')); cands = list.filter(function (x) { return x.kind === 'i' && x.id === id; }); }
  else {
    const n = nUp(t);
    if (!n) return { ok: false, error: '어느 결정인지 번호가 필요합니다' };
    cands = list.filter(function (x) { return x.kind === 't' && x.n === n; });
    if (!cands.length && /^\d+$/.test(n)) cands = list.filter(function (x) { return (x.kind === 'i' && String(x.id) === n) || (x.kind === 't' && x.n.indexOf(n + '-') === 0); });
  }
  const open = list.filter(function (x) { return !x.answered; }).map(function (x) { return x.target; });
  if (!cands.length) return { ok: false, error: '그런 결정이 없습니다. 지금 답을 기다리는 결정: ' + (open.join(', ') || '없음') };
  if (cands.length > 1) return { ok: false, error: '여러 결정이 맞습니다(' + cands.map(function (x) { return x.target; }).join(', ') + '). 결정마다 한 번씩 불러 주세요', candidates: cands.map(function (x) { return x.target; }) };
  const D = cands[0];
  if (D.answered) return { ok: false, error: D.target + ' 은(는) 이미 답했습니다' + (D.answer ? '(' + (D.kind === 'i' ? ansSaid(D.answer) : D.answer) + ')' : '') };
  /* 선택: 보류 / 추천대로 / 선택지 키 */
  let key = '';
  if (/보류/.test(choice0)) key = '보류';
  else if (/^\s*(의견|메모대로)/.test(choice0)) key = '의견'; /* [201] 선택지 없이 글로만 답(화면 "의견으로 보내기"와 같음) */
  else if (/추천/.test(choice0)) { const r = D.options.find(function (o) { return o.rec; }); if (!r) return { ok: false, error: D.target + ' 에는 추천 선택지가 없습니다. 선택지: ' + (D.options.map(function (o) { return o.key; }).join(', ') || '없음') }; key = r.key; }
  else { const k = choice0.toUpperCase().replace(/\s*안.*$/, '').replace(/[^A-Z0-9]/g, ''); if (D.options.some(function (o) { return o.key === k; })) key = k; }
  const note = b._srv ? '(대화칸 글 그대로) ' + cut(sm.text, 100) : (SEC_ON_BEHALF + ' ' + (note0 || ('대표님 말씀: ' + cut(sm.text, 100)))).slice(0, 200);
  if (!key && D.options.length) return { ok: false, error: '선택지가 맞지 않습니다. ' + D.target + ' 선택지: ' + D.options.map(function (o) { return o.key + (o.rec ? '(추천)' : ''); }).join(', ') + ', 보류' };
  /* [132-5] 켜진 뒤: 결정은 모두 한 목록 행 — 화면 결정 버튼과 같은 길(itemAnswer). 새 지시를 넣지 않는다 */
  if (D.kind === 'i' && (await itemsOn(env))) {
    const cur = await env.DB.prepare('SELECT id, text, title, body, status, pc, team, later, decide_json, test FROM agent_inbox WHERE id = ?1').bind(D.id).first();
    if (!cur) return { ok: false, error: '그런 결정이 없습니다' };
    const r = await itemAnswer(env, cur, key || choice0, note, b._srv ? 'web' : 'sec', now, true);
    if (!r.ok) return r;
    return { ok: true, target: D.target, choice: key || choice0, kind: 'item' };
  }
  if (D.kind === 'i' && D.options.length) {
    const r = (await itemSet(env, D.id, 'answered', 'sec', { from: ['decide'], set: { answer: key, answer_note: note, answer_ts: now, answer_sent: 0 }, now: now })).row;
    if (!r) return { ok: false, error: '이미 답했습니다' };
    await chatAdd(env, 'me', D.id, '결정: ' + (key === '보류' ? '보류' : key + '안') + ' — ' + note, '', D.test);
    return { ok: true, target: D.target, choice: key, kind: 'inbox' };
  }
  /* 선택지 없는 지시 결정·작업목록 결정: 화면 버튼처럼 결정 지시를 넣는다 */
  let text;
  if (D.kind === 'i') text = '[결정] 지시 #' + D.id + ' → ' + (key || choice0) + ' / 메모: ' + note;
  else { const o = D.options.find(function (z) { return z.key === key; }); text = '[결정] 작업목록 [' + String(D.raw.n).replace(/^\[|\]$/g, '').trim() + '] ' + (D.raw.title || '') + ' → ' + (key === '보류' || !o ? (key || choice0 || '의견') : taskChoiceLabel(o)) + ' / 메모: ' + note; }
  if (!key && !choice0) return { ok: false, error: '선택이 비어 있습니다' };
  const ins = await inboxInsert(env, text.slice(0, INBOX_MAX_TEXT), sm.test);
  if (!ins.ok) return ins;
  await chatAdd(env, 'me', ins.id, ins.text, '', sm.test);
  return { ok: true, target: D.target, choice: key || choice0, kind: 'order', inbox_id: ins.id };
}
/* 지시 취소: 아직 시작 안 한 '대기'·'기다림'만(화면 op cancel·비서실장 공용) */
async function inboxCancel(env, id, by) {
  id = num(id);
  if (!id) return { ok: false, error: '지시 번호가 없습니다' };
  await ordEnsure(env);
  /* [132] 스위치가 켜져 있으면 멈춘 일(stop)도 뺄 수 있다 */
  const on = await itemsOn(env);
  const r = (await itemSet(env, id, 'cancel', by, { on: on, from: on ? ['sent', 'wait', 'stop'] : ['sent', 'wait'], set: { done_ts: Date.now(), end_kind: 'cancel' } })).row;
  if (!r) {
    const cur = await env.DB.prepare('SELECT status FROM agent_inbox WHERE id = ?1').bind(id).first();
    if (!cur) return { ok: false, error: '그 지시가 없습니다' };
    if (cur.status === 'cancel') return { ok: false, error: '이미 취소한 지시입니다' };
    if (cur.status === 'done') return { ok: false, error: '이미 끝난 지시입니다' };
    if (cur.status === 'moved') return { ok: false, error: '새 번호로 옮긴 지시입니다' };
    return { ok: false, error: '이미 시작해서 취소할 수 없습니다(' + (INBOX_STATUS[cur.status] || cur.status) + '). 멈추려면 먼저 즉시 멈춤을 쓰세요' };
  }
  await lockRelease(env, id);
  await chatAdd(env, 'me', id, noLb(id, on) + (on ? ' 뺌' : ' 취소') + (by === 'secretary' ? ' (비서실장이 대신 함)' : ''), '', 0);
  return { ok: true, id: r.id };
}
/* 세션 다시 켜기: 번호(rseq)를 올리면 그 팀 채널(비서실장은 비서실장 채널)이 company-start.sh respawn 을 돌리고 확인(rack)한다.
   [252] 진행 중 지시는 새 세션이 켜지면 저절로 대기 맨 앞으로 가서 '[다시 시작]' 글과 함께 이어진다 */
async function respawnSet(env, team, now, auto, pc) {
  if (team !== 'secretary' && !TEAMS[team]) return { ok: false, error: '팀은 bonbu1·bonbu2·bonbu3·secretary 중 하나입니다' };
  const v = await ctlRaw(env, team);
  if (num(v.rseq) > (num(v.rack) || 0) && now - (num(v.rseq_ts) || 0) < 3 * 60000) return { ok: false, error: '이미 다시 켜는 중입니다(' + Math.ceil((now - v.rseq_ts) / 1000) + '초 전 요청)' };
  /* 마지막으로 켜져 있던 컴퓨터 */
  const hb = pc ? { pc: pc } : await env.DB.prepare('SELECT pc FROM agent_tasks WHERE ' + (team === 'secretary' ? "k = 'secown'" : 'k = ?1') + ' ORDER BY ts DESC LIMIT 1').bind(...(team === 'secretary' ? [] : ['thb-' + team])).first();
  if (!hb || !hb.pc) return { ok: false, error: (team === 'secretary' ? '비서실장' : teamLabel(team)) + '이 켜진 기록이 없어 다시 켤 컴퓨터를 모릅니다' };
  /* [252] 진행 중이던 지시는 멈춤으로 돌리지 않는다 — 새 세션이 켜지면(bootCheck) 저절로 대기 맨 앞으로 가서 이어진다. 한 목록이 꺼져 있을 때만 예전처럼 */
  let stopped = 0;
  if (team !== 'secretary') { await ordEnsure(env); if (await itemsOn(env)) stopped = await progCount(env, team); else stopped = await stopRows(env, team, null, '멈춤: 세션 다시 켜기 전에 멈춤', 'sec'); }
  v.rseq = (num(v.rseq) || 0) + 1; v.rseq_ts = now; v.rseq_pc = hb.pc; v.rack_err = '';
  await ctlPut(env, team, v);
  if (team !== 'secretary') await chatAdd(env, cardOf(team), null, auto ? teamLabel(team) + ' 창을 다시 켜고 있어요. 두 번 살펴봐도 움직임이 없었어요. 하던 일은 저절로 이어서 할게요.' : teamLabel(team) + ' 창을 다시 켜고 있어요.' + (stopped ? ' 하던 일 ' + stopped + '건은 켜진 뒤 저절로 이어서 할게요.' : ''), auto ? '' : hb.pc, 0);
  return { ok: true, team: team, rseq: v.rseq, pc: PC_LABEL[hb.pc] || hb.pc, stopped: stopped };
}
async function respawnAck(env, team, rseq, pc, err) {
  const v = await ctlRaw(env, team), s = num(rseq);
  if (!s || s > (num(v.rseq) || 0) || s <= (num(v.rack) || 0)) return { ok: true, ctl: ctlView(v) };
  v.rack = s; v.rack_ts = Date.now(); v.rack_err = clean(err, 100);
  await ctlPut(env, team, v);
  /* 비서실장 창 쪽 글은 보고 채팅에 남기지 않는다(대표님이 보실 일이 아님) */
  if (team !== 'secretary') await chatAdd(env, cardOf(team), null, teamLabel(team) + (v.rack_err ? ' 세션을 다시 켜지 못했습니다: ' + v.rack_err : ' 창을 새로 여는 중이에요. 하던 일은 저절로 이어서 할게요.'), '', 0);
  return { ok: true, ctl: ctlView(v) };
}
/* 오늘 숫자(worker.js 가 대시보드 통계와 같은 거르기로 계산하는 함수를 넣어 준다) */
let SEC_STATS = null;
export function setSecStats(fn) { SEC_STATS = typeof fn === 'function' ? fn : null; }
/* 단계 표시 정리·글자 */
function stepsOf(s) { try { const o = JSON.parse(s || 'null'); return o && num(o.total) ? o : null; } catch (e) { return null; } }
function stepsLeft(st, now) { if (!st || st.eta_min == null) return null; return Math.round(Number(st.eta_min) - (now - Number(st.ts || now)) / 60000); }
function stepsText(st, now) {
  if (!st) return '';
  const left = stepsLeft(st, now);
  return st.step + '/' + st.total + ' 단계' + (st.label ? ' · ' + st.label : '') + (left == null ? '' : left <= 0 ? ' · 곧 끝나요' : ' · 약 ' + left + ' 분 남음');
}

export async function agentsData(env) {
  const now = Date.now();
  const rs = await env.DB.prepare('SELECT id, ts, pc, agent, ev, aid, title, result, start_ts, dur_ms, test FROM agent_log ORDER BY ts DESC, id DESC LIMIT 400').all();
  const rows = (rs && rs.results) || [];
  /* [167] 끝 기록 없이 남은 지시 시작(inbox-번호)은 지시 상태와 대조 — 이미 진행 중이 아니면(대기·기다림·멈춤·결정 필요·끝 등) '일하는 중'으로 세지 않는다.
     옮겨진 지시(moved)·없는 번호는 예전처럼 둔다 */
  const notWork = {};
  try {
    const ids = []; rows.forEach(function (r) { const m = r.ev === 'start' && now - r.ts < WORKING_MAX_MS && /^inbox-(\d+)$/.exec(r.aid || ''); if (m && ids.indexOf(Number(m[1])) < 0) ids.push(Number(m[1])); });
    if (ids.length) {
      const st = await env.DB.prepare('SELECT id, status FROM agent_inbox WHERE id IN (' + ids.slice(0, 90).map(function (x, i) { return '?' + (i + 1); }).join(', ') + ')').bind(...ids.slice(0, 90)).all();
      ((st && st.results) || []).forEach(function (x) { if (IN_PROG.indexOf(x.status) < 0 && x.status !== 'moved') notWork['inbox-' + x.id] = 1; });
    }
  } catch (e) {}
  const cards = AGENT_LIST.map(function (a) {
    const mine = rows.filter(function (r) { return r.agent === a[0]; });
    const last = mine[0] || null;
    let working = false, doing = null;
    /* 끝 기록이 없는 시작 = 지금 하는 일(동시에 여러 건일 수 있음, 최근 것이 먼저) */
    const ended = {}, works = [];
    for (const r of mine) {
      const id = r.aid || ('#' + r.id);
      if (r.ev === 'end') { ended[id] = 1; continue; }
      if (r.ev === 'start' && !ended[id] && !notWork[id] && now - r.ts < WORKING_MAX_MS) { ended[id] = 1; if (/^<channel/.test(r.title || '')) continue; /* 지시함 일은 inbox-번호 기록이 따로 있음 */ works.push({ title: r.title || '', since: r.ts, pc: PC_LABEL[r.pc] || r.pc }); }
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
  await ordEnsure(env);
  /* [132] 옮겨진 옛 행(moved)은 안 보인다 */
  const ir = await env.DB.prepare("SELECT id, ts, text, status, pc, taken_ts, done_ts, result, test, decide_json, answer, answer_note, answer_ts, team, wait_on, steps, att FROM agent_inbox WHERE status != 'moved' ORDER BY id DESC LIMIT 20").all();
  /* 대기 순서: 아직 안 가져간 지시(sent)를 오래된 것부터 1, 2, 3… (컴퓨터는 이 순서대로 한 건씩 가져간다) */
  /* [127] 대표님이 바꾼 순서(ord)를 따른다 */
  const qpos = {}; (await queueRows(env)).filter(function (r) { return r.status === 'sent'; }).forEach(function (r, i) { qpos[r.id] = i + 1; });
  /* [128] 팀마다 멈춤 상태, 지금 잠금 */
  const ctls = {}; for (const t of Object.keys(TEAMS)) { try { ctls[t] = await ctlGet(env, t); } catch (e) { ctls[t] = null; } }
  const locks = await lockList(env, now);
  const inbox = [];
  for (const r of ((ir && ir.results) || [])) {
    let dj = null; if (r.decide_json) { try { dj = JSON.parse(r.decide_json); } catch (e) {} }
    const t = rowTeam(r);
    /* 기다리는 이유: 잠금·앞 지시 때문에 기다리는 지시는 지금 잠금으로 매번 새로 계산(풀렸으면 '곧 다시 시작') */
    let why = '';
    if (r.status === 'wait' && r.wait_on) { try { why = (await waitWhy(env, r.id, parseWo(r.wait_on), locks)) || '막힘이 풀렸어요. 곧 다시 시작합니다'; } catch (e) {} }
    inbox.push({ decide: dj, answer: r.answer || '', answer_note: r.answer_note || '', answer_ts: r.answer_ts || null, q: qpos[r.id] || 0, id: r.id, ts: r.ts, text: r.text || '', status: r.status, status_label: INBOX_STATUS[r.status] || r.status, pc: r.pc ? (PC_LABEL[r.pc] || r.pc) : '', team: r.pc ? t : '', team_label: r.pc ? teamLabel(t) : '', wait_why: why, taken_ts: r.taken_ts, done_ts: r.done_ts, result: r.result || '', test: !!r.test, stopped: isStopped(r, ctls[t]), steps: stepsOf(r.steps), att: attOf(r.att) });
  }
  const chat = await chatRows(env, null);
  const hr = await env.DB.prepare("SELECT k, v, ts, pc FROM agent_tasks WHERE k LIKE 'hb-%' OR k LIKE 'thb-%' OR k LIKE 'tsb-%' OR k LIKE 'busy-%' OR k LIKE 'tphoto-%' OR k LIKE 'tvideo-%'").all();
  /* 사장님 팀 사진이 바뀌면 화면이 다시 받게 사진 번호 묶음을 같이 보낸다(지시 #50) */
  const tp = ((hr && hr.results) || []).filter(function (r) { return r.k.indexOf('tphoto-') === 0; }).map(function (r) { return r.k.slice(7) + ':' + r.v; }).sort().join(',');
  const hrs = (hr && hr.results) || [];
  /* [137] 팀 영상 묶음(팀:파일번호) — 바뀌면 화면이 영상 주소를 다시 받는다 */
  const tv = hrs.filter(function (r) { return r.k.indexOf('tvideo-') === 0; }).map(function (r) { let id = ''; try { id = JSON.parse(r.v).id; } catch (e) {} return r.k.slice(7) + ':' + id; }).sort().join(',');
  /* 바쁨 신호: 팀 → 컴퓨터 → 시각. 'busy-<pc>' 는 본부1팀, 'busy-<pc>-<팀>' 은 그 팀 */
  const busyBy = {}, busyPc = {};
  hrs.forEach(function (r) {
    if (r.k.indexOf('busy-') !== 0 || r.v !== '1' || now - r.ts >= BUSY_MS) return;
    const rest = r.k.slice(5), i = rest.indexOf('-'), t = i < 0 ? 'bonbu1' : rest.slice(i + 1);
    if (!TEAMS[t]) return;
    (busyBy[t] = busyBy[t] || {})[r.pc] = r.ts; busyPc[r.pc] = r.ts;
  });
  const online = hrs.filter(function (r) { return r.k.indexOf('hb-') === 0; }).map(function (r) { return { pc: PC_LABEL[r.pc] || r.pc, ts: r.ts, on: now - r.ts < ONLINE_MS || !!busyPc[r.pc] }; });
  let HVS = null;
  const B3 = await b3Live(env, now);
  for (const t of Object.keys(TEAMS)) {
    const tc = cards.find(function (c) { return c.agent === TEAMS[t].card; });
    if (!tc || (t === 'bonbu3' && !B3)) continue;
    if (t === 'bonbu3') tc.label = TEAMS[t].label;
    const th = hrs.find(function (r) { return r.k === 'thb-' + t; }), bp = busyBy[t] || {};
    /* 켜짐: 그 팀 채널 신호(thb-팀)가 1분 안에 왔거나 도구를 쓰는 중 */
    tc.hb = th ? th.ts : null;
    tc.online = !!(th && now - th.ts < ONLINE_MS) || Object.keys(bp).length > 0;
    /* [154] 어느 컴퓨터에서 켜져 있는지, 다른 컴퓨터가 대기 중인지(한 번에 한 곳만) */
    tc.on_pc = SINGLE_PC_TEAMS.indexOf(t) >= 0 && th && now - th.ts < ONLINE_MS ? PC_LABEL[th.pc] || th.pc : '';
    tc.sb = SINGLE_PC_TEAMS.indexOf(t) >= 0 ? standbyPcs(hrs, t, tc.on_pc ? th.pc : '', now) : [];
    /* 기록상 끝났어도 도구를 쓰고 있으면 일하는 중 */
    Object.keys(bp).forEach(function (p) {
      const lab = PC_LABEL[p] || p;
      if (!tc.works.some(function (x) { return x.pc === lab; })) tc.works.push({ title: tc.title || '작업 중', since: bp[p], pc: lab });
    });
    if (tc.works.length && !tc.working) { tc.working = true; tc.since = tc.works[0].since; }
    /* [126] 팀 조종: 멈춤·일시정지 상태, 마지막 활동, 스스로 살펴보는 중·도움 필요([252]). [128] 잠근 곳 */
    tc.team = t; tc.team_label = TEAMS[t].label;
    tc.locks = locks.filter(function (l) { return l.team === t; }).map(function (l) { return { kind: l.kind, label: l.label || l.k.replace(/^repo:/, ''), inbox_id: l.inbox_id, pc: l.pc, exp: l.exp }; });
    try {
      const act = await teamAct(env, t);
      tc.ctl = ctls[t] || await ctlGet(env, t);
      tc.last_act = act.last; tc.open_n = act.open;
      /* [252] stall = 스스로 해도 안 됨(빨강), heal_text = 스스로 살펴보는 중(회색), ceo_wait = 대표님을 기다리는 일(회색) */
      const hv = (HVS = HVS || await healViews(env)).filter(function (h) { return h.team === t; }), hf = hv.find(function (h) { return h.phase === 'fail'; });
      tc.stall = !!(hf && act.open); tc.heal_text = !hf && hv[0] && act.open ? hv[0].text : '';
      tc.ceo_wait = (await ceoHolds(env, t)).map(function (h) { return { id: h.id, what: h.what, todo: h.todo, ts: h.ts }; });
      tc.stopped_n = (await stoppedRows(env, tc.ctl, t)).length;
    } catch (e) {}
    /* [133] 단계 표시: 이 팀이 맡은 안 끝난 지시 중 단계 정보가 있는 것(최근 3건) */
    try {
      const pr = await env.DB.prepare("SELECT id, text, steps FROM agent_inbox WHERE steps IS NOT NULL AND status IN ('doing', 'taken', 'wait', 'answered') AND COALESCE(team, 'bonbu1') = ?1 ORDER BY id DESC LIMIT 3").bind(t).all();
      tc.prog = ((pr && pr.results) || []).map(function (x) { const st = stepsOf(x.steps); return st ? Object.assign({ id: x.id, text: cut(first(x.text), 60) }, st) : null; }).filter(Boolean);
    } catch (e) { tc.prog = []; }
  }
  /* [127] 비서실장 세션 켜짐(2초마다 오는 신호) */
  const secCard = B3 ? null : cards.find(function (c) { return c.agent === 'secretary'; });
  if (secCard) { try { const hb = await secLastHb(env); secCard.online = now - hb < SEC_ON_MS; secCard.hb = hb || null; } catch (e) {} }
  /* [133] 작업목록 결정에 이미 들어간 답(화면 버튼·비서실장 대신 기록 모두) — 휴대폰·PC 어디서나 "답함"으로 */
  const dtAns = await taskAnswers(env, tasksTs);
  /* [132] 한 목록 스위치·목록 판 번호(화면 [132-4] 가 쓴다) */
  let itemsFlag = 0, lv = 0; try { itemsFlag = (await itemsOn(env)) ? 1 : 0; lv = await lvGet(env); } catch (e) {}
  const out = { ok: true, ver: PAGE_VER, tp: tp, tv: tv, now: now, online: online, cards: cards, tasks: tasks, tasks_ts: tasksTs, tasks_pc: tasksPc, log: log, inbox: inbox, chat: chat, locks: locks, dt_ans: dtAns, items: itemsFlag, lv: lv, b3: B3 ? 1 : 0 };
  /* [222] 대표님이 직접 할 일: 남은 것(중요 먼저) + 최근 3일 끝낸 것 */
  try { const co = await ceoGet(env); out.ceo = ceoParts(co.rows); if (co.err) out.ceo_err = 1; } catch (e) { out.ceo = { open: [], go: [], later: [], done: [], skipped: [] }; out.ceo_err = 1; } /* [188] ceo_err = 못 읽음(정말 빈 목록과 구별) */
  /* 2026-12-20 [169] 대표님이 고른 팀 목소리(화면 팀 카드 인사가 쓴다) */
  out.tts_pick = await ttsPickGet(env);
  out.gtts = await gttsUse(env, now); /* [229] 이번 달 구글 목소리로 읽은 글자 수 */
  /* [165] 팀별 사용량(두 컴퓨터 합). 아직 아무 컴퓨터도 안 올렸으면 응답에 usage 가 없다 */
  try {
    const ur = await env.DB.prepare("SELECT k, v, ts, pc FROM agent_tasks WHERE k IN ('usage-home', 'usage-office')").all();
    const ul = ((ur && ur.results) || []).map(function (r) { let v = null; try { v = JSON.parse(r.v); } catch (e) {} return v && v.rows && Array.isArray(v.days) ? { pc: r.pc, ts: r.ts, v: v } : null; }).filter(Boolean);
    if (ul.length) out.usage = usageSum(ul, now);
  } catch (e) {}
  /* [132-4] 스위치가 켜져 있으면 한 목록(화면이 지시와 보고·할 일 칸·업무처리 결정 대신 이것으로 그린다). 꺼져 있으면 응답에 list 가 없다 */
  if (itemsFlag) {
    try { out.list = await itemsList(env, now, locks); } catch (e) { out.list_err = 1; }
  }
  return out;
}

/* 라우터: 처리했으면 Response, 아니면 null */
/* ===== [137] 팀 카드 영상·목소리 ===== */
function hexOf(buf) { return Array.from(new Uint8Array(buf)).map(function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); }
async function tvSig(env, id) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode('tv|' + String((env && env.DASH_PW) || '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hexOf(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode('tv:' + id))).slice(0, 32);
}
async function tvResp(request, env, id) {
  const H = { 'X-Robots-Tag': 'noindex, nofollow' };
  if (!env.DASH_PW || !env.DB || !id) return new Response('not found', { status: 404, headers: Object.assign({ 'Cache-Control': 'no-store' }, H) });
  const t = new URL(request.url).searchParams.get('t') || '';
  if (!same(t, await tvSig(env, id))) return new Response('forbidden', { status: 403, headers: Object.assign({ 'Cache-Control': 'no-store' }, H) });
  /* 풀린 바이트는 서버 캐시에도 둔다(D1 을 매번 읽지 않게). 캐시 열쇠는 서명 뒤 안쪽 주소라 밖에서 바로 못 꺼낸다 */
  const ck = new Request(new URL(request.url).origin + '/__tv-cache/' + id + '-' + t);
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  let bin = null;
  if (cache) { const hit = await cache.match(ck).catch(function () { return null; }); if (hit) bin = new Uint8Array(await hit.arrayBuffer()); }
  if (!bin) {
    const f = await env.DB.prepare('SELECT mime, data FROM agent_file WHERE id = ?1').bind(id).first();
    if (!f || f.mime !== 'video/mp4') return new Response('not found', { status: 404, headers: Object.assign({ 'Cache-Control': 'no-store' }, H) });
    const s = atob(f.data); bin = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) bin[i] = s.charCodeAt(i);
    if (cache) await cache.put(ck, new Response(bin, { headers: { 'Content-Type': 'video/mp4', 'Cache-Control': 'public, max-age=2592000' } })).catch(function () {});
  }
  /* [137 보정] 크롬은 확인표(ETag·Last-Modified)가 없는 구간 응답(206)을 캐시에 넣지 않아 열 때마다 다시 받았다 → 파일 번호로 고정 확인표 */
  const etag = '"tv-' + id + '"';
  const n = bin.length, base = Object.assign({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=31536000, immutable', 'ETag': etag, 'Last-Modified': 'Thu, 01 Jan 2026 00:00:00 GMT' }, H);
  if ((request.headers.get('If-None-Match') || '').indexOf(etag) >= 0) return new Response(null, { status: 304, headers: base });
  const ir = request.headers.get('If-Range');
  const rg = ir && ir !== etag && ir !== base['Last-Modified'] ? null : request.headers.get('Range');  /* 판이 다르면 구간 말고 전체 */
  if (rg) {
    const m = rg.match(/^bytes=(\d*)-(\d*)$/);
    let a = m && m[1] !== '' ? Number(m[1]) : null, z = m && m[2] !== '' ? Number(m[2]) : null;
    if (m && a == null && z != null) { a = Math.max(0, n - z); z = n - 1; }
    if (m && a != null && (z == null || z >= n)) z = n - 1;
    if (!m || a == null || a > z || a >= n) return new Response(null, { status: 416, headers: Object.assign({ 'Content-Range': 'bytes */' + n }, base) });
    const part = bin.slice(a, z + 1);
    return new Response(request.method === 'HEAD' ? null : part, { status: 206, headers: Object.assign({ 'Content-Range': 'bytes ' + a + '-' + z + '/' + n, 'Content-Length': String(part.length) }, base) });
  }
  return new Response(request.method === 'HEAD' ? null : bin, { headers: Object.assign({ 'Content-Length': String(n) }, base) });
}
function ttsEsc(s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;'); }
/* 2026-12-21 [182] 강제 0.25초 쉼 없앰. 한국어 목소리는 원래 문장마다 0.9초 넘게 쉬어 또박또박 들리므로 문장 사이 0.35초·쉼표 0.12초로 고정.
   다국어 목소리는 한국어로 고정(lang, 원래 쉼이 0.4~0.5초라 고정 안 함). 빠르기·높낮이가 둘 다 0% 면 prosody 생략 */
export function ttsSsml(text, vo) {
  vo = vo || ttsVoice('main');
  let b = ttsEsc(text);
  if (vo.r !== '+0%' || vo.p !== '+0%') b = '<prosody rate="' + vo.r + '" pitch="' + vo.p + '">' + b + '</prosody>';
  if (/Multilingual/.test(vo.v)) b = '<lang xml:lang="ko-KR">' + b + '</lang>';
  const sil = /^ko-KR-/.test(vo.v) ? '<mstts:silence type="Sentenceboundary-exact" value="350ms"/><mstts:silence type="Comma-exact" value="120ms"/>' : '';
  return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts" xml:lang="ko-KR"><voice name="' + vo.v + '">' + sil + b + '</voice></speak>';
}
function ttsNo(why) { return J({ ok: false, fallback: true, error: why }); }
/* 화면 글 → mp3 응답. 같은 글은 서버 캐시(30일)로 다시 부르지 않는다. 키(AZURE_TTS_KEY)는 본부팀이 시크릿으로 등록 */
/* [209] 구글 Chirp 3 HD 합성 → mp3 바이트(실패면 null, 6초 넘어 끊었으면 'late' — 구글은 읽었을 수 있어 글자 수에 넣는다 [229]). 높낮이는 안 보냄(이 목소리는 높낮이 조절을 안 받음), 빠르기만 */
async function gttsCall(env, text, vo) {
  const m = String(vo.r || '+0%').match(/^([+-]?)(\d+)%$/), rate = m ? 1 + (m[1] === '-' ? -1 : 1) * Number(m[2]) / 100 : 1;
  const ac = new AbortController(), tm = setTimeout(function () { ac.abort(); }, 6000);  /* 늦으면 6초에 끊고 마이크로소프트로 */
  try {
    const r = await fetch('https://texttospeech.googleapis.com/v1/text:synthesize', { method: 'POST', signal: ac.signal,
      headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': env.GOOGLE_TTS_KEY },
      body: JSON.stringify({ input: { text: text }, voice: { languageCode: 'ko-KR', name: vo.v }, audioConfig: { audioEncoding: 'MP3', speakingRate: rate } }) });
    if (!r.ok) return null;
    const j = await r.json();
    const s = atob(String((j && j.audioContent) || ''));
    if (s.length < 1000) return null;
    const out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out.buffer;
  } catch (e) { return ac.signal.aborted ? 'late' : null; } finally { clearTimeout(tm); }
}
/* [209] 구글 실패 때 쓰는 마이크로소프트 합성(연타 막기·캐시 없이 한 번) */
async function ttsAzure(env, text, vo) {
  const region = String(env.AZURE_TTS_REGION || 'koreacentral').replace(/[^a-z0-9]/g, '');
  try {
    const r = await fetch('https://' + region + '.tts.speech.microsoft.com/cognitiveservices/v1', { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_TTS_KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'company-tts' }, body: ttsSsml(text, vo) });
    if (!r.ok) return null;
    const buf = await r.arrayBuffer();
    return buf.byteLength < 1000 ? null : buf;
  } catch (e) { return null; }
}
export async function ttsResp(env, text0, origin, who, vo0) {
  /* 2026-12-20 [169] 목소리 순서: 시험 듣기(vo0, 값 검사 통과한 것) → 대표님이 고른 값(tts-pick) → 기본값 */
  const wk = String(who || '');
  let vo = ttsVoOk(vo0);
  if (!vo && env && env.DB) { const pk = await ttsPickGet(env); if (Object.prototype.hasOwnProperty.call(pk, wk)) vo = pk[wk]; }
  if (!vo) vo = ttsVoice(wk);
  if (!ttsVoOk(vo0) && Object.prototype.hasOwnProperty.call(TTS_RATE, wk)) vo = { v: vo.v, r: TTS_RATE[wk], p: vo.p };  /* [169] 3차: 빠르기는 팀 값 */
  const text = String(text0 == null ? '' : text0).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return J({ ok: false, error: '읽을 글이 없습니다' });
  if (text.length > TTS_MAX) return J({ ok: false, error: TTS_MAX + '자까지 읽을 수 있습니다' });
  /* [209] 구글 목소리: 키가 있고 이번 달 상한 아래면 구글, 아니면(또는 구글 실패 시) 그 팀 마이크로소프트 첫 후보로 */
  const isG = TTS_G_VOICES.indexOf(vo.v) >= 0;
  const azFb = function () { const t = Object.prototype.hasOwnProperty.call(TTS_CANDS_AZ, wk) ? wk : 'main', c = TTS_CANDS_AZ[t][0]; return { v: c.v, r: vo.r, p: c.p }; };
  let useG = false, gMonth = '';
  if (isG) {
    gMonth = gttsKey(Date.now());
    if (env.GOOGLE_TTS_KEY && env.DB) {
      const u = await env.DB.prepare('SELECT v FROM agent_tasks WHERE k = ?1').bind(gMonth).first().catch(function () { return { v: GTTS_MONTH_MAX }; });  /* [229] 못 읽으면 다 쓴 것으로 보고 예전 목소리로(요금이 나가지 않는 쪽) */
      useG = (Number(u && u.v) || 0) + text.length <= GTTS_MONTH_MAX;
    }
    if (!useG) vo = azFb();
  }
  if (!useG && !env.AZURE_TTS_KEY) return ttsNo('nokey');
  const hd = { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };
  /* [182] 열쇠 앞 'tts2|' = 읽기 방식 판 번호(쉼·lang 이 바뀌어 같은 목소리도 옛 캐시 30일을 안 쓰게). 읽기 방식을 또 바꾸면 올린다 */
  const ck = new Request(origin + '/__tts-cache/' + hexOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode((useG ? 'gtts1|' : 'tts2|') + vo.v + '|' + vo.r + '|' + vo.p + '|' + text))));
  const cache = typeof caches !== 'undefined' && caches.default ? caches.default : null;
  if (cache) { const hit = await cache.match(ck).catch(function () { return null; }); if (hit) return new Response(hit.body, { headers: Object.assign({ 'X-Tts': 'cache' }, hd) }); }
  /* 연타 막기: 최근 60초 부른 시각을 D1 한 칸에 둔다 */
  const now = Date.now();
  const rl = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'tts-rl'").first();
  let ts = []; try { ts = JSON.parse((rl && rl.v) || '[]').filter(function (x) { return now - x < TTS_RL_MS; }); } catch (e) { ts = []; }
  if (ts.length >= TTS_RL_N) return ttsNo('busy');
  ts.push(now);
  await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('tts-rl', ?1, ?2, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind(JSON.stringify(ts), now).run();
  if (useG) {
    const gb = await gttsCall(env, text, vo);
    if (gb) {
      try { await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES (?1, ?2, ?3, '', 0) ON CONFLICT(k) DO UPDATE SET v = CAST(CAST(agent_tasks.v AS INTEGER) + CAST(?4 AS INTEGER) AS TEXT), ts = excluded.ts").bind(gMonth, String(text.length), now, text.length).run(); } catch (e) {}
    }
    if (gb && gb !== 'late') {
      if (cache) await cache.put(ck, new Response(gb, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=2592000' } })).catch(function () {});
      return new Response(gb, { headers: Object.assign({ 'X-Tts': 'google' }, hd) });
    }
    /* 구글 실패 → 마이크로소프트로(캐시 열쇠는 구글 것이라 이 응답은 캐시에 안 넣음) */
    if (!env.AZURE_TTS_KEY) return ttsNo('google');
    vo = azFb();
    const az = await ttsAzure(env, text, vo);
    return az ? new Response(az, { headers: Object.assign({ 'X-Tts': 'azure-fallback' }, hd) }) : ttsNo('google');
  }
  const region = String(env.AZURE_TTS_REGION || 'koreacentral').replace(/[^a-z0-9]/g, '');
  let r = null;
  try {
    r = await fetch('https://' + region + '.tts.speech.microsoft.com/cognitiveservices/v1', { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_TTS_KEY, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'company-tts' }, body: ttsSsml(text, vo) });
  } catch (e) { return ttsNo('fetch'); }
  if (!r || !r.ok) return ttsNo('azure ' + (r ? r.status : 0));
  const buf = await r.arrayBuffer();
  if (buf.byteLength < 1000) return ttsNo('empty');
  if (cache) await cache.put(ck, new Response(buf, { headers: { 'Content-Type': 'audio/mpeg', 'Cache-Control': 'public, max-age=2592000' } })).catch(function () {});
  return new Response(buf, { headers: Object.assign({ 'X-Tts': 'azure' }, hd) });
}
/* ===================== [225] claude.ai 채팅 연결 입구 도우미 ===================== */
/* 비서실장이 바꾸는 일(멈춤·순서·다시 시작)을 하려는 때, claude.ai 채팅에서 온 말을 처리 중이거나 막 처리했으면 막는다
   (답해서 done 이 돼도 유지 — 검수 [225] 재검수. 그동안 화면·텔레그램 말로 시킨 바꾸는 일도 15분 막힘: 화면 버튼은 그대로 됨) */
async function secChatOnly(env, now) {
  try {
    if (!(await secEnsure(env))) return false;
    /* 채팅 말을 처리 중(taken)이거나 가져간 지 15분 안이면 막는다(늦게 가져가도 가져간 때부터 셈). 오류면 막는 쪽으로 */
    const r = await env.DB.prepare("SELECT 1 AS hit FROM agent_sec WHERE src = 'chat' AND (status = 'taken' OR COALESCE(taken_ts, ts) > ?1) LIMIT 1").bind(now - 15 * 60000).first();
    return !!r;
  } catch (e) { return true; }
}
const LINK_TAG = '[채팅에서 넣음] ';
const LINK_PW_MAX = 5, LINK_PW_WIN = 15 * 60000, LINK_PW_LOCK = 30 * 60000;
/* 전화번호·메일 가리기: 010-1234-5678 → 010-****-5678, 01012345678 → 010****5678, 메일 → a***@도메인 */
function linkMask(s) {
  /* ① 모양이 바른 번호를 하나씩 먼저(가운데 자리 가림) ② 남은 0·+82·0082 로 시작하는 숫자 묶음(9자리 넘으면)은 앞 3·끝 4자리만 남김.
     구분은 -·–·—·.·띄어쓰기·가운뎃점·빗금·물결, 시각(01:05) 바로 뒤 숫자·날짜(2026-12-23)가 든 묶음은 건드리지 않는다 */
  return String(s)
    .replace(/(?<!\d)(?<!\d:)((?:(?:\+|00)?\s*82[-–—.\s·/~]*\(?0?\)?[-–—.\s·/~]*|\(?0)\d{1,3}?\)?[-–—.\s·/~]*)(\d{3,4})([-–—.\s·/~]*)(\d{4})(?!\d)/g, function (m, p, mid, sep, last) { return p + '*'.repeat(mid.length) + sep + last; })
    .replace(/(?<!\d)(?<!\d:)(?:(?:\+|00)?\s*82|\(?0)[\d\s().\-–—]{6,24}\d(?!\d)/g, function (m) {
      if (/\d{4}-\d{2}-\d{2}/.test(m)) return m;
      const d = m.replace(/\D/g, '').length;
      if (d < 9) return m;
      let seen = 0;
      return m.replace(/\d/g, function (c) { seen++; return seen <= 3 || seen > d - 4 ? c : '*'; });
    })
    .replace(/([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]*@([A-Za-z0-9.-]+\.[A-Za-z]{2,})/g, '$1***@$2');
}
function linkMaskDeep(v) {
  if (typeof v === 'string') return linkMask(v);
  if (Array.isArray(v)) return v.map(linkMaskDeep);
  if (v && typeof v === 'object') { const o = {}; Object.keys(v).forEach(function (k) { o[k] = linkMaskDeep(v[k]); }); return o; }
  return v;
}
async function linkPwCheck(env, pw) {
  const now = Date.now();
  const r0 = await env.DB.prepare("SELECT v FROM agent_tasks WHERE k = 'link-pw'").first();
  let lock = 0; if (r0 && r0.v) { try { lock = Number(JSON.parse(r0.v).lock) || 0; } catch (e) {} }
  if (lock && now < lock) return { ok: false, locked: true, error: '비밀번호를 여러 번 틀려 ' + Math.ceil((lock - now) / 60000) + '분 동안 잠겼어요' };
  /* 비교하기 전에 횟수부터 한 문장으로 올린다(동시에 여러 번 보내도 창 안에서 LINK_PW_MAX 번까지만 비교) */
  const r = await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('link-pw', json_object('n', 1, 'since', ?1, 'lock', 0), ?1, '', 0) " +
    "ON CONFLICT(k) DO UPDATE SET v = CASE WHEN ?1 - COALESCE(json_extract(agent_tasks.v, '$.since'), 0) > ?2 THEN json_object('n', 1, 'since', ?1, 'lock', 0) " +
    "ELSE json_set(agent_tasks.v, '$.n', COALESCE(json_extract(agent_tasks.v, '$.n'), 0) + 1) END, ts = ?1 RETURNING json_extract(v, '$.n') AS n").bind(now, LINK_PW_WIN).first();
  const n = Number(r && r.n) || 1;
  const setLock = async function () {
    await env.DB.prepare("UPDATE agent_tasks SET v = json_set(v, '$.lock', ?1) WHERE k = 'link-pw'").bind(now + LINK_PW_LOCK).run();
    if (n === LINK_PW_MAX) { try { await tgText(env, '⚠️ claude.ai 채팅 연결: 비밀번호가 ' + n + '번 틀려 30분 잠갔어요. 대표님이 아니라면 대시보드 비밀번호를 바꿔 주세요.'); } catch (e) {} }
  };
  if (n > LINK_PW_MAX) { await setLock(); return { ok: false, locked: true, error: '비밀번호를 여러 번 틀려 30분 동안 잠겼어요' }; }
  const pwd = (env && env.DASH_PW) || '';
  if (pwd && typeof pw === 'string' && pw && same(pw, pwd)) {
    await env.DB.prepare("UPDATE agent_tasks SET v = json_object('n', 0, 'since', 0, 'lock', 0), ts = ?1 WHERE k = 'link-pw'").bind(now).run();
    return { ok: true };
  }
  if (n >= LINK_PW_MAX) await setLock();
  return { ok: false, error: '비밀번호가 맞지 않아요' };
}
async function linkOp(env, b) {
  b = b || {};
  if (!env.DB) return { ok: false, error: 'no DB' };
  const op = String(b.op || ''), now = Date.now();
  if (op === 'pw') return await linkPwCheck(env, b.pw);
  try { await hbPut(env, 'link-seen', '', now); } catch (e) {} /* [226] 채팅 연결이 실제로 쓰인 시각 — 비서실장이 이미 연결된 것을 또 하라고 하지 않게 */
  if (op === 'notify') { /* 새 연결이 끝났을 때 텔레그램 한 줄(글은 서버가 정함) */ try { await tgText(env, '🔗 claude.ai 채팅이 나의 회사에 새로 연결됐어요(' + kstDay(now) + ' ' + new Date(now + 9 * 3600000).toISOString().slice(11, 16) + '). 대표님이 한 게 아니면 대시보드 비밀번호를 바꿔 주세요.'); } catch (e) {} return { ok: true }; }
  /* ── 읽기 ── */
  if (op === 'tasks') {
    const d = await agentsData(env);
    const st = String(b.status || '');
    let list = (d.list || []).filter(function (x) { return !x.test; });
    if (st) list = list.filter(function (x) { return x.k === st; });
    return linkMaskDeep({ ok: true, items: list.slice(0, 120).map(function (x) { return { no: x.id, title: x.title, state: x.label, k: x.k, team: x.team_label, owner: x.owner_label, turn: x.q || null, later: !!x.later, start: x.start, result: x.result, why: x.why, steps: x.steps, body: (x.body || '').slice(0, 600), answer: x.answer || '', ts: x.ts, done_ts: x.done_ts }; }) });
  }
  if (op === 'teams') {
    const d = await agentsData(env);
    const ctl = {}; for (const t of Object.keys(TEAMS)) { if (t === 'bonbu3' && !d.b3) continue; try { ctl[t] = await ctlGet(env, t); } catch (e) {} }
    return linkMaskDeep({ ok: true, cards: (d.cards || []).map(function (c) { return { team: c.label, working: !!c.working, doing: c.title, last_result: c.result, since: c.since, last_ts: c.last_ts, pc: c.pc, progress: c.prog || null }; }), online: d.online || null, ctl: ctl });
  }
  if (op === 'reports') {
    const rows = (await chatRows(env, num(b.after))).filter(function (x) { return !x.test; });
    const no = num(b.no);
    const sel = (no ? rows.filter(function (x) { return x.inbox_id === no; }) : rows).slice(-Math.min(100, num(b.limit) || 40));
    return linkMaskDeep({ ok: true, reports: sel.map(function (x) { return { id: x.id, ts: x.ts, who: x.who, no: x.inbox_id, text: x.text, pc: x.pc }; }) });
  }
  if (op === 'decisions') {
    const list = (await decisionList(env)).filter(function (x) { return !x.test && !x.answered; });
    const out = [];
    for (const x of list) {
      let what = [], opts = x.options || [];
      if (x.kind === 'i') { const r = await env.DB.prepare('SELECT decide_json FROM agent_inbox WHERE id = ?1').bind(x.id).first(); try { const dj = JSON.parse((r && r.decide_json) || '{}'); what = dj.what || []; opts = (dj.options || []).map(function (o) { return { key: o.key, title: o.title, desc: o.desc || '', rec: !!o.rec }; }); } catch (e) {} }
      out.push({ no: x.id || x.n, target: x.target, title: x.title, what: what, options: opts, note: '시안 사진은 나의 회사 화면에서 보세요' });
    }
    return linkMaskDeep({ ok: true, decisions: out });
  }
  if (op === 'secretary') {
    if (!(await secEnsure(env))) return { ok: true, rows: [] };
    const rs = await env.DB.prepare('SELECT * FROM (SELECT id, ts, src, text, status, answer, answer_ts, team FROM agent_sec WHERE ts > ?1 AND COALESCE(test, 0) = 0 ORDER BY id DESC LIMIT 30) ORDER BY id').bind(now - 7 * 86400000).all();
    return linkMaskDeep({ ok: true, online: await secOnline(env, now), rows: ((rs && rs.results) || []).map(function (x) { return { id: x.id, ts: x.ts, from: x.src === 'tg' ? '텔레그램' : x.src === 'chat' ? '채팅' : x.src === 'app' ? '앱' : '화면', said: x.text, state: x.status, answer: x.answer || '', answer_ts: x.answer_ts, answered_by: x.team && TEAMS[x.team] ? teamLabel(x.team) : '' }; }) });
  }
  if (op === 'numbers') {
    if (!SEC_STATS) return { ok: false, error: '숫자 조회를 아직 못 합니다' };
    return linkMaskDeep(Object.assign({ ok: true }, await SEC_STATS(env)));
  }
  /* ── 쓰기 ── */
  if (op === 'add') {
    let text = askNorm(b.text);
    if (!text) return { ok: false, error: '지시가 비어 있습니다' };
    text = LINK_TAG + text;
    if (text.length > INBOX_MAX_TEXT) return { ok: false, error: '지시는 ' + (INBOX_MAX_TEXT - LINK_TAG.length) + '자까지예요' };
    const dup = await env.DB.prepare('SELECT id FROM agent_inbox WHERE text = ?1 AND ts > ?2 LIMIT 1').bind(text, now - 600000).first();
    if (dup) return { ok: true, id: dup.id, dup: true, note: '10분 안에 같은 지시가 이미 들어가 있어 한 번만 넣었어요' };
    const r = await inboxInsert(env, text, 0);
    if (r.ok && r.id) { try { await chatAdd(env, 'me', r.id, text, '', 0); } catch (e) {} }
    return r.ok ? { ok: true, id: r.id } : r;
  }
  if (op === 'move') {
    const r = await inboxMove(env, b.id, String(b.where || ''));
    if (r && r.ok && r.moved) { try { await chatAdd(env, 'me', num(b.id), LINK_TAG + '순서 바꿈: ' + ({ top: '맨 위로', up: '한 칸 위로', down: '한 칸 아래로' }[String(b.where)] || '') + ' (지금 ' + r.pos + '번째)', '', 0); } catch (e) {} }
    return r;
  }
  if (op === 'stop') {
    const team = String(b.team || '');
    if (!Object.prototype.hasOwnProperty.call(TEAMS, team)) return { ok: false, error: '멈출 팀은 본부1팀(bonbu1)·본부2팀(bonbu2)·본부3팀(bonbu3)만 됩니다' };
    if (team === 'bonbu3' && !(await env.DB.prepare("SELECT 1 x FROM agent_tasks WHERE k = 'thb-bonbu3'").first())) return { ok: false, error: '본부3팀은 아직 켜진 적이 없습니다' };
    const r = await ctlSet(env, team, 'stop', 'me');
    try { await chatAdd(env, 'me', null, LINK_TAG + (TEAMS[team].label || team) + ' 즉시 멈춤', '', 0); } catch (e) {}
    return { ok: !!r.ok, team: team, stopped: r.stopped == null ? null : r.stopped, error: r.error };
  }
  if (op === 'answer') {
    const id = num(b.id), note0 = cleanLines(b.note, ANS_NOTE_MAX - LINK_TAG.length, 80);
    const cur = id ? await env.DB.prepare('SELECT status, decide_json, answer FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
    if (!cur || cur.status !== 'decide') return { ok: false, error: '결정을 기다리는 지시가 아닙니다' };
    let keys = []; try { keys = (JSON.parse(cur.decide_json || '{}').options || []).map(function (o) { return o.key; }); } catch (e) {}
    let choice = String(b.choice || '');
    if (choice === '의견') choice = '';
    if (!choice && !note0) return { ok: false, error: '의견을 적어 주세요' };
    if (choice && choice !== '보류' && keys.indexOf(choice) < 0) return { ok: false, error: '선택지가 맞지 않습니다(있는 선택지: ' + keys.join('·') + ')' };
    if (!choice) choice = '의견';
    const note = LINK_TAG + note0;
    const r = (await itemSet(env, id, 'answered', 'web', { from: ['decide'], set: { answer: choice, answer_note: note, answer_ts: now, answer_sent: 0 } })).row;
    if (!r) return { ok: false, error: '이미 답했습니다' };
    await chatAdd(env, 'me', id, LINK_TAG + '결정: ' + ansSaid(choice) + (note0 ? ' — ' + (note0.length > 400 ? note0.slice(0, 399) + '…' : note0) : ''), '', 0);
    return { ok: true, id: id, choice: choice };
  }
  if (op === 'sec') {
    const text = askNorm(b.text);
    if (!text) return { ok: false, error: '할 말을 적어 주세요' };
    if (text.length > SEC_MAX_TEXT) return { ok: false, error: SEC_MAX_TEXT + '자까지 보낼 수 있습니다' };
    /* 출처 'chat' — 비서실장은 대답만 하고, 버튼을 대신 누르는 권한(secAuth: web·tg 만)은 없다 */
    const r = await secAdd(env, 'chat', text, null, 0);
    return r.ok ? { ok: true, id: r.id, online: !!r.online } : r;
  }
  return { ok: false, error: '허용되지 않은 동작입니다' };
}
export async function agentsRoute(request, env, path) {
  if (path === '/api/agentlog' && request.method === 'POST') {
    try { return await handleLog(request, env); } catch (e) { return J({ ok: false, error: 'server' }, 500); }
  }
  /* [127] 텔레그램 → 비서실장. 비밀 머리값·대화방이 맞고 "비서실장"으로 시작하는 글만 받는다. 나머지는 200 으로 조용히 넘긴다 */
  if (path === '/api/tg-hook' && request.method === 'POST') {
    try {
      if (!env.TG_TOKEN || !env.TG_CHAT || !env.DB) return J({ ok: true });
      if (!same(request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '', await tgHookSecret(env))) return J({ ok: true });
      const u = await request.json().catch(function () { return {}; });
      const m = u && u.message;
      if (!m || !m.chat || String(m.chat.id) !== String(env.TG_CHAT) || typeof m.text !== 'string') return J({ ok: true });
      /* [281] "비서실장 …"은 계속 받고, "본부3팀 …"·"본부팀 …"으로 시작하는 글과 정해진 말("전부 멈춰", "281 A안으로")도 받는다 */
      const mm = m.text.match(/^\s*비서실장(?:님)?\s*[,.:：!]?\s*([\s\S]*)$/) || m.text.match(/^\s*(본부\s*[1-3]?\s*팀[\s\S]*)$/) || (askCmd(m.text) ? [0, m.text] : null);
      if (!mm) return J({ ok: true });
      let text = askNorm(mm[1]);
      if (!text) text = '(부르기만 함)';
      if (text.length > SEC_MAX_TEXT) text = text.slice(0, SEC_MAX_TEXT);
      await secAdd(env, 'tg', text, num(u.update_id), 0);
      return J({ ok: true });
    } catch (e) { return J({ ok: true }); }
  }
  /* [225] claude.ai 채팅 연결(커넥터) 전용 입구 — 새 워커(allcare-mcp)가 서비스 바인딩으로만 부른다.
     잠금: ① 밖(인터넷)에서 온 요청은 거절(서비스 바인딩 요청에는 CF-Connecting-IP 가 없음) ② 전용 열쇠 LINK_KEY ③ 허용 동작만.
     읽기 6(목록·팀·보고·결정·비서실장 대화·요약 숫자, 전화번호·메일 가림) + 쓰기 5(지시 넣기·순서·멈춤·결정 답·비서실장에게 말) + 로그인 확인(pw).
     그 밖의 동작(빼기·날짜·재시작·파일·코드·배포·DB)은 없다. 채팅에서 넣은 것은 "[채팅에서 넣음]" 표시 */
  if (path === '/dashboard/company/link') {
    if (request.method !== 'POST' || request.headers.get('CF-Connecting-IP') || !env.LINK_KEY || !same(request.headers.get('X-Link-Key') || '', env.LINK_KEY)) return new Response('Not found', { status: 404 });
    try { return J(await linkOp(env, await request.json())); } catch (e) { return J({ ok: false, error: 'server' }, 500); }
  }
  if (path === '/api/agents' && request.method === 'POST') {
    try {
      const b = await request.json();
      const pw = (env && env.DASH_PW) || '';
      if (!pw || !same(b.pw, pw)) return J({ ok: false });
      if (!env.DB) return J({ ok: false, error: 'no DB' });
      /* 지시 보내기: 글자만 받는다(500자). 아직 안 끝난 지시가 20건 넘으면 거절 */
      /* [163] 지시에 붙일 사진 한 장 올리기 — 아직 지시가 없으니 inbox_id = -1 로 두고 번호만 돌려준다(보내기 때 files 로 묶음) */
      if (b.op === 'upimg') {
        const mime = String(b.mime || ''), data = String(b.data || '');
        if (!/^image\/(jpeg|png|webp)$/.test(mime)) return J({ ok: false, error: 'JPG·PNG·WEBP 사진만 올릴 수 있습니다' });
        if (!data || /[^A-Za-z0-9+\/=]/.test(data) || !imgHeadOk(mime, data)) return J({ ok: false, error: '사진 파일이 아닙니다' });
        if (data.length > FILE_MAX_B64) return J({ ok: false, error: '사진이 너무 큽니다(한 장 1.4MB까지)' });
        const now = Date.now();
        const pn = await env.DB.prepare('SELECT COUNT(*) n FROM agent_file WHERE inbox_id = ?1 AND ts > ?2').bind(IMG_PENDING, now - 3600000).first();
        if (pn && pn.n >= IMG_PENDING_HOUR_MAX) return J({ ok: false, error: '사진을 너무 많이 올렸습니다. 잠시 뒤 다시 해 주세요' });
        try { await env.DB.prepare('DELETE FROM agent_file WHERE inbox_id = ?1 AND ts < ?2').bind(IMG_PENDING, now - 86400000).run(); } catch (e) {}
        const r = await env.DB.prepare('INSERT INTO agent_file (ts, inbox_id, mime, data) VALUES (?1, ?2, ?3, ?4) RETURNING id').bind(now, IMG_PENDING, mime, data).first();
        return J(r && r.id ? { ok: true, id: r.id } : { ok: false, error: '사진을 저장하지 못했습니다' });
      }
      if (b.op === 'send') {
        let text = String(b.text == null ? '' : b.text).replace(/[\u0000-\u0008\u000b-\u001f\u007f]+/g, ' ').trim();
        /* [163] 붙인 사진(upimg 로 받은 번호, 4장까지) */
        const files = [];
        (Array.isArray(b.files) ? b.files : []).forEach(function (x) { const id = num(x); if (id && files.indexOf(id) < 0) files.push(id); });
        if (files.length > INBOX_IMG_MAX) return J({ ok: false, error: '사진은 ' + INBOX_IMG_MAX + '장까지 붙일 수 있습니다' });
        const photoOnly = !text && files.length > 0;
        if (photoOnly) text = '(글 없이 사진만 보냄)';
        if (!text) return J({ ok: false, error: '지시가 비어 있습니다' });
        if (text.length > INBOX_MAX_TEXT) return J({ ok: false, error: INBOX_MAX_TEXT + '자까지 보낼 수 있습니다' });
        /* [132-5] 켜진 뒤 버튼 글("[작업목록] [N] … → 지금 진행/나중에/빼기", "[결정] 작업목록 [N] … → X", "[결정] 지시 #N → X")은
           새 항목을 만들지 않고 그 항목 상태를 바꾼다. 번호를 못 찾으면(null) 지금처럼 새 항목. 사진이 붙은 글은 늘 새 지시 */
        if (!files.length) {
          const bt = await itemButton(env, text, 'web', 0);
          if (bt) return J(bt);
        }
        if (files.length) {
          const ph = files.map(function (_, k) { return '?' + (k + 2); }).join(', ');
          const fc = await env.DB.prepare('SELECT COUNT(*) n FROM agent_file WHERE inbox_id = ?1 AND id IN (' + ph + ')').bind(IMG_PENDING, ...files).first();
          if (!fc || fc.n !== files.length) return J({ ok: false, error: '사진을 다시 붙여 주세요(올린 사진을 찾지 못했습니다)' });
        }
        if ((await openCount(env)) >= INBOX_MAX_OPEN) return J({ ok: false, error: '끝나지 않은 지시가 너무 많습니다' });
        let r;
        if (files.length) {
          await ordEnsure(env);
          r = await env.DB.prepare("INSERT INTO agent_inbox (ts, text, status, test, att) VALUES (?1, ?2, 'sent', 0, ?3) RETURNING id").bind(Date.now(), text, JSON.stringify(files)).first();
          if (r && r.id) await env.DB.prepare('UPDATE agent_file SET inbox_id = ?1 WHERE inbox_id = ?2 AND id IN (' + files.map(function (_, k) { return '?' + (k + 3); }).join(', ') + ')').bind(r.id, IMG_PENDING, ...files).run();
        } else r = await env.DB.prepare("INSERT INTO agent_inbox (ts, text, status, test) VALUES (?1, ?2, 'sent', 0) RETURNING id").bind(Date.now(), text).first();
        await lvBump(env);
        if (r) await chatAdd(env, 'me', r.id, photoOnly ? '사진 ' + files.length + '장만 보냄' : text + (files.length ? ' (사진 ' + files.length + '장)' : ''), '', 0);
        return J({ ok: true, id: r && r.id });
      }
      /* 지시 취소: 아직 컴퓨터가 가져가지 않은 '대기'만 취소할 수 있다(2026-12-15 지시 #4) */
      if (b.op === 'cancel') return J(await inboxCancel(env, b.id, 'me'));
      if (b.op === 'chat') return J({ ok: true, chat: await chatRows(env, num(b.after)) });
      /* 안 본 보고 → 봄(지시 #93): 화면에 보였거나 누른 보고 번호들. 지워진 보고의 기록은 가끔 같이 정리 */
      if (b.op === 'seen') {
        const ids = (Array.isArray(b.ids) ? b.ids : []).map(num).filter(Boolean).slice(0, 200);
        if (!ids.length) return J({ ok: true, n: 0 });
        if ((await seenBase(env)) == null) return J({ ok: false, error: '본 기록을 저장하지 못했습니다' });
        const now = Date.now();
        await env.DB.batch(ids.map(function (id) { return env.DB.prepare('INSERT OR IGNORE INTO agent_seen (chat_id, ts) VALUES (?1, ?2)').bind(id, now); }));
        if (Math.random() < 0.02) await env.DB.prepare('DELETE FROM agent_seen WHERE chat_id < (SELECT COALESCE(MIN(id), 0) FROM agent_chat)').run();
        return J({ ok: true, n: ids.length });
      }
      /* 비서실장 브리핑(지시 #86): 누를 때마다 새로 만든다. day(YYYY-MM-DD)를 주면 그날 아침 9시 기준으로 미리 보기(검수용) */
      if (b.op === 'brief') {
        const at = DAY_RE.test(String(b.day || '')) ? Date.parse(b.day + 'T09:00:00+09:00') : Date.now();
        return J({ ok: true, brief: await buildBrief(env, at) });
      }
      /* 비서실장에게 묻기(지시 #94 [123]): 200자까지, 읽기만 하고 아무것도 저장하지 않는다 */
      if (b.op === 'ask') {
        const q = askNorm(b.q);
        if (!q) return J({ ok: false, error: '물을 말을 적어 주세요' });
        if (q.length > ASK_MAX) return J({ ok: false, error: ASK_MAX + '자까지 물을 수 있습니다' });
        return J({ ok: true, q: q, a: await askAnswer(env, q, Date.now()) });
      }
      /* [127] 비서실장에게 말하기(500자) → 비서실장 세션이 가져가 답한다. 꺼져 있으면 바로 기본 답 */
      if (b.op === 'secsend') {
        const text = askNorm(b.text);
        if (!text) return J({ ok: false, error: '할 말을 적어 주세요' });
        if (text.length > SEC_MAX_TEXT) return J({ ok: false, error: SEC_MAX_TEXT + '자까지 보낼 수 있습니다' });
        const r = await secAdd(env, 'web', text, null, 0);
        return J(Object.assign(r, r.ok ? await secChat(env, Date.now()) : {}));
      }
      if (b.op === 'secchat') return J(Object.assign({ ok: true }, await secChat(env, Date.now())));
      /* [126] 팀 즉시 멈춤·일시정지·다시 시작 */
      if (b.op === 'ctl') {
        const team = teamOf(b);
        return J(await ctlSet(env, team, String(b.action || ''), 'me'));
      }
      /* [132-4] 한 목록 버튼(스위치가 켜진 뒤에만) · 옛 번호 찾기 */
      if (b.op === 'item') { const ib = Object.assign({}, b); delete ib._sec; return J(await itemAct(env, ib)); } /* [201] 화면은 비서실장 표시를 못 붙임 */
      if (b.op === 'item-find') { if (!(await itemsOn(env))) return J({ ok: false, error: '한 목록이 아직 꺼져 있습니다' }); return J(await itemFind(env, b.q)); }
      /* [127] 멈춘 지시 다시 시작 */
      if (b.op === 'restart') return J(await inboxRestart(env, b.id, 'me'));
      /* [127] 대기 지시 순서 바꾸기(화면 버튼은 [129]) */
      if (b.op === 'move') return J(await inboxMove(env, b.id, String(b.where || '')));
      /* 팀 카드 사진(로그인 뒤에만): 담당 → 사진 번호 */
      if (b.op === 'tphotos') {
        const r = await env.DB.prepare("SELECT k, v FROM agent_tasks WHERE k LIKE 'tphoto-%'").all();
        const map = {}; ((r && r.results) || []).forEach(function (x) { const id = num(x.v); if (id) map[x.k.slice(7)] = id; });
        return J({ ok: true, map: map });
      }
      /* [137] 팀 영상: 팀 → {id, t(서명)}. 영상은 GET /dashboard/company/tv/<id>.mp4?t= 로 받는다(브라우저 캐시·구간 요청이 되게) */
      if (b.op === 'tvideos') {
        const r = await env.DB.prepare("SELECT k, v FROM agent_tasks WHERE k LIKE 'tvideo-%'").all();
        const map = {};
        for (const x of ((r && r.results) || [])) { let id = null; try { id = num(JSON.parse(x.v).id); } catch (e) {} if (id) map[x.k.slice(7)] = { id: id, t: await tvSig(env, id) }; }
        return J({ ok: true, map: map });
      }
      /* [137] 팀 인사 목소리: 화면이 만든 글(200자까지) → mp3. 키가 없거나 막히면 JSON {fallback:true} → 화면이 브라우저 음성으로 */
      if (b.op === 'tts') return await ttsResp(env, b.text, new URL(request.url).origin, b.a, b.vo);
      /* 2026-12-20 [169] 팀 목소리 고르기: a(팀) + vo{v,r,p} → 'tts-pick' 에 저장. vo 가 null 이면 그 팀은 기본값으로 되돌림 */
      /* [222] 대표님이 직접 할 일 [했어요]·[되돌리기]: 끝내면 보고 채팅에 한 줄(관련 번호로) → 팀이 보고 이어서 함 */
      if (b.op === 'ceo-done' || b.op === 'ceo-undo') return J(await ceoPress(env, b.id, b.op === 'ceo-undo' ? 'undo' : 'done'));
      /* [231] 버튼 3개 + 되돌리기, [232] 무슨 말이에요? */
      if (b.op === 'ceo-act') { if (['done', 'later', 'skip', 'undo', 'yes', 'answer'].indexOf(b.act) < 0) return J({ ok: false, error: '버튼이 맞지 않습니다' }); return J(await ceoPress(env, b.id, b.act, '', b.ans, b.seen)); }
      if (b.op === 'ceo-ask') return J(await ceoAsk(env, b));
      if (b.op === 'tts-pick') {
        const a = String(b.a || '');
        if (!Object.prototype.hasOwnProperty.call(TTS_CANDS, a)) return J({ ok: false, error: '팀이 맞지 않습니다' });
        /* [206] 그 팀 후보에 있는 목소리만 저장(후보가 바뀌기 전 화면에서 누른 값은 거절) */
        const vo = b.vo == null ? null : ttsVoOk(b.vo) && ttsCandOf(a, b.vo);
        if (b.vo != null && !vo) return J({ ok: false, error: '후보가 바뀌었어요. 화면을 새로 열고 다시 골라 주세요' });
        /* [182] 고른 값에 판 표시(g)를 같이 저장. 다른 팀의 옛 값은 지우지 않고 그대로 둔다(읽을 때 ttsPickUse 가 무시) */
        const raw = await ttsPickRaw(env);
        /* [209] 다른 팀이 지금 쓰는 목소리(고른 값 또는 기본값)는 못 고르게 — 대표님 "다 똑같다" */
        if (vo) {
          const pk = ttsPickUse(raw);
          const who = Object.keys(TTS_CANDS).filter(function (t) { return t !== a && ((pk[t] || TTS_CANDS[t][0]).v === vo.v); })[0];
          if (who) return J({ ok: false, error: (TTS_TEAM_KO[who] || '다른 팀') + '이 쓰는 목소리예요. 다른 후보를 골라 주세요' });
        }
        if (vo) raw[a] = { v: vo.v, r: vo.r, p: vo.p, g: TTS_GEN }; else delete raw[a];
        await env.DB.prepare("INSERT INTO agent_tasks (k, v, ts, pc, test) VALUES ('tts-pick', ?1, ?2, '', 0) ON CONFLICT(k) DO UPDATE SET v = excluded.v, ts = excluded.ts").bind(JSON.stringify(raw), Date.now()).run();
        return J({ ok: true, pick: ttsPickUse(raw) });
      }
      /* 결정 시안 사진 한 장(base64) */
      if (b.op === 'file') {
        const f = await env.DB.prepare('SELECT mime, data FROM agent_file WHERE id = ?1').bind(num(b.id)).first();
        return J(f ? { ok: true, mime: f.mime, data: f.data } : { ok: false, error: '사진이 없습니다' });
      }
      /* 결정 답: 선택지 키 또는 '보류' + 메모, [197] 또는 선택지 없이 글만(대표님 의견 '의견') → 채널이 가져가 Claude Code 로 넘긴다 */
      if (b.op === 'answer') {
        const id = num(b.id), note = cleanLines(b.note, ANS_NOTE_MAX, 80);
        const cur = id ? await env.DB.prepare('SELECT status, decide_json, answer FROM agent_inbox WHERE id = ?1').bind(id).first() : null;
        if (!cur || cur.status !== 'decide') return J({ ok: false, error: '결정을 기다리는 지시가 아닙니다' });
        let keys = []; try { keys = (JSON.parse(cur.decide_json || '{}').options || []).map(function (o) { return o.key; }); } catch (e) {}
        let choice = String(b.choice || '');
        if (choice === '의견' || choice === '메모대로') choice = '';
        if (!choice && !note) return J({ ok: false, error: '의견을 적어 주세요' });
        if (choice && choice !== '보류' && keys.indexOf(choice) < 0) return J({ ok: false, error: '선택지가 맞지 않습니다' });
        if (!choice) choice = '의견';
        const r = (await itemSet(env, id, 'answered', 'web', { from: ['decide'], set: { answer: choice, answer_note: note, answer_ts: Date.now(), answer_sent: 0 } })).row;
        if (!r) return J({ ok: false, error: '이미 답했습니다' });
        await chatAdd(env, 'me', id, '결정: ' + ansSaid(choice) + (note ? ' — ' + (note.length > 400 ? note.slice(0, 399) + '…' : note) : ''), '', 0);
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
  /* [137] 팀 카드 영상 — 로그인 때 받은 서명(t)이 맞아야 준다. 파일 번호가 곧 판(바뀌면 주소가 바뀜)이라 브라우저 캐시 1년. 아이폰이 쓰는 구간 요청(Range) 지원 */
  const __tv = path.match(/^\/dashboard\/company\/tv\/(\d{1,9})\.mp4$/);
  if (__tv && (request.method === 'GET' || request.method === 'HEAD')) {
    try { return await tvResp(request, env, Number(__tv[1])); } catch (e) { return new Response('error', { status: 500, headers: { 'Cache-Control': 'no-store' } }); }
  }
  const __im = path.match(/^\/dashboard\/company\/icon-(180|192|512)\.png$/);
  if (__im) {
    const bin = Uint8Array.from(atob(COMPANY_ICON_PNG[__im[1]]), c => c.charCodeAt(0));
    return new Response(bin, { headers: { 'Content-Type': 'image/png', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'public, max-age=604800' } });
  }
  if (path === '/dashboard' || path === '/dashboard/' || path === '/dashboard/company' || path === '/dashboard/company/') {
    return new Response(AGENTS_PAGE_HTML.replace('__PAGE_VER__', PAGE_VER), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'X-Robots-Tag': 'noindex, nofollow', 'Cache-Control': 'no-store' } });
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
body{font-family:-apple-system,BlinkMacSystemFont,"Malgun Gothic",sans-serif;background:#eef1f5;color:#0f172a;padding:16px;line-height:1.55;font-size:16px}
button,input,textarea{font-family:inherit}
:focus-visible{outline:3px solid #4338ca;outline-offset:2px}
.login{max-width:340px;margin:80px auto;background:#fff;border:2px solid #334155;border-radius:16px;padding:28px}
.login h1{font-size:20px;margin-bottom:18px;text-align:center;color:#0f172a}
.login input{width:100%;padding:12px;border-radius:10px;border:2px solid #64748b;background:#fff;color:#0f172a;font-size:16px;margin-bottom:12px;min-height:48px}
.login button{width:100%;padding:12px;border-radius:10px;border:0;background:#4338ca;color:#fff;font-size:17px;font-weight:800;cursor:pointer;min-height:48px}
.login .err{color:#b91c1c;font-size:15px;font-weight:700;text-align:center;margin-top:10px}
.ag-wrap{max-width:1180px;margin:0 auto}
.ag-top{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px 12px;padding:18px 0 22px}
.ag-top h1{font-size:22px;color:#0f172a}
.ag-ref{display:flex;align-items:center;gap:8px 12px;font-size:14px;color:#334155;flex-wrap:wrap}
.ag-ref button{background:#fff;border:2px solid #334155;color:#0f172a;padding:8px 14px;border-radius:10px;cursor:pointer;font-size:15px;font-weight:800;min-height:44px;white-space:nowrap}
.ag-ref button:hover{border-color:#4338ca;color:#4338ca}
.ag-ref button:active{transform:scale(.96);background:#e0e7ff}.ag-ref button:disabled{background:#dcfce7;border-color:#15803d;color:#14532d;cursor:default}
.ag-msg{background:#b91c1c;color:#fff;font-size:15px;font-weight:700;padding:10px 12px;border-radius:10px;margin-bottom:12px}
.ag-sec{margin-bottom:26px}
.ag-sec h2{font-size:19px;font-weight:900;color:#0f172a;margin:0 2px 10px;display:flex;align-items:baseline;gap:4px 10px;flex-wrap:wrap}
.ag-sec h2 small{font-size:14px;color:#334155;font-weight:600}
/* 컴퓨터 상태 줄: 진한 바탕 + 흰 글씨 */
.pc-bar{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px}
.pc-row{flex:1 1 300px;min-width:0;border-radius:12px;padding:12px 16px;font-size:16px;font-weight:700;line-height:1.5;color:#fff;display:flex;flex-wrap:wrap;align-items:center;gap:2px 10px}
.pc-row b{font-weight:900}
.pc-row small{flex-basis:100%;font-size:14px;font-weight:600;color:#fff}
.pc-row.work{background:#15803d}
.pc-row.wait{background:#1d4ed8}
.pc-row.off{background:#475569}
.ag-dot{width:8px;height:8px;border-radius:50%;background:currentColor;display:inline-block;flex:0 0 auto}
.pc-row .ag-dot{width:10px;height:10px}
.pc-row.work .ag-dot,.ag-badge.on .ag-dot,.ib-st.doing .ag-dot{animation:agp 1.6s ease-in-out infinite}
@keyframes agp{0%,100%{opacity:1}50%{opacity:.25}}
/* 사장님이 할 일 */
.todo{background:#fff;border:3px solid #9a3412;border-radius:14px;overflow:hidden}
.todo.none{border-color:#64748b}
.todo:empty{display:none} /* [188] 처음부터 못 읽었을 때 빈 칸이 줄로 보이지 않게 */
.todo-h{background:#9a3412;color:#fff;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px 10px;padding:14px 16px;font-size:19px;font-weight:900}
.todo-h b{font-size:16px;font-weight:900;background:#fff;color:#9a3412;border-radius:999px;padding:2px 12px}
.todo.none .todo-h{background:#64748b}
.todo.none .todo-h b{color:#334155}
.todo-list{list-style:none}
.td-item{padding:16px;border-top:2px solid #cbd5e1;display:flex;flex-direction:column;gap:10px;min-width:0}
.td-item:first-child{border-top:0}
.td-hd{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 10px;min-width:0}
.td-src{font-size:14px;font-weight:800;color:#fff;background:#9a3412;border-radius:6px;padding:1px 8px;white-space:nowrap}
.td-t{font-size:17px;font-weight:800;color:#0f172a;overflow-wrap:anywhere;white-space:pre-line;min-width:0}
.td-res{font-size:16px;color:#0f172a;border-left:5px solid #c2410c;padding:2px 0 2px 10px;overflow-wrap:anywhere}
.dt-body{padding:10px 12px;background:#fff;border:1px solid #94a3b8;border-left:5px solid #c2410c;border-radius:8px;font-size:16px;line-height:1.6;white-space:pre-line;color:#0f172a;overflow-wrap:anywhere;display:flex;flex-direction:column;gap:8px}
/* 지시 #68: 결정 설명은 처음부터 전부. '무엇을 정하나:'·A/B/C·①②·'추천:' 줄은 따로 보이게 */
.dt-ln{min-width:0}
.dt-lb{font-weight:800;color:#9a3412;margin-right:6px}
.dt-op{display:flex;gap:10px;align-items:flex-start;padding:8px 10px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px}
.dt-k{flex:0 0 auto;min-width:28px;height:28px;margin-top:-1px;border-radius:50%;background:#9a3412;color:#fff;font-weight:800;font-size:15px;line-height:28px;text-align:center}
.dt-ot{min-width:0;flex:1 1 auto}.dt-ot b{font-weight:800}
.dt-rec{padding:8px 10px;background:#fff7ed;border:2px solid #c2410c;border-radius:8px}
.dt-btns{display:flex;flex-wrap:wrap;gap:8px}
.dt-btn{background:#fff;border:2px solid #c2410c;color:#9a3412;font-weight:800;font-size:16px;border-radius:10px;padding:10px 16px;min-height:48px;cursor:pointer}
.dt-btn.dt-go{background:#c2410c;color:#fff}
.dt-btn:disabled{opacity:.5;cursor:default}
.dt-note,.dc-note{flex:1 1 220px;min-width:0;width:100%;border:2px solid #64748b;border-radius:10px;padding:10px 12px;font-size:16px;min-height:48px;background:#fff;color:#0f172a}
.dt-help{font-size:14px;color:#334155}
.dc-ans .dc-note{flex:0 0 auto}
/* [197] 의견 칸: 여러 줄 글칸 + [의견으로 보내기] */
.dc-free{display:flex;flex-direction:column;gap:8px;margin-top:6px;padding-top:12px;border-top:1px dashed #94a3b8}
.dc-free-h{font-size:16px;font-weight:900;color:#9a3412}
textarea.dc-free-in{flex:0 0 auto;display:block;width:100%;min-height:96px;line-height:1.55;resize:vertical;font-family:inherit}
.dc-free-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
.dc-btn.dc-free-go{flex:0 0 auto;background:#fff;border-color:#334155;color:#334155}
.dc-btn.dc-free-go:disabled{opacity:.5;cursor:default}
.dc-free-n{font-size:14px;color:#475569;margin-left:auto}
.dc-said{background:#eef2ff;border:2px solid #4338ca;border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px}
.dc-said b{font-size:14px;font-weight:900;color:#3730a3}
.dc-said-t{font-size:16px;line-height:1.6;color:#0f172a;white-space:pre-line;overflow-wrap:anywhere}
/* [222]·[231]·[232] 대표님이 직접 할 일. 네 줄 설명(.cx-dl)·보조 버튼(.cx-aux)은 결정 카드와 같이 쓴다 */
.ceo{margin-top:14px}
.ceo-m{min-width:0;display:flex;flex-direction:column;gap:8px}
.ceo .td-t{font-size:18px;line-height:1.45}
.ceo-imp,.ceo-ok,.ceo-no{display:inline-block;margin-right:8px;font-size:15px;font-weight:900;line-height:24px;color:#fff;background:#b91c1c;border-radius:6px;padding:0 9px}
.ceo-ok{background:#15803d}
.ceo-no{background:#475569}
.ceo-s{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 10px;font-size:15px;color:#475569}
.ceo-due{font-size:16px;font-weight:800;color:#9a3412}
.ceo-due.late{color:#b91c1c}
.cx-dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:6px 12px;font-size:16px;line-height:1.5;color:#0f172a}
.cx-dl dt{font-size:15px;line-height:24px;font-weight:800;color:#9a3412;white-space:nowrap}
.cx-dl dd,.ceo .td-t,.ceo-st,.dc-pk p{min-width:0;word-break:keep-all;overflow-wrap:anywhere}
.cx-rec{display:inline-block;margin-right:8px;font-size:15px;font-weight:900;line-height:24px;color:#fff;background:#475569;border-radius:6px;padding:0 9px}
.cx-rec.must{background:#c2410c}
.cx-rec.good{background:#15803d}
.ceo-side{display:flex;flex-direction:column;gap:8px;min-width:0}
.ceo-acts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.cx-aux{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.cx-b{min-width:0;min-height:48px;padding:8px 4px;border:2px solid #64748b;border-radius:10px;background:#fff;color:#0f172a;font-size:16px;font-weight:800;line-height:1.3;text-align:center;text-decoration:none;display:flex;align-items:center;justify-content:center;cursor:pointer}
.cx-b:hover{border-color:#334155;background:#f8fafc}
.cx-b.go{background:#c2410c;border-color:#c2410c;color:#fff}
.cx-b.go:hover{background:#9a3412;border-color:#9a3412}
.cx-b.sub{border-color:#c2410c;color:#9a3412}
.cx-b.sub:hover{background:#fff7ed}
.cx-b.act{border-color:#4338ca;color:#4338ca}
.cx-b.nx{background:#334155;border-color:#334155;color:#fff}
.cx-b.ok{background:#dcfce7;border-color:#15803d;color:#14532d}
.cx-b:disabled{opacity:.5;cursor:default}
/* [240]·[242] 종류별 묶음 머리, 허락·필요한 것 표시, 답 단추, 작은 단추 */
.ceo-g{padding:10px 16px;background:#fff7ed;border-top:2px solid #cbd5e1;color:#9a3412;font-size:17px;font-weight:900;line-height:1.4}
.todo-h+.ceo-g{border-top:0}
.ceo-g small{display:block;font-size:15px;font-weight:700;color:#475569}
.ceo-g+.todo-list{border-top:2px solid #cbd5e1}
.ceo-g.run{background:#eff6ff;color:#1d4ed8}
.ceo-pm{display:inline-block;font-size:15px;font-weight:900;line-height:24px;color:#3730a3;background:#eef2ff;border:2px solid #4338ca;border-radius:6px;padding:0 8px}
.ceo-pm.money,.ceo-pm.public{color:#9a3412;background:#fff7ed;border-color:#c2410c}
.ceo-pm.delete{color:#991b1b;background:#fef2f2;border-color:#b91c1c}
.ceo-pm.need{color:#334155;background:#f1f5f9;border-color:#64748b}
.ceo .ceo-q{font-size:20px;font-weight:900}
.ceo-ans{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ceo-ans .cx-b{word-break:keep-all;overflow-wrap:anywhere;padding:8px}
.ceo-ans .cx-b:last-child:nth-child(odd){grid-column:1/-1}
.cx-b.an{background:#fff7ed;border-color:#c2410c;color:#9a3412}
.cx-b.an:hover{background:#ffedd5}
.ceo-yes{font-size:18px;min-height:52px}
.ceo-mini{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
.ceo-mini.ask3{grid-template-columns:minmax(0,1fr) minmax(0,1fr) minmax(0,1.5fr)}
.ceo-mini .cx-b{min-height:46px;border-width:1px;font-size:15px;color:#334155}
.ceo-hw{font-size:15px;line-height:1.5;color:#475569;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere;word-break:keep-all}
.ceo-an{font-size:16px;font-weight:800;color:#14532d;overflow-wrap:anywhere}
/* 하는 법: 한 단계씩 */
.ceo-how{border:2px solid #334155;border-radius:12px;background:#f8fafc;padding:12px;display:flex;flex-direction:column;gap:12px;min-width:0}
.ceo-n{font-size:15px;font-weight:900;color:#334155}
.ceo-st{font-size:17px;line-height:1.6;min-height:54px;color:#0f172a;overflow-wrap:anywhere}
.ceo-cp{padding:10px 12px;border:1px dashed #64748b;border-radius:8px;background:#fff;font:inherit;font-size:16px;line-height:1.55;color:#0f172a;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;-webkit-user-select:text}
.ceo-hb{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}
/* 누른 자리에 남는 한 줄 */
.ceo .ceo-note{flex-direction:row;align-items:center;justify-content:space-between;gap:12px;background:#f1f5f9}
.ceo-note .ceo-m,.ceo-old .off .ceo-m{flex:1 1 auto;gap:2px}
.ceo-note b{font-size:16px;font-weight:900}
.ceo-note span{font-size:15px;color:#475569;overflow-wrap:anywhere}
.ceo-un{flex:0 0 auto;min-height:48px;padding:8px 12px;background:#fff;border:2px solid #64748b;border-radius:10px;color:#334155;font-size:15px;font-weight:800;white-space:nowrap;cursor:pointer}
.ceo-un:disabled{opacity:.5;cursor:default}
/* 아래 접힌 묶음: 나중에 · 끝낸 일 · 안 하기로 한 일 */
.ceo-f{display:flex;justify-content:space-between;align-items:center;width:100%;min-height:48px;padding:8px 16px;background:#f8fafc;border:0;border-top:2px solid #cbd5e1;color:#334155;font-size:16px;font-weight:800;text-align:left;cursor:pointer}
.ceo-f:focus-visible{outline-offset:-3px}
.ceo-old{border-top:2px solid #cbd5e1}
.ceo .ceo-old .ceo-q{font-size:17px}
.ceo-old .td-item{border-top-width:1px}
.ceo .ceo-old .td-t{font-size:16px}
.ceo-old .off{flex-direction:row;align-items:center;justify-content:space-between;gap:10px 16px;padding-top:10px;padding-bottom:10px}
.ceo .off .td-t{color:#475569;font-weight:700}
@media(min-width:901px){
.ceo .td-item.ceo-i{display:grid;grid-template-columns:minmax(0,1fr) 380px;gap:14px 28px;align-items:start}
.ceo-i .ceo-how{grid-column:1/-1}
.ceo-how .ceo-hb{max-width:380px}
.ceo-old .ceo-acts,.ceo-old .ceo-ans,.ceo-old .ceo-yes,.ceo-old .ceo-mini{max-width:460px}
.ceo-old .ceo-yes{width:100%}
.ceo-st{min-height:0}
}
/* 결정 카드 새 모양: 선택 버튼 바로 밑에 좋은 점·아쉬운 점 */
.dc-pick{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px 14px;align-items:start}
.dc-pk{display:flex;flex-direction:column;gap:6px;min-width:0}
.dc-pk .dc-btn{width:100%}
.dc-pk p{font-size:16px;line-height:1.5;color:#334155;padding:0 2px;overflow-wrap:anywhere}
.dc-pk .dc-full{white-space:pre-line}
.dc-gr{font-size:16px;line-height:1.5;color:#334155;word-break:keep-all;overflow-wrap:anywhere}
.dc-gr b{font-weight:800;color:#166534}
.dc-gr.r b{color:#b91c1c}
.cx-aux.dc-aux{max-width:460px}
/* 결정 펼침(지시 결정) */
.dc-tg{display:inline-flex;align-items:center;gap:6px;background:#c2410c;color:#fff;border:0;border-radius:10px;padding:10px 16px;min-height:48px;font-size:16px;font-weight:800;cursor:pointer}
.dc-tg.done{background:#4338ca}
.ib-main .dc-tg{margin-top:10px}
.dc{margin-top:10px;border:2px solid #c2410c;background:#fff;border-radius:14px;padding:14px;display:flex;flex-direction:column;gap:14px}
.dc h4{font-size:16px;font-weight:900;color:#9a3412;margin-bottom:6px}
.dc-what{list-style:none;display:flex;flex-direction:column;gap:4px}
.dc-what li{font-size:16px;line-height:1.55;color:#0f172a;padding-left:14px;position:relative}
.dc-what li:before{content:"";position:absolute;left:2px;top:.7em;width:6px;height:6px;border-radius:50%;background:#c2410c}
.dc-opts{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.dc-op{background:#fff;border:2px solid #94a3b8;border-radius:12px;padding:12px;display:flex;flex-direction:column;gap:8px;min-width:0}
.dc-op.rec{border-color:#15803d;border-width:3px}
.dc-op.pick{outline:3px solid #4338ca}
.dc-oh{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dc-k{font-size:16px;font-weight:900;color:#fff;background:#334155;border-radius:8px;padding:2px 9px}
.dc-op.rec .dc-k{background:#15803d}
.dc-t{font-size:17px;font-weight:800;color:#0f172a}
.dc-rec{font-size:14px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 8px}
.dc-d{font-size:16px;line-height:1.6;color:#0f172a;white-space:pre-line;overflow-wrap:anywhere}
.dc-imgs{display:flex;flex-direction:column;gap:6px}
.dc-img{width:100%;max-height:300px;object-fit:cover;object-position:top;border:1px solid #94a3b8;border-radius:8px;background:#e2e8f0;min-height:60px;cursor:zoom-in;display:block}
.dc-imgs:after{content:"사진을 누르면 크게 보입니다";font-size:14px;color:#334155}
.dc-noimg{font-size:14px;color:#334155}
.dc-ans{display:flex;flex-direction:column;gap:8px}
.dc-btns{display:flex;gap:8px;flex-wrap:wrap}
.dc-btn{min-height:48px;padding:10px 16px;border-radius:10px;border:2px solid #4338ca;background:#fff;color:#4338ca;font-size:16px;font-weight:800;cursor:pointer}
.dc-btn.rec{background:#4338ca;color:#fff}
.dc-btn.hold{border-color:#334155;color:#0f172a}
.dc-btn:disabled{opacity:.5;cursor:default}
.dc-done{font-size:16px;font-weight:700;color:#fff;background:#4338ca;border-radius:10px;padding:10px 12px}
.lb{position:fixed;inset:0;background:rgba(15,23,42,.88);z-index:50;display:flex;align-items:flex-start;justify-content:center;overflow:auto;padding:16px;cursor:zoom-out}
.lb img{max-width:100%;height:auto;border-radius:8px}
/* 지시 보내기 */
.ib-box{background:#fff;border:2px solid #334155;border-left:8px solid #4338ca;border-radius:12px;padding:12px 14px}
.ib-box textarea{display:block;width:100%;min-height:76px;resize:vertical;border:2px solid #64748b;border-radius:10px;background:#fff;color:#0f172a;font-size:16px;line-height:1.55;padding:10px 12px}
.ib-box textarea:focus{outline:2px solid #4338ca;outline-offset:0;border-color:#4338ca}
.ib-bar{display:flex;align-items:center;gap:8px 12px;margin-top:10px;flex-wrap:wrap}
.ib-hint{flex:1 1 260px;min-width:0;font-size:14px;color:#334155}
.ib-right{display:flex;align-items:center;gap:10px;margin-left:auto}
.ib-cnt{font-size:14px;color:#334155;font-variant-numeric:tabular-nums;white-space:nowrap}
.ib-cnt.low{color:#c2410c;font-weight:800}
.ib-send{border:0;border-radius:10px;background:#4338ca;color:#fff;font-size:17px;font-weight:800;padding:10px 24px;min-height:48px;cursor:pointer;white-space:nowrap}
.ib-send:hover{background:#3730a3}
.ib-send:disabled{background:#94a3b8;color:#fff;cursor:default}
.ib-key{font-size:14px;color:#334155;white-space:nowrap}
.ib-err{color:#b91c1c;font-size:15px;font-weight:700;margin-top:8px}
/* [163] 지시에 사진 붙이기: 버튼·보내기 전 미리보기(× 로 빼기)·목록의 작은 그림 */
.ib-att{display:flex;align-items:center;gap:10px 12px;flex-wrap:wrap;margin-top:10px}
.ib-pic{display:inline-flex;align-items:center;gap:6px;min-height:44px;padding:6px 14px;border:2px solid #64748b;border-radius:10px;background:#fff;color:#334155;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap}
.ib-pic svg{width:20px;height:20px;flex:none}
.ib-pic:hover{border-color:#4338ca;color:#4338ca}
.ib-pic:focus-visible,.ib-thx:focus-visible,.ib-atb:focus-visible{outline:3px solid #4338ca;outline-offset:2px}
.ib-pic:disabled{opacity:.5;cursor:default}
.ib-ths{display:flex;gap:16px;flex-wrap:wrap}
.ib-ths:empty{display:none}
.ib-th{position:relative;width:56px;height:56px;border:2px solid #cbd5e1;border-radius:8px;background:#f1f5f9}
.ib-th img{display:block;width:100%;height:100%;object-fit:cover;border-radius:6px}
.ib-th.busy{display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;color:#334155;text-align:center;line-height:1.2}
.ib-thx{position:absolute;top:-12px;right:-12px;width:32px;height:32px;padding:0;border:2px solid #fff;border-radius:50%;background:#0f172a;color:#fff;font-size:17px;font-weight:800;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center}
.ib-thx:hover{background:#b91c1c}
.ib-atth{font-size:14px;color:#334155}
.ib-box.ib-drop{outline:3px dashed #4338ca;outline-offset:3px}
.ib-atl{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}
.ib-atb{width:64px;height:64px;padding:0;border:2px solid #cbd5e1;border-radius:8px;background:#f1f5f9;cursor:zoom-in;overflow:hidden;flex:none}
.ib-atb img{display:block;width:100%;height:100%;object-fit:cover}
.ib-atb:hover{border-color:#4338ca}
@media(pointer:coarse),(max-width:600px){.ib-atpc{display:none}}
/* 지시와 보고 */
.ib-list{background:#fff;border:2px solid #334155;border-radius:12px;overflow:hidden}
.ib-item{padding:14px;border-bottom:1px solid #cbd5e1;display:grid;grid-template-columns:auto minmax(0,1fr);gap:4px 10px;align-items:baseline}
.ib-item.open{box-shadow:inset 6px 0 0 #1d4ed8}
.ib-item.test{box-shadow:inset 6px 0 0 #b45309}
.ib-id{font-size:14px;font-weight:800;color:#fff;background:#334155;border-radius:6px;padding:0 7px;line-height:22px;font-variant-numeric:tabular-nums}
.ib-main{min-width:0}
.ib-text{font-size:17px;color:#0f172a;font-weight:800;white-space:pre-line;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ib-meta{display:flex;align-items:center;gap:4px 10px;flex-wrap:wrap;font-size:14px;color:#334155;margin-top:6px}
.ib-st{font-size:14px;font-weight:800;border-radius:999px;padding:0 10px;line-height:26px;white-space:nowrap;display:inline-flex;align-items:center;gap:5px;color:#fff;background:#475569}
.ib-st.taken{background:#0e7490}
.ib-st.wait{background:#7e22ce}
.ib-st.answered{background:#4338ca}
.ib-st.doing{background:#1d4ed8}
.ib-st.done{background:#15803d}
.ib-st.decide{background:#c2410c}
.ib-st.cancel{background:#cbd5e1;color:#0f172a;text-decoration:line-through}
.ib-q{font-size:14px;font-weight:800;color:#fff;background:#4338ca;border-radius:6px;padding:1px 8px}
.ib-cancel{margin-left:auto;background:#fff;border:2px solid #b91c1c;color:#b91c1c;font-size:15px;font-weight:800;border-radius:10px;padding:6px 14px;min-height:44px;cursor:pointer}
.ib-cancel:disabled{opacity:.5;cursor:default}
.ib-restart{margin-left:auto;background:#15803d;border:2px solid #15803d;color:#fff;font-size:15px;font-weight:900;border-radius:10px;padding:6px 14px;min-height:44px;cursor:pointer}
.ib-restart+.ib-cancel{margin-left:0}
.ib-restart:disabled{opacity:.5;cursor:default}
.ib-stop{font-weight:800;color:#b45309}
.tc-pz.tc-go{background:#15803d;color:#fff;border-color:#15803d}
/* [128] 잠근 곳·기다리는 이유 */
.tc-lk{font-size:14px;font-weight:700;color:#0f172a;overflow-wrap:anywhere}
.tc-lk b{display:inline-block;font-size:14px;font-weight:900;color:#fff;background:#334155;border-radius:999px;padding:0 8px;margin-right:6px;line-height:20px;vertical-align:1px}
.tc-dp{display:block}
.tc-lk b~.tc-dp{margin-top:4px}
.tc-lk .tc-dp b{background:#b45309}
.ib-why{font-size:14px;font-weight:700;color:#6b21a8;background:#faf5ff;border:2px solid #d8b4fe;border-radius:10px;padding:6px 10px;margin-top:8px;overflow-wrap:anywhere}
.tc-pz.tc-go:hover{background:#166534;color:#fff;border-color:#166534}
.sp-w{display:flex;flex-direction:column;gap:6px;margin:4px 0 2px}
.sp{display:flex;flex-direction:column;gap:4px;min-width:0}
.sp-bar{display:flex;gap:3px;max-width:260px}
.sp-bar i{flex:1 1 0;height:9px;border-radius:5px;background:#fff;border:2px solid #94a3b8}
.sp-bar i.d{background:#15803d;border-color:#15803d}
.sp-bar i.c{background:#93c5fd;border-color:#1d4ed8}
.sp-t{font-size:15px;font-weight:800;color:#1e3a8a;overflow-wrap:anywhere}
.sp.sm .sp-bar{max-width:200px}.sp.sm .sp-bar i{height:7px}
.sp.sm .sp-t{font-size:14px}
.ib-main .sp{margin-top:4px}
.dq{gap:12px}
.dc-btn,.dt-btn{display:inline-flex;align-items:center;flex-wrap:wrap;gap:4px 8px;text-align:left}
.dc-bt{font-weight:700}
.dc-br{font-size:14px;font-weight:900;line-height:20px;border-radius:999px;padding:0 8px;background:#fff;color:#4338ca}
.dt-btn .dc-br{color:#9a3412}
.dc-tg.sub{background:#fff;color:#9a3412;border:2px solid #c2410c}
.dt-pick{margin-top:2px}
.ib-pc{color:#0f172a;font-weight:700}
.ib-res{font-size:16px;font-weight:600;line-height:1.55;color:#0f172a;margin-top:8px;padding:10px 12px;background:#fff;border:2px solid #15803d;border-left:6px solid #15803d;border-radius:10px;overflow-wrap:anywhere}
.ib-res b{display:inline-block;font-size:14px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 9px;margin:0 8px 2px 0;white-space:nowrap;vertical-align:1px}
.ib-item.decide .ib-res{border-color:#c2410c}
.ib-item.decide .ib-res b{background:#c2410c}
.ib-go{margin-top:8px;font-size:15px;font-weight:800;color:#9a3412}
.ib-empty{padding:16px 14px;font-size:16px;color:#334155;border-bottom:1px solid #cbd5e1}
.ib-fold{background:#f1f5f9;border-bottom:2px solid #334155}.ib-fold-sub{display:block;width:100%;font-size:14px;font-weight:600;color:#475569;margin-top:2px}
.ib-more{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;width:100%;border:0;background:#fff;color:#0f172a;font-size:16px;font-weight:800;padding:12px 14px;min-height:52px;cursor:pointer;text-align:left}
.ib-more:hover,.fold:hover{background:#f1f5f9}
.rp{margin-top:10px;border:1px solid #cbd5e1;border-left:5px solid #334155;background:#fff;border-radius:8px;padding:8px 10px;display:flex;flex-direction:column;gap:8px}
.rp-row{font-size:16px;line-height:1.6;color:#0f172a;white-space:pre-line;overflow-wrap:anywhere}
.rp-row .rp-t{display:block;font-size:14px;font-weight:700;color:#334155;margin-bottom:2px}
.rp-row+.rp-row{border-top:1px dashed #94a3b8;padding-top:8px}
.rp-tg{align-self:flex-start;background:#fff;border:2px solid #334155;color:#0f172a;font-size:15px;font-weight:800;border-radius:10px;padding:8px 14px;min-height:44px;cursor:pointer}
/* 안 본 보고(지시 #93): 왼쪽 빨간 띠 + 옅은 빨간 바탕 + 빨간 점. 보면(화면에 1.5초 보이거나 누르면) 보통 색으로.
   .ib-item.open(파란 띠)·.test 보다 뒤에 둬서 띠를 덮는다 */
.ib-item{transition:background-color .5s,box-shadow .5s}
.ib-item.ur{box-shadow:inset 6px 0 0 #dc2626;background:#fef2f2}
.ur-pill{display:inline-flex;align-items:center;gap:6px;font-size:14px;font-weight:900;color:#b91c1c;white-space:nowrap}
.ur-dot{flex:0 0 auto;display:inline-block;width:10px;height:10px;border-radius:50%;background:#dc2626;box-shadow:0 0 0 2px #fecaca}
.rp-row.ur{border-left:4px solid #dc2626;padding-left:8px}
.rp-row.ur .rp-t{color:#b91c1c}
.rp-row.ur .rp-t .ur-dot{margin-right:6px;vertical-align:1px}
.ur-n{display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:0 7px;border-radius:12px;background:#dc2626;color:#fff;font-size:14px;font-weight:900;line-height:1;white-space:nowrap;font-variant-numeric:tabular-nums;align-self:center}
.ur-n[hidden]{display:none}
.sec-ur{position:absolute;top:-4px;left:-4px;width:16px;height:16px;border-radius:50%;background:#dc2626;box-shadow:0 0 0 2px #fff}
.ch-new{animation:chin .35s ease-out}
@keyframes chin{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
/* 할 일 목록 */
.ag-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;align-items:start}
.ag-col{background:#fff;border:2px solid #475569;border-radius:12px;min-width:0;overflow:hidden}
.ag-col h3,.ag-colh{font-size:17px;font-weight:900;padding:12px 14px;display:flex;justify-content:space-between;align-items:center;gap:8px;background:#475569;color:#fff}
.ag-colh{width:100%;border:0;min-height:52px;cursor:pointer;text-align:left}
.ag-col h3 span,.ag-colh span{font-size:15px;font-weight:800;border-radius:999px;padding:0 10px;line-height:26px;background:#fff;color:#334155;white-space:nowrap}
.ag-col.doing{border-color:#1d4ed8}.ag-col.doing h3{background:#1d4ed8}.ag-col.doing h3 span{color:#1d4ed8}
.ag-col.done{border-color:#15803d}.ag-col.done .ag-colh{background:#15803d}.ag-col.done .ag-colh span{color:#15803d}
.ag-col ul{list-style:none}
.ag-col li{border-bottom:1px solid #cbd5e1;overflow-wrap:anywhere}
.ag-col li:last-child{border-bottom:0}
.ag-col li.plain{padding:11px 14px;font-size:16px;color:#0f172a;display:flex;gap:8px;align-items:baseline}
.ag-col .ag-empty{color:#334155;font-size:16px}
.ag-n{flex:0 0 auto;font-size:14px;font-weight:800;color:#fff;background:#334155;border-radius:6px;padding:0 6px;line-height:22px}
.tk-hd{display:flex;align-items:baseline;gap:8px;width:100%;background:#fff;border:0;padding:13px 14px;min-height:52px;text-align:left;cursor:pointer;color:#0f172a}
.tk-t{flex:1 1 auto;min-width:0;font-size:17px;font-weight:800;overflow-wrap:anywhere}
.tk-later{flex:0 0 auto;font-size:14px;font-weight:800;color:#fff;background:#7e22ce;border-radius:6px;padding:0 7px;line-height:22px}
.tk-arr{flex:0 0 auto;font-size:14px;font-weight:800;color:#334155}
.ag-col.wait .tk-item.open .tk-hd{box-shadow:inset 6px 0 0 #475569}
.ag-col.doing .tk-item.open .tk-hd{box-shadow:inset 6px 0 0 #1d4ed8}
.tk-req{margin:0 14px 12px;font-size:15px;font-weight:800;color:#fff;background:#312e81;border-radius:8px;padding:6px 10px}
.tk-body{margin:0 14px 10px;padding:10px 12px;border:1px solid #94a3b8;border-left:5px solid #334155;border-radius:8px;font-size:16px;line-height:1.6;white-space:pre-line;color:#0f172a;overflow-wrap:anywhere}
.tk-btns{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 14px}
.tk-btn{flex:1 1 auto;min-height:48px;padding:10px 14px;border-radius:10px;border:2px solid #1d4ed8;background:#fff;color:#1d4ed8;font-size:16px;font-weight:800;cursor:pointer}
.tk-btn.go{background:#1d4ed8;color:#fff}
.tk-btn.out{border-color:#b91c1c;color:#b91c1c}
.tk-btn:disabled{opacity:.5;cursor:default}
.tk-memo{display:flex;flex-wrap:wrap;gap:8px;padding:0 14px 14px}
.tk-note{flex:1 1 220px;min-width:0;width:100%;height:48px;border:2px solid #64748b;border-radius:10px;padding:10px 12px;font-size:16px;background:#fff;color:#0f172a}
.tk-btn.memo{flex:0 0 auto;border-color:#334155;color:#334155}
.tk-sent{margin:-6px 14px 14px;font-size:14px;font-weight:800;color:#15803d}
/* 접었다 펴는 줄(팀·기록) */
.fold{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;width:100%;min-height:56px;padding:12px 16px;background:#fff;border:2px solid #334155;border-left:8px solid #334155;border-radius:12px;color:#0f172a;text-align:left;cursor:pointer}
.fold-t{font-size:19px;font-weight:900}
.fold-s{font-size:15px;font-weight:700;color:#334155}
.fold-s.on{color:#15803d;font-weight:800}
.fold-a{margin-left:auto;font-size:15px;font-weight:800;color:#334155;white-space:nowrap}
.fold-in{margin-top:12px}
/* 팀 카드 */
.ag-cards{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}
.ag-card{background:#fff;border:2px solid #94a3b8;border-left:8px solid #64748b;border-radius:12px;padding:14px 14px 12px;min-width:0;display:flex;flex-direction:column;gap:8px}
.ag-card.on{border-color:#15803d;box-shadow:0 0 0 2px #15803d}
.ag-head{display:flex;align-items:center;gap:9px;min-width:0}
.ag-av{flex:0 0 auto;width:30px;height:30px;border-radius:50%;color:#fff;font-size:14px;font-weight:800;display:flex;align-items:center;justify-content:center}
.ag-name{font-size:17px;font-weight:900;color:#0f172a;min-width:0}
.ag-test{display:inline-block;font-size:14px;font-weight:800;color:#fff;background:#b45309;border-radius:5px;padding:0 6px;margin-left:5px;vertical-align:1px;line-height:20px}
.ag-st{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:14px}
.ag-badge{display:inline-flex;align-items:center;gap:5px;font-weight:800;border-radius:999px;padding:2px 10px;line-height:20px;color:#fff;background:#475569}
.ag-badge.on{background:#15803d}
.ag-badge.wait{background:#1d4ed8}
.ag-el{color:#15803d;font-weight:800}
.ag-k{font-size:14px;color:#334155;font-weight:700;margin-bottom:1px}
.ag-title{font-size:16px;color:#0f172a;font-weight:700;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.ag-res{font-size:14px;color:#334155;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.ag-none{font-size:15px;color:#334155}
.ag-works{list-style:none;display:flex;flex-direction:column;gap:5px;margin-top:2px}
.ag-works li{font-size:15px;font-weight:700;color:#0f172a;background:#fff;border:1px solid #94a3b8;border-radius:8px;padding:5px 8px;overflow-wrap:anywhere}
.ag-works li span{font-size:14px;font-weight:800;color:#15803d;margin-right:6px}
.ag-multi{font-size:14px;font-weight:800;color:#fff;background:#15803d;border-radius:999px;padding:1px 8px}
.ag-foot{margin-top:auto;padding-top:8px;border-top:1px solid #cbd5e1;font-size:14px;color:#334155;display:flex;justify-content:space-between;gap:2px 8px;flex-wrap:wrap}
.ag-foot b{color:#0f172a;font-weight:800}
.ag-mdl{width:100%;color:#334155}
/* 최근 기록 */
.ag-log{background:#fff;border:2px solid #334155;border-radius:12px;overflow:hidden}
.ag-row{display:grid;grid-template-columns:96px 92px 64px minmax(0,1.4fr) minmax(0,1fr);gap:10px;align-items:baseline;padding:10px 14px;border-bottom:1px solid #cbd5e1;font-size:15px}
.ag-row.hd{background:#334155;color:#fff;font-size:14px;font-weight:800;border-bottom:0}
.ag-row.test{box-shadow:inset 6px 0 0 #b45309}
.ag-t{color:#334155;font-variant-numeric:tabular-nums;white-space:nowrap}
.ag-who{font-weight:800;display:flex;align-items:center;gap:6px;white-space:nowrap;min-width:0}
.ag-who i{flex:0 0 auto;width:8px;height:8px;border-radius:50%;display:inline-block}
.ag-ev{font-size:14px;font-weight:800;border-radius:5px;padding:0 7px;line-height:22px;justify-self:start;white-space:nowrap;color:#fff;background:#1d4ed8}
.ag-ev.e{background:#15803d}
.ag-lt{color:#0f172a;overflow-wrap:anywhere}
.ag-lr{color:#0f172a;font-weight:600;overflow-wrap:anywhere}
.ag-lr:not(:empty){border-left:4px solid #15803d;padding:0 8px}
.ag-lr .ag-dur{font-weight:800;white-space:nowrap;margin-right:6px}
.ag-logempty{padding:18px 14px;font-size:16px;color:#334155}
/* [165] 팀별 사용량: 접힌 줄에 오늘·7일 합계, 펼치면 팀 카드 순서로 막대(환산 달러) + 토큰 수 */
.us-box{background:#fff;border:2px solid #334155;border-radius:12px;padding:12px 14px 14px}
.us-seg{display:inline-flex;gap:4px;padding:4px;background:#e2e8f0;border-radius:11px;margin:0 0 8px}
.us-seg button{min-height:38px;padding:4px 16px;border:0;border-radius:8px;background:transparent;font-size:15px;font-weight:800;color:#475569;cursor:pointer}
.us-seg button[aria-pressed="true"]{background:#fff;color:#0f172a;box-shadow:0 1px 3px rgba(15,23,42,.14)}
.us-list{list-style:none}
.us-row{display:grid;grid-template-columns:74px minmax(0,1fr) 104px;align-items:center;gap:2px 10px;padding:7px 0;border-top:1px solid #e2e8f0}
.us-row:first-child{border-top:0}
.us-nm{display:flex;align-items:center;gap:6px;font-size:15px;font-weight:800;white-space:nowrap;min-width:0}
.us-nm i{flex:0 0 auto;width:9px;height:9px;border-radius:50%}
.us-bar{height:12px;background:#eef1f5;border-radius:6px;overflow:hidden}
.us-bar i{display:block;height:100%;border-radius:6px}
.us-v{text-align:right;font-size:15px;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;line-height:1.3}
.us-v small{display:block;font-size:14px;font-weight:600;color:#475569}
.us-row.zero .us-v{color:#64748b;font-weight:700}
.us-row.tot{border-top:2px solid #334155;margin-top:2px;padding-top:9px}
.us-row.tot .us-bar{background:transparent}
.us-row.tot .us-nm,.us-row.tot .us-v{font-size:16px;font-weight:900}
.us-note{margin-top:10px;font-size:14px;color:#334155;line-height:1.5}
.us-note b{font-weight:800}
.ag-logmore{border-top:2px solid #334155}
/* 팀 캐릭터(직접 그린 SVG). --t = 페이지 시작 뒤 지난 시간(음수) → 새로고침으로 다시 그려도 움직임이 끊기지 않고 이어짐 */
.tm svg{display:block;overflow:visible}
.tm-scn{display:block;height:116px;margin:-2px -2px 2px;border-radius:9px;background:#e2e8f0;box-shadow:inset 0 -6px 0 rgba(15,23,42,.08)}
.tm-scn svg{width:100%;height:100%}
.tm-row{display:grid;grid-template-columns:repeat(9,minmax(0,76px));justify-content:start;gap:2px;width:100%;margin-top:8px;padding:8px 6px 6px;background:#fff;border:2px solid #cbd5e1;border-radius:12px;cursor:pointer;min-height:48px}
.tm-row:hover{border-color:#334155}
.tm-m{display:flex;flex-direction:column;align-items:center;gap:3px;min-width:0}
.tm-m svg{width:46px;height:46px;border-radius:50%;background:#e2e8f0}
.tm-nm{font-size:14px;font-weight:800;line-height:20px;color:#fff;border-radius:999px;padding:0 4px;white-space:nowrap;max-width:100%;overflow:hidden}
.tm-m.off .tm-nm{visibility:hidden}
.tm-mini .far{display:none}
.tm-br{animation:tmBr 4.2s ease-in-out var(--t,0s) infinite;transform-origin:80px 100px}
@keyframes tmBr{0%,100%{transform:scale(1,1)}50%{transform:scale(1.012,1.035)}}
.tm-z text{animation:tmZ 3s ease-in var(--t,0s) infinite}
.tm-z .z2{animation-delay:calc(var(--t,0s) - 1s)}.tm-z .z3{animation-delay:calc(var(--t,0s) - 2s)}
@keyframes tmZ{0%{opacity:0;transform:translate(-3px,5px)}30%{opacity:1}100%{opacity:0;transform:translate(4px,-6px)}}
.tm-eye{transform-box:fill-box;transform-origin:center;animation:tmBl 4s linear var(--t,0s) infinite}
@keyframes tmBl{0%,93%,100%{transform:scaleY(1)}96%{transform:scaleY(.1)}}
.tm-d{animation:tmDt 1.2s ease-in-out var(--t,0s) infinite}
.tm-d.d2{animation-delay:calc(var(--t,0s) - 1s)}.tm-d.d3{animation-delay:calc(var(--t,0s) - .8s)}
@keyframes tmDt{0%,60%,100%{transform:translateY(0);opacity:.45}30%{transform:translateY(-3px);opacity:1}}
.tm-ty1,.tm-ty2{animation:tmTy .32s ease-in-out var(--t,0s) infinite alternate}
.tm-ty2{animation-delay:calc(var(--t,0s) - .16s)}
@keyframes tmTy{from{transform:translateY(0)}to{transform:translateY(-3.5px)}}
.tm-scr{animation:tmSc 1.6s steps(1) var(--t,0s) infinite}
@keyframes tmSc{0%{opacity:1}50%{opacity:.4}}
.tm-cur{animation:tmCu .8s steps(1) var(--t,0s) infinite}
@keyframes tmCu{50%{opacity:0}}
.tm-pit{transform-box:fill-box;transform-origin:50% 0;animation:tmPi 3.2s ease-in-out var(--t,0s) infinite}
@keyframes tmPi{0%{opacity:0;transform:translate(-16px,10px) rotate(-25deg)}18%{opacity:1;transform:translate(0,0) rotate(0)}70%{opacity:1;transform:translate(0,0) rotate(0)}82%{opacity:1;transform:translate(1px,5px) rotate(18deg)}100%{opacity:0;transform:translate(3px,26px) rotate(40deg)}}
.tm-hold{animation:tmHo 3.2s ease-in-out var(--t,0s) infinite}
@keyframes tmHo{0%,40%,100%{transform:translate(0,0)}14%{transform:translate(5px,-5px)}}
.tm-brush{animation:tmBu 1.1s ease-in-out var(--t,0s) infinite alternate}
@keyframes tmBu{from{transform:rotate(-16deg)}to{transform:rotate(10deg)}}
.tm-paint{animation:tmPa 2.2s ease-in-out var(--t,0s) infinite}
@keyframes tmPa{0%{stroke-dashoffset:1}60%,88%{stroke-dashoffset:0;opacity:1}100%{stroke-dashoffset:0;opacity:0}}
.tm-bar{transform-box:fill-box;transform-origin:50% 100%;animation:tmBa 1.5s ease-in-out var(--t,0s) infinite alternate}
.tm-bar.b2{animation-delay:calc(var(--t,0s) - .5s)}.tm-bar.b3{animation-delay:calc(var(--t,0s) - 1s)}.tm-bar.b4{animation-delay:calc(var(--t,0s) - 1.3s)}
@keyframes tmBa{from{transform:scaleY(.4)}to{transform:scaleY(1)}}
.tm-mag{animation:tmMg 2.4s ease-in-out var(--t,0s) infinite}
@keyframes tmMg{0%,100%{transform:translate(0,0)}50%{transform:translate(3px,-2px)}}
.tm-pop{animation:tmPo 2.8s ease-out var(--t,0s) infinite}
@keyframes tmPo{0%{transform:scale(0);opacity:0}12%{transform:scale(1.15);opacity:1}20%,75%{transform:scale(1);opacity:1}90%,100%{transform:scale(.6);opacity:0}}
.tm-mega{animation:tmMe .7s ease-in-out var(--t,0s) infinite alternate}
@keyframes tmMe{from{transform:rotate(-5deg)}to{transform:rotate(4deg)}}
.tm-tele{animation:tmTe 3s ease-in-out var(--t,0s) infinite alternate}
@keyframes tmTe{from{transform:rotate(-14deg)}to{transform:rotate(8deg)}}
/* 팀 사진(실사, team-photos.mjs). 일하는 중: 컬러·팀 색 테두리 빛남·아주 느린 확대·작업 중 배지. 쉬는 중: 흑백·어둡게·Zzz. 사진 없는 팀은 위 SVG */
.tm-ph{position:relative;display:block}
/* [137] 팀 영상: 일하는 중에만 소리 없이 반복(휴대폰 데이터 접속·움직임 줄이기 설정이면 사진). 영상이 실제로 돌기 시작해야(.tv-on) 사진 위로 보인다 — 불러오는 동안 검은 화면 없음 */
/* [149] 큰 카드 사진 칸은 어느 팀이든 4:3 한 가지 크기: 사진·영상은 칸에 꽉 채워 덮는다(사진 비율이 달라도 칸 높이가 바뀌지 않음) */
.tm-pb .tm-cl{position:absolute;left:0;top:0;width:100%;height:100%}
.tm-cl video{position:absolute;left:0;top:0;display:block;width:100%;height:100%;object-fit:cover;object-position:50% 35%;opacity:0;transition:opacity .35s;pointer-events:none}
.tm-cl video.tv-on{opacity:1}
.tm-pm .tm-cl video{object-fit:fill;width:calc(var(--z,1.5) * 133.333%);height:calc(var(--z,1.5) * 100%);left:clamp(calc(100% - var(--z,1.5) * 133.333%),calc(50% - var(--fx,.5) * var(--z,1.5) * 133.333%),0%);top:clamp(calc(100% - var(--z,1.5) * 100%),calc(50% - var(--fy,.3) * var(--z,1.5) * 100%),0%)}
/* [137] 카드를 누르면 인사(목소리 + 영상 처음부터). 말하는 동안 사진 위에 자막 */
.ag-card.tk-hi{position:relative;cursor:pointer}
.ag-card.tk-hi:focus-visible{outline:3px solid #1d4ed8;outline-offset:2px}
.tm-hib{position:absolute;top:20px;right:20px;z-index:2;display:flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0;border:2px solid #fff;border-radius:50%;background:rgba(15,23,42,.78);color:#fff;cursor:pointer}
.tm-hib svg{width:22px;height:22px;display:block}
.tm-hib.talk{background:var(--c,#15803d)}
.tm-say{position:relative;display:block;margin:2px 0 0;padding:8px 10px;border-radius:10px;background:#0f172a;color:#fff;font-size:14px;font-weight:700;line-height:1.5;word-break:keep-all;overflow-wrap:anywhere}
.tm-say::before{content:'';position:absolute;left:22px;top:-7px;border:7px solid transparent;border-top:0;border-bottom-color:#0f172a}
.ag-card .tm-scn{position:relative;height:auto;aspect-ratio:4/3}
.tm-scn.down svg{filter:brightness(.95)}  /* [155] 꺼짐도 컬러 그대로(흑백·옅게 없앰) */
.tm-cl.tm-tmp{position:absolute;left:0;top:0;right:0;bottom:0;width:auto;height:auto}
.tm-cl .tm-fb{position:absolute;left:0;top:0;width:100%;height:100%;display:block;background:#e2e8f0}.tm-cl .tm-fb svg{display:block;width:100%;height:100%;border-radius:0;background:none}  /* [160] 사진 없는 팀의 영상 칸 밑그림(영상이 돌면 위에 덮임) */
.tm-cl{display:block;width:100%;height:100%;overflow:hidden;border-radius:inherit;background:#cbd5e1}
.tm-cl img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 35%;transform-origin:50% 30%}
/* 지시 #71: 카드 띠는 사진 원본 비율 4:3 그대로(확대·자르기 없음). 사진도 4:3(1104×828)으로 올린다 */
/* 접힌 줄 동그라미: 4:3 사진을 --z 배(높이 기준)로 놓고 얼굴(--fx·--fy, 팀별 TM_FACE)이 가운데 오게. clamp 로 가장자리 빈칸 없음 */
.tm-pm .tm-cl{position:relative}
.tm-pm.def .tm-cl img{position:static;width:100%;height:100%;object-fit:cover;object-position:50% 22%}
.tm-pm .tm-cl img{position:absolute;width:calc(var(--z,1.5) * 133.333%);height:calc(var(--z,1.5) * 100%);left:clamp(calc(100% - var(--z,1.5) * 133.333%),calc(50% - var(--fx,.5) * var(--z,1.5) * 133.333%),0%);top:clamp(calc(100% - var(--z,1.5) * 100%),calc(50% - var(--fy,.3) * var(--z,1.5) * 100%),0%);transform-origin:50% 50%}
.tm-ph.on .tm-cl img{animation:tmKb 26s ease-in-out var(--t,0s) infinite alternate}
@keyframes tmKb{from{transform:scale(1)}to{transform:scale(1.03)}}  /* 지시 #71: 1.06→1.03(4:3 원본이 거의 다 보이게). 지시 #66: 1.15→1.06, 옆으로 밀기 없앰(커진 사진에서 머리가 잘리지 않게) */
.tm-ph.off .tm-cl img{filter:none}  /* 지시 #51: 쉬는 중에도 컬러 그대로(배지 Zzz 로만 구분) */
.tm-ph.on{animation:tmGl 3.6s ease-in-out var(--t,0s) infinite}
@keyframes tmGl{0%,100%{box-shadow:0 0 0 3px var(--c),0 0 3px 0 var(--cg)}50%{box-shadow:0 0 0 3px var(--c),0 0 18px 5px var(--cg)}}
.tm-pb{aspect-ratio:4/3;margin:-2px -2px 4px;border-radius:9px}
/* [149] 꺼짐(컴퓨터·세션이 꺼진 팀): "꺼짐" 배지. [155] 대표님 말씀으로 사진은 컬러 그대로(흑백·옅게 없앰), 아주 살짝만 어둡게.
   대신 배지를 또렷하게: 진한 바탕 + 흰 테두리 + 빈 동그라미(꺼진 불) */
.tm-ph.down .tm-cl img{filter:brightness(.95)}
.tm-ph.down .tm-cl{background:#e2e8f0}
.tm-pb.down{box-shadow:0 0 0 1px #94a3b8}
.tm-ph.down .tm-bd{background:#1e293b;box-shadow:0 0 0 2px #fff}
.tm-ph.down .tm-bd::before{content:'';flex:0 0 auto;width:8px;height:8px;border-radius:50%;border:2px solid #cbd5e1;box-sizing:border-box}
.tm-pm.down .tm-bd{font-size:12px;padding:1px 4px}
.tm-pm.down .tm-bd::before{display:none}  /* 접힌 줄 동그라미는 작아서 빈 동그라미 없이 글자만(얼굴을 덜 가리게) */
.tm-pb.off{box-shadow:0 0 0 1px #94a3b8}
.tm-bd{position:absolute;display:inline-flex;align-items:center;gap:6px;color:#fff;font-weight:800;border-radius:999px;white-space:nowrap}
.tm-pb .tm-bd{left:8px;bottom:8px;font-size:14px;line-height:20px;padding:2px 10px;background:rgba(15,23,42,.8)}
.tm-ph.on .tm-bd{background:var(--c)}
.tm-dots{display:inline-flex;gap:3px}
.tm-dots i{width:5px;height:5px;border-radius:50%;background:#fff;animation:tmDt 1.2s ease-in-out var(--t,0s) infinite}
.tm-dots i:nth-child(2){animation-delay:calc(var(--t,0s) - 1s)}.tm-dots i:nth-child(3){animation-delay:calc(var(--t,0s) - .8s)}
.tm-pm{width:46px;height:46px;border-radius:50%;flex:0 0 auto}  /* 지시 #64·#66: 동그라미·줄 크기는 그대로(46px). 사람을 1.5배로 보이게 하는 건 위 --z(1.5)로 */
.tm-pm.off{box-shadow:0 0 0 1px #94a3b8}
.tm-pm.on{box-shadow:0 0 0 2.5px var(--c)}
.tm-pm .tm-bd{top:-6px;right:-4px;font-size:12px;line-height:14px;padding:1px 5px;background:#475569;box-shadow:0 0 0 2px #fff}
.tm-pm .tm-dots{gap:2px}.tm-pm .tm-dots i{width:4px;height:4px}
.tm-pm.on{animation-name:tmGm}
@keyframes tmGm{0%,100%{box-shadow:0 0 0 2.5px var(--c),0 0 2px 0 var(--cg)}50%{box-shadow:0 0 0 2.5px var(--c),0 0 10px 3px var(--cg)}}
/* 비서실장(지시 #86 [116]): 오른쪽 아래 둥근 버튼 + 브리핑 창. 층: 버튼 40 < 뒤 가림 44 < 창 45 < 사진 크게 보기 .lb 50 */
.ag-wrap{padding-bottom:calc(88px + env(safe-area-inset-bottom,0px))}
.sec-fab{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom,0px));z-index:40;width:56px;height:56px;padding:0;border-radius:50%;border:3px solid #fff;background:#854d0e;box-shadow:0 0 0 2px #854d0e,0 6px 16px rgba(15,23,42,.3);cursor:pointer}
.sec-fab:active{transform:scale(.95)}
/* [283] 세 본부팀이 나눠 답할 때(서버 b3=1): 한 사람 얼굴 대신 말풍선, '나의 회사' 기본 답은 건물 그림 */
.sec-say{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;width:100%;height:100%;color:#fff;font-size:12px;font-weight:900;line-height:14px;white-space:nowrap}
.sec-say svg{width:24px;height:24px;display:block}
.sec-ic{display:flex;align-items:center;justify-content:center;flex:0 0 auto;width:42px;height:42px;border-radius:50%;background:#854d0e;color:#fff}
.sec-ic svg{width:24px;height:24px;display:block}
.sq-face .sec-ic{width:34px;height:34px;background:#4338ca}
.sq-face .sec-ic svg{width:20px;height:20px}
.sec-fab .tm-pm,.sec-hd .tm-pm{display:block}
.sec-fab .tm-pm{width:100%;height:100%}
.sec-cnt{position:absolute;top:-7px;right:-7px;min-width:24px;height:24px;padding:0 6px;border-radius:12px;background:#b91c1c;color:#fff;font-size:14px;font-weight:900;line-height:24px;text-align:center;box-shadow:0 0 0 2px #fff}
.sec-bg{display:none}
.sec-pn{position:fixed;z-index:45;right:16px;bottom:calc(84px + env(safe-area-inset-bottom,0px));width:360px;max-width:calc(100vw - 32px);max-height:calc(100vh - 110px);display:flex;flex-direction:column;background:#fff;color:#0f172a;border:2px solid #854d0e;border-radius:16px;box-shadow:0 14px 40px rgba(15,23,42,.35);overflow:hidden}
.sec-pn[hidden]{display:none}
.sec-hd{display:flex;align-items:center;gap:10px;padding:12px 12px 12px 14px;background:#fdf6e3;border-bottom:2px solid #ecd9ad}
.sec-hd .tm-pm{width:42px;height:42px;box-shadow:0 0 0 2px #854d0e}
.sec-ht{flex:1 1 auto;min-width:0}
.sec-ht b{display:block;font-size:17px;font-weight:900;line-height:1.3}
.sec-ht span{display:block;font-size:14px;font-weight:700;color:#334155}
.sec-x{flex:0 0 auto;min-height:44px;padding:8px 14px;border-radius:10px;border:2px solid #334155;background:#fff;color:#0f172a;font-size:15px;font-weight:800;cursor:pointer}
.sec-in{position:relative;flex:1 1 auto;overflow:auto;overscroll-behavior:contain;padding:12px 14px 16px;display:flex;flex-direction:column;gap:16px}
.sec-note{font-size:15px;line-height:1.5;background:#fef3c7;border:2px solid #b45309;border-radius:10px;padding:8px 10px}
.sec-s h3{display:flex;align-items:center;gap:8px;font-size:16px;font-weight:900;margin-bottom:6px}
.sec-s h3 i{flex:0 0 auto;width:10px;height:10px;border-radius:3px;background:var(--c)}
.sec-s h3 small{font-size:14px;font-weight:800;color:#334155}
.sec-l{list-style:none;display:flex;flex-direction:column;gap:6px}
.sec-it{font-size:16px;line-height:1.5;padding:7px 10px;border-left:4px solid var(--c);background:#f8fafc;border-radius:0 8px 8px 0;overflow-wrap:anywhere}
.sec-it small,.sec-go small{display:block;font-size:14px;font-weight:600;color:#334155;margin-top:2px}
.sec-go{display:block;width:100%;min-height:48px;text-align:left;font-size:16px;font-weight:800;line-height:1.5;color:#0f172a;background:#fff7ed;border:2px solid #c2410c;border-left-width:6px;border-radius:10px;padding:9px 12px;cursor:pointer;overflow-wrap:anywhere}
.sec-go:hover{background:#ffedd5}
.sec-go .sec-gt{display:block;margin-top:4px;font-size:14px;font-weight:800;color:#9a3412}
.sec-more{font-size:14px;font-weight:700;color:#334155;padding-left:14px}
.sec-empty{font-size:17px;font-weight:800;text-align:center;padding:22px 6px}
.sec-ft{font-size:14px;color:#334155;border-top:1px solid #e2e8f0;padding-top:9px}
.sec-ft:empty{display:none}
.sec-br{display:flex;flex-direction:column;gap:16px}
/* 비서실장에게 묻기(지시 #94 [123]): 창 안 대화. 비서실장 답은 왼쪽(사진·이름), 대표님 질문은 오른쪽 */
.sec-qa{display:flex;flex-direction:column;gap:12px}
.sec-qa:empty{display:none}
.sec-qa::before{content:"대화";align-self:center;font-size:14px;font-weight:800;color:#334155;background:#f1f5f9;border-radius:999px;padding:2px 12px}
.sq{display:flex;gap:8px;align-items:flex-start;min-width:0}
.sq-me{justify-content:flex-end}
.sq-me .sq-b{max-width:85%;background:#334155;color:#fff;border-radius:14px 14px 4px 14px;padding:8px 12px;font-size:16px;font-weight:700;line-height:1.5;overflow-wrap:anywhere}
.sq-hd{display:flex;align-items:center;gap:8px}
.sq-face .tm-pm{display:block;width:34px;height:34px;box-shadow:0 0 0 2px #854d0e}
.sq-sec .sq-b{flex:1 1 auto;min-width:0;max-width:100%;background:#fdf6e3;border:2px solid #ecd9ad;border-radius:14px 14px 14px 4px;padding:8px 11px 10px;display:flex;flex-direction:column;gap:6px}
.sq-who{font-size:15px;font-weight:900;color:#854d0e}
.sq-h{font-size:16px;font-weight:800;line-height:1.5;overflow-wrap:anywhere}
.sq-sec .sec-l{gap:5px}
.sq-sec .sec-it{background:#fff}
.sq-gt{font-size:14px;font-weight:900;color:#334155;margin-top:2px}
.sq-note{font-size:14px;line-height:1.5;color:#334155}
.sq-wait{font-size:15px;color:#334155}
/* [127] 비서실장에게 대화: 대표님 이름표·읽는 중 점·켜짐 표시 */
.sc{display:flex;flex-direction:column;gap:12px}
.sq-me{flex-direction:column;align-items:flex-end;gap:4px}
.sq-hm{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:800;color:#334155}
.sq-av{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;border-radius:50%;background:#334155;color:#fff;font-size:14px;font-weight:900}
.sq-txt{font-size:16px;line-height:1.55;white-space:pre-wrap;overflow-wrap:anywhere}
.sq-meta{align-self:flex-end;font-size:14px;font-weight:700;color:#57534e}
.sq-dots{display:inline-flex;gap:3px;margin-left:6px;vertical-align:middle}
.sq-dots i{width:6px;height:6px;border-radius:50%;background:#854d0e;animation:tmDt 1.2s ease-in-out infinite}
.sq-dots i:nth-child(2){animation-delay:-1s}.sq-dots i:nth-child(3){animation-delay:-.8s}
.sec-on{display:flex!important;align-items:center;gap:6px}
.sec-on:empty{display:none!important}
.sec-on i{flex:0 0 auto;width:10px;height:10px;border-radius:50%;background:#94a3b8}
.sec-on.on{color:#166534}.sec-on.on i{background:#16a34a}
.sec-day{font-size:14px;font-weight:900;color:#334155;margin-bottom:-8px}
.sec-day:empty{display:none}
/* [126] 팀 조종 줄: 즉시 멈춤·일시정지, 마지막 활동, 도움이 필요해요([252]) */
.tc{display:flex;flex-direction:column;gap:8px;margin:-8px 0 20px}
.tc:empty{display:none}
.tc-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;background:#fff;border:2px solid #334155;border-left:8px solid #334155;border-radius:12px;padding:10px 12px 10px 14px}
.tc-row.paused{border-color:#b45309;background:#fffbeb}
.tc-row.stall{border-color:#b91c1c;background:#fef2f2}
.tc-i{flex:1 1 240px;min-width:0;display:flex;flex-direction:column;gap:2px}
.tc-h{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;font-size:16px;font-weight:900}
.tc-tag{font-size:14px;font-weight:900;color:#fff;background:#b91c1c;border-radius:999px;padding:1px 10px}
.tc-row.paused .tc-tag{background:#b45309}
.tc-s{font-size:15px;font-weight:700;color:#0f172a;overflow-wrap:anywhere}
.tc-a{font-size:14px;color:#334155}
.tc-ok{font-size:14px;font-weight:800;color:#15803d}
.tc-pend{font-size:14px;font-weight:800;color:#1d4ed8}
.tc-b{display:flex;gap:8px;flex:0 0 auto}
.tc-stop,.tc-pz{min-height:44px;padding:8px 14px;border-radius:10px;font-size:15px;font-weight:900;cursor:pointer;white-space:nowrap}
.tc-stop{background:#b91c1c;color:#fff;border:2px solid #b91c1c}
.tc-stop:hover{background:#991b1b}
.tc-pz{background:#fff;color:#0f172a;border:2px solid #334155}
.tc-pz:hover{border-color:#b45309;color:#92400e}
.tc-stop:disabled,.tc-pz:disabled{opacity:.55;cursor:default}
.ag-stall{font-size:14px;font-weight:800;color:#b91c1c}
.gy-ln{font-size:14px;font-weight:700;color:#475569;overflow-wrap:anywhere} /* [252] 회색 한 줄: 스스로 살펴보는 중 · 대표님 기다리는 중 */
.sec-ask{flex:0 0 auto;border-top:2px solid #ecd9ad;background:#fffdf7;padding:10px 12px 12px;display:flex;flex-direction:column;gap:8px}
.sec-chips{display:flex;flex-wrap:wrap;gap:6px}
.sec-chip{min-height:40px;padding:6px 12px;border-radius:999px;border:2px solid #854d0e;background:#fff;color:#713f12;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap}
.sec-chip:hover{background:#fdf6e3}
.sec-chip-n{border-style:dashed}
.sec-chip:disabled,.sec-send:disabled{opacity:.55;cursor:default}
.sec-row{display:flex;gap:8px}
.sec-q{flex:1 1 auto;min-width:0;min-height:46px;padding:10px 12px;border-radius:10px;border:2px solid #64748b;background:#fff;color:#0f172a;font-size:16px}
.sec-q:focus{border-color:#854d0e}
.sec-send{flex:0 0 auto;min-height:46px;min-width:64px;padding:8px 14px;border-radius:10px;border:0;background:#854d0e;color:#fff;font-size:16px;font-weight:900;cursor:pointer}
/* PC: 비서실장 버튼이 내용(지시 취소 단추 등) 위에 겹치지 않게 오른쪽에 버튼 폭만큼 여백을 둔다 */
@media(min-width:601px){.ag-wrap{max-width:min(1180px,calc(100vw - 184px))}.sec-pn{width:400px}}
.sec-flash{box-shadow:inset 0 0 0 4px #c2410c!important;background:#fff7ed}
@media(max-width:600px){
.sec-bg{display:block;position:fixed;inset:0;z-index:44;background:rgba(15,23,42,.5)}
.sec-bg[hidden]{display:none}
.sec-pn{left:0;right:0;bottom:0;width:auto;max-width:none;max-height:84vh;border:0;border-top:4px solid #854d0e;border-radius:18px 18px 0 0;padding-bottom:env(safe-area-inset-bottom,0px)}
}
@media(max-width:420px){.tm-row{grid-template-columns:repeat(9,minmax(0,1fr));padding:8px 3px 6px}.tm-pm,.tm-m svg{width:38px;height:38px}.sec-fab .tm-pm{width:100%;height:100%}}
@media(max-width:460px){.tm-row{grid-template-columns:repeat(5,minmax(0,1fr));row-gap:6px}}  /* [128] 9명: 좁은 휴대폰은 두 줄(5+4) — 한 줄이면 사진·이름이 칸보다 커짐 */
@media(prefers-reduced-motion:reduce){.pc-row.work .ag-dot,.ag-badge.on .ag-dot,.ib-st.doing .ag-dot,.ch-new,.sq-dots i{animation:none}.ib-item{transition:none}.tm *{animation:none!important}.tm.tm-ph{animation:none!important}}
/* [132-4] 한 목록(스위치 켜졌을 때만 보임): 상태별 묶음 카드 + 한 줄 모양(itemRow). 색은 예전 상태 색 그대로 */
.it-find{display:flex;gap:8px;margin:0 0 12px;flex-wrap:wrap}
.it-q{flex:1 1 240px;min-width:0;min-height:48px;border:2px solid #64748b;border-radius:10px;padding:10px 12px;font-size:16px;background:#fff;color:#0f172a}
.it-q:focus{outline:2px solid #4338ca;outline-offset:0;border-color:#4338ca}
.it-found{background:#fff;border:2px solid #4338ca;border-radius:12px;padding:10px 12px;margin:-4px 0 12px;display:flex;flex-direction:column;gap:8px}
.it-found[hidden]{display:none}
.it-fh{font-size:15px;font-weight:800;color:#312e81}
.it-fr{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;width:100%;min-height:44px;text-align:left;background:#eef2ff;border:2px solid #c7d2fe;border-radius:10px;padding:8px 12px;font-size:16px;font-weight:700;color:#0f172a;cursor:pointer;overflow-wrap:anywhere}
.it-fr:hover{border-color:#4338ca}
.it-fa{font-size:15px;color:#334155;padding:6px 10px;border-left:4px solid #94a3b8;background:#f8fafc;border-radius:0 8px 8px 0;overflow-wrap:anywhere}
.it-qon{display:flex;align-items:center;flex-wrap:wrap;gap:6px 10px;font-size:15px;font-weight:800;color:#312e81;margin:0 0 10px}
.it-grp{--c:#475569;background:#fff;border:2px solid var(--c);border-radius:12px;overflow:hidden;margin-bottom:12px}
.it-gh{display:flex;align-items:center;flex-wrap:wrap;gap:2px 10px;width:100%;background:var(--c);color:#fff;border:0;padding:11px 14px;font-size:17px;font-weight:900;text-align:left}
button.it-gh{min-height:52px;cursor:pointer}
button.it-gh:focus-visible{outline:3px solid #fff;outline-offset:-3px} /* [207] 가장자리 쪽에 그려 설명 글씨와 안 겹치게 */
.it-ga{margin-left:auto;font-size:15px;font-weight:800;white-space:nowrap}
.it-gw{font-size:15px;font-weight:900;border-radius:999px;padding:0 10px;line-height:24px;background:#dc2626;color:#fff;box-shadow:0 0 0 2px #fff;white-space:nowrap}
.it-gn{font-size:15px;font-weight:800;border-radius:999px;padding:0 10px;line-height:26px;background:#fff;color:var(--c);white-space:nowrap}
.it-gs{flex-basis:100%;font-size:14px;font-weight:700;color:#fff}
.it-row{border-bottom:1px solid #cbd5e1}
.it-row:last-child{border-bottom:0}
.it-l{display:flex;flex-direction:column;align-items:center;gap:8px}
.it-drag{width:44px;height:44px;border:2px dashed #94a3b8;border-radius:10px;background:#fff;color:#334155;font-size:20px;font-weight:900;line-height:1;cursor:grab;touch-action:none;user-select:none;-webkit-user-select:none}
.it-drag:hover{border-color:#334155}
.it-row.it-dragging{background:#eef2ff;box-shadow:inset 0 0 0 3px #4338ca;position:relative;z-index:2}
.it-row.it-dragging .it-drag{cursor:grabbing;border-style:solid;border-color:#4338ca;color:#4338ca}
.it-sub{display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;margin-top:4px;font-size:14px;font-weight:700;color:#334155}
.it-own{font-size:14px;font-weight:800;color:#fff;border-radius:6px;padding:0 8px;line-height:22px;white-space:nowrap}
.ib-st.stop{background:#b45309}
.ib-st.end{background:#64748b}
.ib-st.tw{background:#475569}  /* 대기: .todo 는 업무처리 칸 이름이라 쓰지 않음 */
.ib-st.rv{background:#0e7490}
/* [150] 예약 칸 시작 날짜(크게) · 오늘/내일/n일 뒤 · 범위 줄 참고(작게) */
.it-when{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;margin:0 0 6px;color:#0e7490}
.it-when b{font-size:22px;font-weight:900;line-height:1.25}
.it-when.none b{font-size:18px;color:#64748b}
.it-rel{font-size:14px;font-weight:800;color:#fff;background:#0e7490;border-radius:999px;padding:0 10px;line-height:24px;white-space:nowrap}
.it-ref{font-size:14px;font-weight:700;color:#475569;margin:-2px 0 6px;overflow-wrap:anywhere}
/* [153] 지금 할 일·예약 한 쌍: 휴대폰은 위아래, PC(901px~)는 나란히 같은 높이, 내용이 많으면 칸 안에서만 스크롤 */
.it-pair{display:flex;flex-direction:column;gap:12px;margin-bottom:12px}
.it-pair .it-grp{margin-bottom:0}
.it-half{display:flex;flex-direction:column;min-width:0}
.it-half>.it-gh{flex-shrink:0} /* [207] PC 칸 높이 제한(78vh) 때 머리줄이 눌려 설명 줄이 밖으로 넘치지 않게 — 줄어드는 건 목록(.it-gb)만 */
.it-gb{flex:1 1 auto;min-height:0}
.it-gb:focus-visible{outline:3px solid #4338ca;outline-offset:-3px}
@media(min-width:901px){
.it-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:stretch}
.it-half{max-height:min(78vh,860px)}
.it-pair .it-fold{align-self:start} /* [161] 한쪽만 접으면 접힌 칸은 머리줄 높이만, 펼친 칸은 그대로 */
.it-gb{overflow-y:auto;overscroll-behavior:contain}
}
.it-date{margin-top:10px;padding:12px;border:2px solid #0e7490;border-radius:10px;background:#ecfeff;display:flex;flex-direction:column;gap:8px}
.it-drow{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:flex-end}
.it-dl{display:flex;flex-direction:column;gap:4px;font-size:14px;font-weight:800;color:#164e63;flex:1 1 150px;min-width:0}
.it-di{min-height:48px;border:2px solid #64748b;border-radius:10px;padding:8px 10px;font-size:16px;background:#fff;color:#0f172a;width:100%;min-width:0;box-sizing:border-box}
.it-dh{font-size:14px;font-weight:700;color:#164e63}
.it-dh.past{color:#b45309;font-weight:900}
.it-stall{font-size:14px;font-weight:900;color:#fff;background:#b91c1c;border-radius:999px;padding:0 10px;line-height:24px;white-space:nowrap}
.it-why{font-size:15px;font-weight:700;color:#92400e;background:#fffbeb;border:2px solid #fcd34d;border-radius:10px;padding:6px 10px;margin-top:8px;overflow-wrap:anywhere}
.it-warn{font-size:15px;font-weight:800;color:#b91c1c;margin-top:6px}
.it-row .gy-ln,.ib-main .gy-ln{font-size:15px;margin-top:6px}
.it-body{margin-top:8px;padding:10px 12px;border:1px solid #94a3b8;border-left:5px solid #334155;border-radius:8px;font-size:16px;line-height:1.6;white-space:pre-line;color:#0f172a;overflow-wrap:anywhere}
.it-acts{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
.it-b{min-height:44px;padding:8px 14px;border-radius:10px;border:2px solid #334155;background:#fff;color:#0f172a;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap}
.it-b:hover{border-color:#4338ca;color:#4338ca}
.it-b.mv{min-width:48px;padding:8px 10px;font-size:16px}
.it-b.out{border-color:#b91c1c;color:#b91c1c}
.it-b.go{background:#15803d;border-color:#15803d;color:#fff}
.it-b.stop{background:#b91c1c;border-color:#b91c1c;color:#fff}
.it-b.go:hover,.it-b.stop:hover{color:#fff;filter:brightness(.92)}
.it-b.tg{border-color:#94a3b8;color:#334155}
.it-b:disabled{opacity:.5;cursor:default}
.it-memo{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.it-note{flex:1 1 220px;min-width:0;min-height:48px;border:2px solid #64748b;border-radius:10px;padding:10px 12px;font-size:16px;background:#fff;color:#0f172a}
.it-pend{font-size:15px;font-weight:800;color:#312e81;margin-top:6px}
.it-pco{font-size:14px;font-weight:800;color:#7c2d12;background:#ffedd5;border:1px solid #fdba74;border-radius:6px;padding:0 8px;line-height:22px;white-space:nowrap}
.it-pcw{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin-top:8px}
.it-pcw>span{flex:1 0 100%;font-size:15px;font-weight:800;color:#334155}
.it-b.pc-on,.it-b.pc-on:disabled{background:#7c2d12;border-color:#7c2d12;color:#fff;opacity:1}
@media(max-width:900px){.ag-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.ag-cols{grid-template-columns:minmax(0,1fr)}}
/* [283] 본부팀 셋 + 담당 여섯 = 9명. 중간 폭은 3칸씩 세 줄, 그보다 좁으면 2칸 — 혼자 남는 마지막 카드는 가로로 눕혀 빈칸이 없게 */
@media(min-width:701px) and (max-width:900px){.ag-cards.hq3{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:700px){
.ag-cards.hq3>.ag-card:last-child:nth-child(odd){grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);grid-auto-rows:min-content;gap:0 14px;align-content:start}
.ag-cards.hq3>.ag-card:last-child:nth-child(odd)>*{grid-column:2;margin-bottom:7px}
.ag-cards.hq3>.ag-card:last-child:nth-child(odd)>.tm{grid-column:1;grid-row:1/span 14;align-self:stretch;aspect-ratio:auto;height:auto;min-height:130px;margin:-2px -2px 0}
.ag-cards.hq3>.ag-card:last-child:nth-child(odd)>.tm .tm-cl{position:absolute;left:0;top:0}
.ag-cards.hq3>.ag-card:last-child:nth-child(odd)>.ag-foot{margin-top:0;margin-bottom:0}
.ag-cards.hq3>.ag-card:last-child:nth-child(odd)>.tm-hib{grid-column:1/2;right:4px;margin:0}
}
@media(max-width:600px){
body{padding:10px}
.ag-top{padding:16px 0 20px}.ag-top h1{font-size:21px}
.ag-ref span{flex:1 1 160px}
.pc-row{flex-basis:100%;padding:12px 14px}
.todo-h{font-size:18px;padding:13px 14px}
.td-item{padding:14px 12px}
.ceo-f{padding:8px 12px}
.ceo-g{padding:10px 12px}
.cx-aux.dc-aux{max-width:none}
.dt-btns,.dc-btns,.tk-btns,.tk-memo{flex-direction:column;align-items:stretch}
.dt-btn,.dc-btn,.tk-btn,.dt-more,.dc-tg,.rp-tg{width:100%;justify-content:center}
.dt-note,.dc-note,.tk-note{flex:0 0 auto}
.dc{padding:12px 10px}
.ag-cards{gap:8px}
.ag-card{padding:11px 10px 10px;gap:7px}
.tm-hib{top:17px;right:16px}
.ag-av{width:26px;height:26px}.ag-name{font-size:16px}.ag-head{gap:7px}
.tm-scn{height:96px}
.ag-title{font-size:15px}
.ag-foot{flex-direction:column;gap:1px}
.ag-row.hd{display:none}
.ag-row{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"who t ev" "lt lt lt" "lr lr lr";gap:3px 8px;padding:10px 12px}
.ag-row .ag-t{grid-area:t;font-size:14px}.ag-row .ag-who{grid-area:who}.ag-row .ag-ev{grid-area:ev;justify-self:end}
.ag-row .ag-lt{grid-area:lt}.ag-row .ag-lr{grid-area:lr;font-size:14px}
.ag-row .ag-lr:empty{display:none}
.ib-box{padding:10px}
.tc-b{width:100%}.tc-stop,.tc-pz{flex:1 1 0}
.ib-box textarea{min-height:84px}
.ib-hint,.ib-key{display:none}
.ib-right{width:100%;margin-left:0;padding-right:64px} /* [133] 비서실장 둥근 버튼(오른쪽 아래 16+56px)이 보내기 버튼 끝을 덮지 않게 */
#main{padding-bottom:76px}
.ib-send{flex:1}
.it-acts{padding-right:52px}.it-find{padding-right:64px} /* [132-4] 비서실장 둥근 버튼(오른쪽 16~72px)이 줄 버튼·찾기 버튼을 덮지 않게 */
.it-q{flex-basis:160px}
.it-gh{padding:11px 12px}
.ib-item{padding:12px;gap:4px 8px}
.fold{padding:12px 14px}
.fold-t{font-size:18px}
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
  <div id="pcbar" class="pc-bar"></div>
  <div id="teamCtl" class="tc" aria-live="polite"></div>
  <section class="ag-sec"><div id="todo" class="todo"></div><div id="ceo" class="todo ceo" hidden></div></section>
  <section class="ag-sec"><h2>지시 보내기</h2>
    <div class="ib-box">
      <textarea id="ibText" maxlength="500" rows="3" aria-label="지시" placeholder="한 줄로 목표를 적어 주세요. 예: 점검해 줘"></textarea>
      <div class="ib-att">
        <button id="ibPic" class="ib-pic" type="button" aria-controls="ibThumbs"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 8.5A1.5 1.5 0 0 1 5.5 7h2.3l1.4-2h5.6l1.4 2h2.3A1.5 1.5 0 0 1 20 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17.5z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/></svg><span>사진 붙이기</span></button>
        <input id="ibFile" type="file" accept="image/*" multiple hidden>
        <div id="ibThumbs" class="ib-ths" role="list" aria-label="붙인 사진"></div>
        <span id="ibAttH" class="ib-atth">4장까지<span class="ib-atpc">, 화면 캡처는 Ctrl+V 로 바로 붙여넣기</span></span>
      </div>
      <div class="ib-bar">
        <span class="ib-hint">켜져 있는 컴퓨터가 15초 안에 가져갑니다. 두 컴퓨터가 켜져 있으면 먼저 가져간 쪽이 처리하고, 본부2팀은 먼저 켜진 컴퓨터 한 곳만 일합니다.</span>
        <span class="ib-right"><span id="ibCount" class="ib-cnt">남은 글자 500</span><span id="ibKey" class="ib-key">Ctrl+Enter</span><button id="ibSend" class="ib-send" type="button" disabled>보내기</button></span>
      </div>
      <p id="ibErr" class="ib-err" style="display:none"></p>
    </div>
  </section>
  <section class="ag-sec" id="ibSec"><h2>지시와 보고<span id="urH2" class="ur-n" hidden></span></h2><div id="inbox" class="ib-list"></div></section>
  <section class="ag-sec" id="colSec"><h2>할 일 목록 <small id="tasksAt"></small></h2><div id="cols" class="ag-cols"></div></section>
  <section class="ag-sec" id="itSec" style="display:none"><h2>할 일 목록<span id="urH2b" class="ur-n" hidden></span></h2>
    <form id="itFind" class="it-find" autocomplete="off" role="search"><input id="itQ" class="it-q" type="search" maxlength="40" enterkeyhint="search" aria-label="번호로 찾기" placeholder="옛 번호로 찾기 예: #101, [128], 134"><button id="itGo" class="it-b" type="submit">찾기</button></form>
    <div id="itFound" class="it-found" aria-live="polite" hidden></div>
    <div id="items"></div>
  </section>
  <section class="ag-sec" id="team"></section>
  <section class="ag-sec" id="usage" hidden></section>
  <section class="ag-sec" id="logsec"></section>
  <button id="secFab" class="sec-fab" type="button" aria-haspopup="dialog" aria-controls="secPanel" aria-expanded="false" aria-label="본부팀에 말하기, 오늘 브리핑" title="말하기"></button>
  <div id="secBg" class="sec-bg" hidden></div>
  <div id="secPanel" class="sec-pn" role="dialog" aria-labelledby="secTitle" hidden>
    <div class="sec-hd"><span id="secFace"></span><div class="sec-ht"><b id="secTitle">대표님 말씀</b><span id="secOn" class="sec-on"></span></div><button id="secX" class="sec-x" type="button">닫기</button></div>
    <div id="secIn" class="sec-in"><div id="secDay" class="sec-day"></div><div id="secBr" class="sec-br"></div><div id="secFt" class="sec-ft"></div><div id="secQa" class="sec-qa" aria-live="polite"></div></div>
    <form id="secForm" class="sec-ask" autocomplete="off">
      <div class="sec-chips" role="group" aria-label="자주 묻는 질문"><button class="sec-chip" type="button" data-q="오늘 할 일">오늘 할 일</button><button class="sec-chip" type="button" data-q="정할 것">정할 것</button><button class="sec-chip" type="button" data-q="막힌 일">막힌 일</button><button class="sec-chip" type="button" data-q="어제 끝난 일">어제 끝난 일</button><button class="sec-chip sec-chip-n" type="button" data-n="1">번호로 묻기</button></div>
      <div class="sec-row"><input id="secQ" class="sec-q" type="text" maxlength="500" enterkeyhint="send" aria-label="본부팀에 할 말" placeholder="예: 본부1팀 멈춰 줘"><button id="secAsk" class="sec-send" type="submit">보내기</button></div>
    </form>
  </div>
</div>
<script>
var PW='',PAGE_VER='__PAGE_VER__';
var COLORS={main:'#334155',bonbu2:'#1e3a8a',planner:'#7c3aed',analyst:'#0e7490',design:'#be185d',marketing:'#c2410c',scout:'#4d7c0f',qa:'#0f766e',secretary:'#854d0e'};
/* 담당별 모델·생각 깊이(원본 sites-tools/agents/*.md, 본부팀은 merge-settings.mjs — 바꾸면 여기도) */
var MODEL={main:'Opus · 아주 높음',bonbu2:'Opus · 아주 높음',planner:'Opus · 높음',design:'Opus · 높음',analyst:'Opus · 높음',marketing:'Sonnet · 중간',scout:'Haiku · 낮음',qa:'Opus · 높음',secretary:'Opus · 높음'};
/* [283] 본부3팀: 서버 b3 이 1이면 비서실장 카드(열쇠말 secretary 그대로)가 본부3팀이다 — 순서·이름·대화칸을 바꾼다. 0이면 모두 예전 그대로 */
var B3=1,B3_SET=0,B3_OLD=null,B3_ORD=['main','bonbu2','secretary','planner','design','marketing','analyst','qa','scout'];
function isSec(c){return !B3&&!!c&&c.agent==='secretary';}
function b3Sort(a){return a.slice().sort(function(p,q){var i=B3_ORD.indexOf(p.agent),j=B3_ORD.indexOf(q.agent);return (i<0?99:i)-(j<0?99:j);});}
function b3Name(r){return r&&r.agent==='secretary'?Object.assign({},r,{label:'본부3팀'}):r;}
function b3Set(d){
  var on=d.b3?1:0;
  if(on){d.cards=b3Sort((d.cards||[]).map(b3Name));d.log=(d.log||[]).map(b3Name);if(d.usage&&d.usage.rows)d.usage.rows=b3Sort(d.usage.rows.map(b3Name));}
  if(on===B3&&B3_SET)return;B3=on;B3_SET=1;
  var T=document.getElementById('secTitle'),F=document.getElementById('secFab'),Q=document.getElementById('secQ'),H=document.querySelector('.ib-hint');
  if(!B3_OLD)B3_OLD={t:'비서실장에게',f:'비서실장에게',q:'비서실장에게 할 말',p:'예: 지금 하던 일 멈춰 줘',h:H.textContent,m:MODEL.secretary};
  T.textContent=on?'대표님 말씀':B3_OLD.t;F.title=on?'말하기':B3_OLD.f;
  Q.setAttribute('aria-label',on?'본부팀에 할 말':B3_OLD.q);Q.placeholder=on?'예: 본부1팀 멈춰 줘':B3_OLD.p;
  H.textContent=on?B3_OLD.h.replace('본부2팀은','본부2·3팀은'):B3_OLD.h;
  MODEL.secretary=on?MODEL.main:B3_OLD.m;
  SC_SIG={};CEO_SIG='';drawFab(SEC_N);
}
function el(t,c,x){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=String(x);return e;}
function p2(n){return (n<10?'0':'')+n;}
function kst(ts){if(!ts)return '';var d=new Date(Number(ts)+9*3600000);return (d.getUTCMonth()+1)+'/'+d.getUTCDate()+' '+p2(d.getUTCHours())+':'+p2(d.getUTCMinutes());}
function ago(ms){if(ms<0)ms=0;var m=Math.floor(ms/60000);if(m<1)return '방금';if(m<60)return m+'분 전';var h=Math.floor(m/60);if(h<24)return h+'시간 전';return Math.floor(h/24)+'일 전';}
function span(ms){var m=Math.floor(ms/60000);if(m<1)return '';var h=Math.floor(m/60);if(!h)return m+'분';return h+'시간'+(m%60?' '+(m%60)+'분':'');}
function dur(ms){ms=Number(ms);if(!(ms>0))return '';var s=Math.round(ms/1000);if(s<60)return s+'초';var m=Math.floor(s/60);s=s%60;if(m<60)return m+'분'+(s?' '+s+'초':'');var h=Math.floor(m/60);m=m%60;return h+'시간'+(m?' '+m+'분':'');}
function color(a){return COLORS[a]||'#64748b';}
function testTag(){return el('span','ag-test','시험');}
function nn(v){return String(v==null?'':v).replace(/^\[|\]$/g,'');}
function short(l){l=String(l||'');return l==='비서실장'?'비서':l.replace(/팀$/,'');}  /* 작은 줄(8명)에 넉 자는 잘려서 비서실장은 '비서' */
function post(b){return fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)}).then(function(r){return r.json();});}
function lsGet(k){try{return JSON.parse(localStorage.getItem(k)||'{}')||{};}catch(e){return {};}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}
/* 입력 중인 칸이 있으면 그 구역은 다시 그리지 않는다(쓰던 글이 지워지지 않게) */
function typing(){if(IT_DRAG)return true;var a=document.activeElement;return !!(a&&/(^| )(dc-note|dt-note|tk-note|it-note|it-q|it-di)( |$)/.test(a.className||''));}
var IT_ON=false,IT_DRAG=false;  /* [132-4] 한 목록 스위치(서버 d.items·d.list), 끌어 옮기는 중엔 다시 그리지 않음 */
function reList(){if(IT_ON)renderItems(IB_LAST);else renderInbox(IB_LAST);}
var SHOW_TEST=false;
function vis(x){return SHOW_TEST||!x.test;}
/* 컴퓨터 상태 줄(맨 위): 일함 초록, 켜짐 파랑, 꺼짐 회색. 설명은 꺼짐일 때만 */
function drawPcBar(d,now){
  var w=document.getElementById('pcbar');if(!w)return;w.textContent='';
  var busy={};(d.cards||[]).forEach(function(c){var seen={};(c.working?(c.works||[]):[]).forEach(function(x){if(x.pc&&!seen[x.pc]){seen[x.pc]=1;(busy[x.pc]=busy[x.pc]||[]).push(short(c.label||c.agent));}});});
  (d.online||[]).forEach(function(o){
    var bl=busy[o.pc]||[],n=bl.length,cls=o.on?(n?'work':'wait'):'off';
    var r=el('div','pc-row '+cls);
    if(cls==='work')r.appendChild(el('i','ag-dot'));
    r.appendChild(el('b',null,o.pc));
    r.appendChild(el('span',null,o.on?(n?'일하는 중: '+bl.join('·')+' — 코드 창 끄지 마세요':'켜짐, 지시 기다리는 중 — 켜 두세요'):'꺼짐 (마지막 '+ago(now-o.ts)+')'));
    if(!o.on)r.appendChild(el('small',null,'지시를 보내도 켜질 때까지 대기합니다'));
    w.appendChild(r);
  });
}
/* [126] 팀 조종 줄(맨 위 컴퓨터 줄 바로 아래): 즉시 멈춤·일시정지/다시 시작, 마지막 활동, 도움이 필요해요([252]).
   누르면 확인 한 번 → 서버(op ctl) → 본부팀 채널이 3초 안에 읽고 하던 일을 끊은 뒤 '멈춤 완료'를 돌려준다 */
var TC_BUSY={};
function tcSend(c,action,btn){
  var lb=c.label||'본부팀';
  var ask=action==='stop'?lb+'이 하던 일을 지금 멈출까요?\n진행 중인 지시는 멈춤으로 바뀌고, 다시 시작을 누르면 이어서 합니다.':action==='pause'?lb+'을 일시정지할까요?\n하던 일은 마저 하고, 새 지시는 다시 시작을 누를 때까지 가져가지 않습니다.':action==='restart'?lb+'을 다시 시작할까요?'+(c.stopped_n?'\n멈춘 지시 '+c.stopped_n+'건을 대기 줄 맨 앞으로 되돌립니다.':''):'';
  if(ask&&!window.confirm(ask))return;
  TC_BUSY[c.team]=1;btn.disabled=true;btn.textContent=action==='stop'?'멈추는 중…':'바꾸는 중…';
  post({pw:PW,op:'ctl',team:c.team,action:action}).then(function(d){TC_BUSY[c.team]=0;if(!d||!d.ok){alert('보내지 못했습니다'+(d&&d.error?': '+d.error:''));}load();})
    .catch(function(){TC_BUSY[c.team]=0;alert('서버에 연결하지 못했습니다');load();});
}
/* [128] 잠근 곳: 본부팀이 고치려고 잡아 둔 사이트(세션이 적은 이름 그대로)와 배포 중 표시 */
function lockLine(c){
  var ls=c.locks||[];if(!c.team||!ls.length)return null;
  var x=el('div','tc-lk'),names=[];
  ls.forEach(function(l){if(l.kind==='deploy')return;var t=l.label+(l.inbox_id?' (#'+l.inbox_id+')':'');if(names.indexOf(t)<0)names.push(t);});
  if(names.length){x.appendChild(el('b',null,'잠근 곳'));x.appendChild(document.createTextNode(names.join(', ')));}
  ls.filter(function(l){return l.kind==='deploy';}).slice(0,1).forEach(function(l){var s=el('span','tc-dp');s.appendChild(el('b',null,'배포 중'));s.appendChild(document.createTextNode(l.label?l.label+' 올리는 중':'올리는 중'));x.appendChild(s);});
  return x;
}
/* [133] 단계 표시: "3/6 단계 · 단계 이름 · 약 20분 남음". 남은 분 = 올린 때 남은 분 - 그 뒤 흐른 분(0 아래면 곧) */
function stepLeft(p,now){if(p.eta_min==null)return null;return Math.round(Number(p.eta_min)-(now-Number(p.ts||now))/60000);}
function stepText(p,now){var l=stepLeft(p,now);return p.step+'/'+p.total+' 단계'+(p.label?' · '+p.label:'')+(l==null?'':l<=0?' · 곧 끝나요':' · 약 '+l+' 분 남음');}
function stepBar(p,now,pre,small){
  var w=el('div','sp'+(small?' sm':''));
  var bar=el('div','sp-bar');bar.setAttribute('role','img');bar.setAttribute('aria-label',p.total+'단계 중 '+p.step+'단계 진행 중');
  for(var i=1;i<=p.total;i++){var s=el('i',i<p.step?'d':i===p.step?'c':'');if(p.names&&p.names[i-1])s.title=i+'. '+p.names[i-1];bar.appendChild(s);}
  w.appendChild(bar);w.appendChild(el('span','sp-t',(pre||'')+stepText(p,now)));return w;
}
function stepBars(c,now,small){var ps=c.prog||[];if(!ps.length)return null;var w=el('div','sp-w');ps.slice(0,2).forEach(function(p){w.appendChild(stepBar(p,now,ps.length>1?'#'+p.id+' ':'',small));});return w;}
/* [252] 회색 한 줄: 스스로 살펴보는 중 / 대표님 기다리는 중(여러 건이면 첫 건 외 n건). 빨강(stall)은 스스로 해도 안 될 때만 */
function cwText(what){return '대표님 기다리는 중'+(what?': '+what:'');}
function gyLines(c,w){
  if(c.heal_text&&!c.stall&&!(c.ctl&&c.ctl.paused))w.appendChild(el('div','gy-ln',c.heal_text));
  var cw=c.ceo_wait||[];if(cw.length)w.appendChild(el('div','gy-ln',cwText(cw[0].what)+(cw.length>1?' 외 '+(cw.length-1)+'건':'')));
}
function drawTeamCtl(d,now){
  var w=document.getElementById('teamCtl');if(!w)return;
  var cs=(d.cards||[]).filter(function(c){return c.team&&c.ctl;});
  w.textContent='';
  cs.forEach(function(c){
    var k=c.ctl,pend=k.seq>k.ack&&k.stop_ts&&now-k.stop_ts<10*60000;
    var r=el('div','tc-row'+(c.stall?' stall':k.paused?' paused':''));r.style.borderLeftColor=c.stall?'#b91c1c':k.paused?'#b45309':color(c.agent);
    var i=el('div','tc-i'),h=el('div','tc-h');h.appendChild(document.createTextNode(c.label||c.agent));
    if(c.stall)h.appendChild(el('span','tc-tag','도움이 필요해요'));if(k.paused){var pt=el('span','tc-tag','일시정지 중');pt.style.background='#b45309';h.appendChild(pt);}
    i.appendChild(h);
    var st=c.stall?'스스로 다시 해 봐도 이어지지 않아요'
      :k.paused?'하던 일은 마저 하고, 새 지시는 가져가지 않아요'
      :c.working?'일하는 중'+(c.since&&span(now-c.since)?' ('+span(now-c.since)+'째)':'')
      :c.online?'켜짐'+onPc(c)+', 지시 기다리는 중':'꺼짐';
    i.appendChild(el('div','tc-s',st));gyLines(c,i);
    var sbl=sbLine(c,'tc-a');if(sbl)i.appendChild(sbl);
    if(c.working&&c.title)i.appendChild(el('div','tc-a','하는 일: '+cardTitle(c.title,c)));
    var sb=stepBars(c,now,false);if(sb)i.appendChild(sb);
    var lk=lockLine(c);if(lk)i.appendChild(lk);
    if(c.last_act)i.appendChild(el('div','tc-a','마지막 활동 '+ago(now-c.last_act)+' ('+kst(c.last_act)+')'));
    if(c.stopped_n&&!pend)i.appendChild(el('div','tc-a','멈춘 지시 '+c.stopped_n+'건 — 다시 시작을 누르면 이어서 합니다'));
    if(pend)i.appendChild(el('div','tc-pend',now-k.stop_ts<30000?'멈추는 중… 15초 안에 멈춥니다':'멈춤 확인이 아직 없어요(컴퓨터가 꺼져 있으면 멈출 일이 없습니다)'));
    else if(k.ack&&k.ack===k.seq&&k.ack_ts&&now-k.ack_ts<6*3600000)i.appendChild(el('div','tc-ok','멈춤 완료 '+kst(k.ack_ts)+(k.ack_pc?', '+k.ack_pc:'')));
    r.appendChild(i);
    var b=el('div','tc-b');
    var s1=el('button','tc-stop',pend?'멈추는 중…':'즉시 멈춤');s1.type='button';s1.disabled=!!(pend||TC_BUSY[c.team]);s1.onclick=function(){tcSend(c,'stop',s1);};
    /* 일시정지 중이거나 멈춘 지시가 있으면 같은 자리에 '다시 시작'(일시정지 풀기 + 멈춘 지시 되돌리기) */
    var go=!!(k.paused||c.stopped_n);
    var s2=el('button','tc-pz'+(go?' tc-go':''),go?'다시 시작'+(c.stopped_n?' ('+c.stopped_n+'건)':''):'일시정지');s2.type='button';s2.disabled=!!TC_BUSY[c.team];s2.onclick=function(){tcSend(c,go?'restart':'pause',s2);};
    b.appendChild(s1);b.appendChild(s2);r.appendChild(b);w.appendChild(r);
  });
}
/* [149 보정] 카드 제목: 채널 꼬리표 글("<channel source=…") 같은 기계 글은 빼고, 남는 게 없으면 무슨 일인지 짧게 */
function cardTitle(t,c){if(/<channel\b[^>]*kind="ask"/.test(String(t||'')))return '대표님 말씀에 답하기';t=String(t||'').replace(/<\/?(channel|agent-message|summary|task-notification)\b[^>]*>?/gi,' ').replace(/\s+/g,' ').trim();
  return t||(isSec(c)?'대표님과 대화':c&&c.team?'지시함 지시':'(제목 없음)');}
/* [154] 팀이 켜진 컴퓨터 이름("(사무실 컴)")과, 다른 컴퓨터가 대기 중이면 한 줄(한 번에 한 컴퓨터만 지시를 받음) */
function onPc(c){return c.team&&c.on_pc?'('+c.on_pc+')':'';}
function sbLine(c,cls,short){if(!c.team||!c.sb||!c.sb.length)return null;return el('div',cls,c.sb.join(', ')+'은 대기 중'+(short?'':c.on_pc?'('+c.on_pc+'이 3분 넘게 꺼지면 이어받음)':'(곧 이어받음)'));}
function card(c,now){
  var w=el('div','ag-card tk-hi '+(c.working?'on':'off'));w.style.borderLeftColor=color(c.agent);w.setAttribute('data-a',c.agent);
  w.appendChild(tmPic(c.agent,!!c.working,false,isDown(c)));
  /* [137] 카드를 누르면 그 팀 인사(목소리 + 영상 처음부터). 버튼은 키보드·화면 읽기용으로도 */
  var hb=el('button','tm-hib'+(HI.k===c.agent?' talk':''));hb.type='button';hb.style.setProperty('--c',color(c.agent));hb.innerHTML=SPK_SVG;
  hb.setAttribute('data-l',c.label||c.agent);hb.setAttribute('aria-label',(c.label||c.agent)+(HI.k===c.agent?' 인사 멈추기':' 인사 듣기'));hb.onclick=function(e){e.stopPropagation();hello(c.agent);};w.appendChild(hb);
  if(HI.k===c.agent)hiAttach(w,false);  /* [137 보정2] 말하는 중에 새로 그려도 자막·버튼·영상 유지 */
  w.onclick=function(e){if(e.target.closest&&e.target.closest('a,button,input,textarea,select,summary,details'))return;var sel=window.getSelection&&String(window.getSelection());if(sel)return;hello(c.agent);};
  var h=el('div','ag-head');var av=el('span','ag-av',c.team&&/\d/.test(c.label||'')?(c.label||'').replace(/\D/g,''):(c.label||c.agent||'?').charAt(0));av.style.background=color(c.agent);h.appendChild(av);
  var nm=el('span','ag-name',c.label||c.agent);if(c.test)nm.appendChild(testTag());h.appendChild(nm);w.appendChild(h);
  var st=el('div','ag-st');var b=el('span','ag-badge '+(c.working?'on':(c.online?'wait':'off')));b.appendChild(el('i','ag-dot'));b.appendChild(document.createTextNode(c.working?'일하는 중':(c.online?(isSec(c)?'켜짐, 대화 기다리는 중':'켜짐'+onPc(c)+', 지시 기다리는 중'):(c.team||c.agent==='secretary'?'꺼짐':'쉬는 중'))));st.appendChild(b);
  if(c.working&&c.since){var sp=span(now-c.since);st.appendChild(el('span','ag-el',sp?sp+'째':'방금 시작'));}
  var wk=c.works||[];if(wk.length>1)st.appendChild(el('span','ag-multi','동시에 '+wk.length+'건'));
  w.appendChild(st);
  var sbl=sbLine(c,'ag-k',1);if(sbl)w.appendChild(sbl);
  if(c.stall)w.appendChild(el('div','ag-stall','도움이 필요해요'));gyLines(c,w);
  if(c.last_act)w.appendChild(el('div','ag-k','마지막 활동 '+ago(now-c.last_act)+' ('+kst(c.last_act)+')'));
  var lk=lockLine(c);if(lk)w.appendChild(lk);
  var sb=stepBars(c,now,true);if(sb)w.appendChild(sb);
  if(!c.last_ts&&!c.title){w.appendChild(el('div','ag-none','아직 기록이 없습니다'));if(MODEL[c.agent])w.appendChild(el('div','ag-foot','모델 '+MODEL[c.agent]));return w;}
  var bx=el('div');bx.appendChild(el('div','ag-k',c.working?'하고 있는 일':'마지막 일'));
  if(wk.length>1){var ul=el('ul','ag-works');wk.forEach(function(x){var li=el('li');var sp2=span(now-x.since);li.appendChild(el('span',null,sp2?sp2+'째':'방금'));li.appendChild(document.createTextNode(cardTitle(x.title,c)));ul.appendChild(li);});bx.appendChild(ul);}
  else bx.appendChild(el('div','ag-title',cardTitle(c.title,c)));
  w.appendChild(bx);
  if(!c.working&&c.result)w.appendChild(el('div','ag-res','결과: '+c.result));
  var f=el('div','ag-foot');var t=el('span');t.appendChild(el('b',null,ago(now-c.last_ts)));t.appendChild(document.createTextNode(' '+kst(c.last_ts)));f.appendChild(t);
  if(c.pc)f.appendChild(el('span',null,c.pc));
  if(MODEL[c.agent])f.appendChild(el('span','ag-mdl','모델 '+MODEL[c.agent]));
  w.appendChild(f);
  return w;
}
/* 팀 캐릭터: 동글동글 사람 + 팀별 소품. 화면 160×100, 작은 그림은 가운데(인물)만 잘라 쓰고 책상·뒤 소품(.far)은 숨김 */
var TM_K='#1f2937',TM_SKIN='#fde2cc',TM_HAIR='#4a3426',TM_CACHE={},TM_EL={};
/* 팀 사진(team-photos.mjs → 서버가 여기 채움). 없는 팀은 SVG 그림 */
var TEAM_PHOTOS=${JSON.stringify(TEAM_PHOTOS)};
function tmS(w){return ' stroke="'+TM_K+'" stroke-width="'+(w||2)+'" stroke-linejoin="round" stroke-linecap="round"';}
function tmHand(x,y){return '<circle cx="'+x+'" cy="'+y+'" r="4.6" fill="'+TM_SKIN+'"'+tmS()+'/>';}
function tmSvg(a,on,mini){
  var C=color(a),K=TM_K,S=tmS;
  var far='',bun='',hair='<path d="M60.5 41 Q61 23 80 23 Q99 23 99.5 41 Q93 31 83 33 Q72 30 60.5 41Z" fill="'+TM_HAIR+'"'+S()+'/>',top='',desk='',front=tmHand(66,82)+tmHand(94,82);
  if(a==='main'||a==='bonbu2'){
    far='<rect x="110" y="44" width="42" height="30" rx="4" fill="#1e293b"'+S()+'/><rect x="114" y="48" width="34" height="22" rx="2" fill="'+(on?'#0ea5e9':'#475569')+'"/>'
      +'<g'+(on?' class="tm-scr"':' opacity=".35"')+' fill="#fff"><rect x="117" y="52" width="18" height="3" rx="1.5"/><rect x="117" y="58" width="26" height="3" rx="1.5"/><rect x="117" y="64" width="11" height="3" rx="1.5"/></g>'
      +(on?'<rect class="tm-cur" x="130" y="64" width="6" height="3" fill="#fde047"/>':'')+'<rect x="127" y="74" width="8" height="10" fill="#64748b"'+S()+'/>';
    top='<path d="M58 44 Q57 17 80 17 Q103 17 102 44" fill="none" stroke="'+K+'" stroke-width="4" stroke-linecap="round"/>'
      +'<rect x="53.5" y="37" width="9" height="15" rx="4" fill="'+C+'"'+S()+'/><rect x="97.5" y="37" width="9" height="15" rx="4" fill="'+C+'"'+S()+'/>'
      +'<path d="M58 52 Q59 61 70 60" fill="none"'+S(2.2)+'/><circle cx="71.5" cy="60" r="2.6" fill="#ef4444"'+S(1.5)+'/>';
    desk='<rect x="62" y="79" width="36" height="6" rx="2" fill="#e2e8f0"'+S(1.6)+'/>'
      +'<ellipse cx="30" cy="84" rx="15" ry="4" fill="#94a3b8"'+S()+'/><path d="M18 84 a12 11 0 0 1 24 0z" fill="#dc2626"'+S()+'/>'
      +'<path d="M30 74.5 q3.5 3.5 3 8.5 h-6 q-.5 -5 3 -8.5z M27 80.5 l-2.5 2.5 h2.5z M33 80.5 l2.5 2.5 h-2.5z" fill="#fff"/>';
    front=on?'<g class="tm-ty1">'+tmHand(70,80)+'</g><g class="tm-ty2">'+tmHand(90,80)+'</g>':tmHand(70,81)+tmHand(90,81);
  }else if(a==='planner'){
    far='<rect x="108" y="28" width="46" height="50" rx="4" fill="#e7c08f"'+S()+'/>'
      +'<rect x="113" y="33" width="15" height="15" fill="#fde047"'+S(1.5)+' transform="rotate(-5 120 40)"/><rect x="133" y="33" width="15" height="15" fill="#f9a8d4"'+S(1.5)+' transform="rotate(4 140 40)"/>'
      +'<rect x="113" y="55" width="15" height="15" fill="#86efac"'+S(1.5)+' transform="rotate(3 120 62)"/>'
      +'<rect'+(on?' class="tm-pit"':'')+' x="133" y="55" width="15" height="15" fill="#93c5fd"'+S(1.5)+'/>'
      +'<circle cx="120" cy="35" r="1.6" fill="#dc2626"/><circle cx="140" cy="35" r="1.6" fill="#dc2626"/><circle cx="120" cy="57" r="1.6" fill="#dc2626"/>';
    bun='<circle cx="80" cy="20" r="7.5" fill="'+TM_HAIR+'"'+S()+'/>';
    desk='<rect x="22" y="76" width="22" height="8" rx="1.5" fill="#fde047"'+S(1.6)+'/><rect x="24" y="70" width="18" height="7" rx="1.5" fill="#f9a8d4"'+S(1.6)+'/>';
    front='<rect x="55" y="76" width="15" height="4.5" rx="2" fill="'+C+'"'+S(1.5)+' transform="rotate(-25 62 78)"/>'+tmHand(64,82)
      +'<g'+(on?' class="tm-hold"':'')+'><rect x="99" y="48" width="12" height="12" fill="#93c5fd"'+S(1.5)+' transform="rotate(10 105 54)"/>'+tmHand(102,61)+'</g>';
  }else if(a==='design'){
    far='<path d="M117 94 L125 30 M149 94 L141 30" stroke="#92400e" stroke-width="3" stroke-linecap="round"/>'
      +'<rect x="110" y="30" width="44" height="38" rx="2" fill="#fff"'+S()+'/><circle cx="145" cy="39" r="4.5" fill="#facc15"/>'
      +'<path d="M111.5 67 Q123 53 134 61 Q143 55 152.5 63 V67Z" fill="#86efac"/>'
      +'<path'+(on?' class="tm-paint"':'')+' d="M116 47 q6 -7 12 0 t12 0" fill="none" stroke="'+C+'" stroke-width="3.5" stroke-linecap="round" pathLength="1" stroke-dasharray="1"/>';
    hair='<path d="M61 41 Q61 24 80 24 Q99 24 99 41 Q96 34 89 33 L86 36 L83 33 L77 36 L74 33 Q65 33 61 41Z" fill="'+TM_HAIR+'"'+S()+'/>';
    top='<ellipse cx="77" cy="25" rx="20" ry="7.5" fill="'+C+'"'+S()+' transform="rotate(-8 77 25)"/><circle cx="76" cy="16.5" r="2.6" fill="'+C+'"'+S(1.8)+'/>';
    front='<path d="M37 66 Q37 55 50 55 Q63 55 63 63 Q63 70 56 69 Q52 68 51 72 Q50 76 44 75 Q37 74 37 66Z" fill="#fde68a"'+S()+'/>'
      +'<circle cx="43" cy="62" r="2.3" fill="#ef4444"/><circle cx="49.5" cy="59.5" r="2.3" fill="#3b82f6"/><circle cx="56" cy="61.5" r="2.3" fill="#22c55e"/><circle cx="43.5" cy="69" r="2.3" fill="'+C+'"/>'
      +tmHand(58,72)+'<g'+(on?' class="tm-brush"':'')+' style="transform-origin:104px 64px"><path d="M104 64 L116 45" stroke="#92400e" stroke-width="3" stroke-linecap="round"/><circle cx="117" cy="43" r="3.2" fill="'+C+'"'+S(1.5)+'/>'+tmHand(104,64)+'</g>';
  }else if(a==='analyst'){
    far='<rect x="108" y="30" width="46" height="50" rx="4" fill="#fff"'+S()+'/><path d="M114 36 V74 H149" stroke="#64748b" stroke-width="1.8" fill="none"/>'
      +'<rect class="'+(on?'tm-bar ':'')+'b1" x="118" y="58" width="6" height="16" fill="'+C+'"/><rect class="'+(on?'tm-bar ':'')+'b2" x="127" y="49" width="6" height="25" fill="#f59e0b"/>'
      +'<rect class="'+(on?'tm-bar ':'')+'b3" x="136" y="42" width="6" height="32" fill="'+C+'"/><rect class="'+(on?'tm-bar ':'')+'b4" x="145" y="53" width="6" height="21" fill="#f59e0b"/>';
    top='<path d="M81 23.5 q1 -7 7 -6.5" fill="none"'+S(2.2)+'/>';
    var mg='<path d="M58 68 L65 55" stroke="#92400e" stroke-width="4.5" stroke-linecap="round"/><circle cx="71" cy="46" r="9.5" fill="#e0f2fe" fill-opacity=".55"'+S(2.6)+'/>'
      +(on?'<circle cx="72" cy="46" r="4.2" fill="'+K+'"/><circle cx="73.5" cy="44.5" r="1.4" fill="#fff"/>':'')+tmHand(58,68);
    front=(on?'<g class="tm-mag">'+mg+'</g>':'<g transform="rotate(-70 58 68)">'+mg+'</g>')+tmHand(94,82);
  }else if(a==='marketing'){
    far=on?'<g class="tm-pop" style="transform-origin:124px 40px"><path d="M128 12 h22 a6 6 0 0 1 6 6 v10 a6 6 0 0 1 -6 6 h-18 l-6 6 v-6 a6 6 0 0 1 -4 -6 v-10 a6 6 0 0 1 6 -6z" fill="#fff"'+S()+'/>'
      +'<text x="139" y="27.5" text-anchor="middle" font-size="10" font-weight="900" fill="'+C+'">새 글!</text></g>':'';
    hair='<path d="M58.5 52 Q55 22 80 22 Q105 22 101.5 52 Q99 38 93 32 Q82 37 67 31 Q61 38 58.5 52Z" fill="'+TM_HAIR+'"'+S()+'/>';
    desk='<g transform="rotate(-8 34 76)"><rect x="21" y="63" width="25" height="21" rx="1.5" fill="#fff"'+S(1.8)+'/><path d="M25 68 h17 M25 72 h17 M25 76 h10" stroke="#94a3b8" stroke-width="1.6"/></g>';
    front=tmHand(62,82)+'<g'+(on?' class="tm-mega"':'')+' style="transform-origin:101px 64px"><rect x="98.5" y="55" width="5" height="9" fill="'+K+'"/>'
      +'<path d="M94 51 L114 39 L119 58 L96 57Z" fill="#fbbf24"'+S()+'/><ellipse cx="116.5" cy="48.5" rx="3.5" ry="10" transform="rotate(-15 116.5 48.5)" fill="#f59e0b"'+S()+'/>'+tmHand(101,64)+'</g>';
  }else if(a==='scout'){
    desk='<path d="M38 68 L44 59" stroke="#94a3b8" stroke-width="3.5" stroke-linecap="round"/><circle cx="45" cy="57" r="3.2" fill="none" stroke="#94a3b8" stroke-width="2.6"/>'
      +'<rect x="16" y="68" width="30" height="16" rx="2" fill="#dc2626"'+S()+'/><path d="M25 68 v-4 h12 v4" fill="none"'+S(2.2)+'/><path d="M16 74 H46" stroke="'+K+'" stroke-width="1.6"/>';
    hair='<path d="M61 42 Q61 33 66 30 L94 30 Q99 33 99 42 Q94 34 80 35 Q66 34 61 42Z" fill="'+TM_HAIR+'"'+S()+'/>';
    top='<path d="M64 30 Q64 13 80 13 Q96 13 96 30Z" fill="'+C+'"'+S()+'/><path d="M64.6 25.5 H95.4" stroke="#facc15" stroke-width="3.2"/><ellipse cx="80" cy="30" rx="25" ry="5" fill="'+C+'"'+S()+'/>';
    var tl='<rect x="86" y="41.5" width="14" height="9" rx="1.5" fill="#b45309"'+S()+'/><rect x="99" y="40" width="12" height="12" rx="1.5" fill="#d97706"'+S()+'/>'
      +'<rect x="110" y="38.5" width="8" height="15" rx="2" fill="#78350f"'+S()+'/>'+tmHand(98,55);
    front=tmHand(66,82)+(on?'<g class="tm-tele" style="transform-origin:88px 46px">'+tl+'</g>':'<g transform="rotate(38 88 46)">'+tl+'</g>');
  }else if(a==='qa'){
    /* 검수: 뒤에 사이트 화면(점검 칸 3개, 일할 때 마지막 칸에 체크가 그려짐) + 안경 + 손에 체크리스트 */
    far='<rect x="108" y="28" width="46" height="52" rx="4" fill="#fff"'+S()+'/><path d="M108 37 H154" stroke="'+K+'" stroke-width="1.8"/><circle cx="113" cy="32.5" r="1.6" fill="#f87171"/><circle cx="118" cy="32.5" r="1.6" fill="#facc15"/>'
      +'<rect x="113" y="43" width="8" height="8" rx="1.5" fill="none" stroke="#64748b" stroke-width="1.6"/><rect x="113" y="56" width="8" height="8" rx="1.5" fill="none" stroke="#64748b" stroke-width="1.6"/><rect x="113" y="69" width="8" height="8" rx="1.5" fill="none" stroke="#64748b" stroke-width="1.6"/>'
      +'<path d="M125 47 h24 M125 60 h20 M125 73 h22" stroke="#cbd5e1" stroke-width="2.4" stroke-linecap="round"/>'
      +'<path d="M114.5 47 l2 2.2 l4 -4.6 M114.5 60 l2 2.2 l4 -4.6" fill="none" stroke="'+C+'" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>'
      +(on?'<path class="tm-paint" d="M114.5 73 l2 2.2 l4 -4.6" fill="none" stroke="'+C+'" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1"/>':'');
    top='<g fill="#fff" fill-opacity=".35"'+S(1.8)+'><circle cx="72" cy="46" r="5.6"/><circle cx="88" cy="46" r="5.6"/></g><path d="M77.6 46 h4.8"'+S(1.8)+'/>';
    var cb='<rect x="38" y="58" width="24" height="29" rx="2.5" fill="#fef3c7"'+S()+'/><rect x="45" y="55" width="10" height="5" rx="1.5" fill="#94a3b8"'+S(1.5)+'/>'
      +'<path d="M42 66 l1.6 1.8 l3 -3.4 M42 73 l1.6 1.8 l3 -3.4 M42 80 l1.6 1.8 l3 -3.4" fill="none" stroke="'+C+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      +'<path d="M49 66.5 h9 M49 73.5 h9 M49 80.5 h7" stroke="#64748b" stroke-width="1.6"/>'+tmHand(62,74);
    front=(on?'<g class="tm-hold">'+cb+'</g>':cb)+tmHand(94,82);
  }
  var face='<ellipse cx="66.5" cy="52" rx="3.6" ry="2.3" fill="#fb7185" opacity=".5"/><ellipse cx="93.5" cy="52" rx="3.6" ry="2.3" fill="#fb7185" opacity=".5"/>'
    +(on?'<g class="tm-eye"><circle cx="72" cy="46" r="2.8" fill="'+K+'"/><circle cx="88" cy="46" r="2.8" fill="'+K+'"/><circle cx="73" cy="45" r=".9" fill="#fff"/><circle cx="89" cy="45" r=".9" fill="#fff"/></g>'
      +'<path d="M77 53.5 q3 3 6 0" fill="none"'+S(1.8)+'/>'
      :'<path d="M68.5 46 q3.5 3 7 0 M84.5 46 q3.5 3 7 0" fill="none"'+S()+'/><ellipse cx="80" cy="55" rx="1.8" ry="2.2" fill="'+K+'"/>');
  var br=on?'':' class="tm-br"';
  var chr='<g'+br+'><path d="M57 104 Q57 64 80 63 Q103 64 103 104Z" fill="'+C+'"'+S()+'/><path d="M74 64.5 L80 71 L86 64.5" fill="none" stroke="#fff" stroke-width="2" stroke-linejoin="round"/>'
    +'<circle cx="60" cy="46" r="4.5" fill="'+TM_SKIN+'"'+S()+'/><circle cx="100" cy="46" r="4.5" fill="'+TM_SKIN+'"'+S()+'/>'+bun
    +'<circle cx="80" cy="44" r="20" fill="'+TM_SKIN+'"'+S()+'/>'+face+hair+top+'</g>';
  var tbl='<g class="far"><rect x="6" y="84" width="148" height="20" rx="4" fill="#c98b5a"'+S()+'/><path d="M10 90 H150" stroke="#a86b3f" stroke-width="2"/>'+desk+'</g>';
  var over=on?'<g><rect x="94" y="3" width="28" height="15" rx="7.5" fill="#fff"'+S(1.8)+'/><path d="M99 17.2 l-3 5 l8 -5" fill="#fff"'+S(1.8)+'/><path d="M98.5 17.2 h6" stroke="#fff" stroke-width="2.4"/>'
      +'<circle class="tm-d" cx="101" cy="10.5" r="2.3" fill="'+C+'"/><circle class="tm-d d2" cx="108" cy="10.5" r="2.3" fill="'+C+'"/><circle class="tm-d d3" cx="115" cy="10.5" r="2.3" fill="'+C+'"/></g>'
    :'<g class="tm-z" fill="#475569" font-weight="900" font-family="sans-serif"><text x="101" y="25" font-size="9">z</text><text class="z2" x="107" y="18" font-size="11">z</text><text class="z3" x="114" y="11" font-size="13">Z</text></g>';
  return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="'+(mini?'34 2 92 92':'0 0 160 100')+'" aria-hidden="true" focusable="false">'
    +'<g class="far">'+far+'</g>'+chr+tbl+'<g'+br+'>'+front+'</g>'+over+'</svg>';
}
/* 같은 상태면 만든 글을 다시 쓰고, --t 로 움직임 위치를 시계에 맞춘다(다시 그려도 처음부터 다시 시작하지 않음) */
/* 지시 #71: 4:3 사진(1104×828)에서 얼굴 가운데 위치(가로·세로 비율). 접힌 줄 동그라미만 이 값으로 맞춘다 */
var TM_FACE={main:[.58,.29],bonbu2:[.6,.21,2.5],planner:[.5,.26,2],design:[.58,.29],analyst:[.545,.3],marketing:[.62,.29],scout:[.53,.23,2.2],qa:[.61,.155,3.75],secretary:[.51,.21,2]};  /* [가로,세로,배율(없으면 1.5)]. 검수팀은 전신 사진이라 2.5배 더(3.75), 본부2팀은 사장님 사진이 영상 첫 장면(전신)이라 TV_FACE 와 같은 값([160]), 기획·스킬은 머리가 사진 위 끝에 붙어 1.5배로는 얼굴이 위로 쏠려서 2·2.2. 비서실장(지시 #87)은 허리 위 사진이라 2배 */
/* 비서실장(지시 #86 [115]): 사진이 오기 전까지 수첩+시계 그림 얼굴. 사장님 사진을 올리면 loadOwnPhotos 가 덮어쓴다(그때 TM_FACE.secretary 에 얼굴 위치를 넣는다) */
var SEC_ICON='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120"><rect width="160" height="120" fill="#fbe7b5"/><g transform="translate(76 56) scale(1.32)"><rect x="-22" y="-30" width="44" height="58" rx="6" fill="#854d0e"/><rect x="-16" y="-24" width="34" height="46" rx="3" fill="#fff"/><path d="M-10 -13h20M-10 -3h20M-10 7h11" stroke="#854d0e" stroke-width="3.4" stroke-linecap="round"/><path d="M7 -30v15l4.5-3.5 4.5 3.5v-15z" fill="#dc2626"/><circle cx="19" cy="20" r="13" fill="#fff" stroke="#854d0e" stroke-width="4"/><path d="M19 12.5v8l5.5 3.5" fill="none" stroke="#854d0e" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/></g></svg>');
if(!TEAM_PHOTOS.secretary)TEAM_PHOTOS.secretary=SEC_ICON;
function faceOf(a){return TEAM_PHOTOS[a]===SEC_ICON?[.5,.5,1]:TV_POSTER[a]&&TV_FACE[a]?TV_FACE[a]:TM_FACE[a];}
/* [149] 꺼짐 = 컴퓨터·세션이 꺼진 본부팀·비서실장(카드 상태 글이 "꺼짐"인 경우와 같음) */
function isDown(c){return !c.working&&!c.online&&!!(c.team||c.agent==='secretary');}
function tmPhoto(a,on,mini,down){
  var s=el('span','tm tm-ph '+(mini?'tm-pm':'tm-pb')+' '+(on?'on':'off')+(down?' down':''));s.setAttribute('aria-hidden','true');
  s.style.setProperty('--c',color(a));s.style.setProperty('--cg',color(a)+'80');
  if(mini&&TEAM_PHOTOS[a]&&!OWN_PH[a]&&!TV_POSTER[a]&&TEAM_PHOTOS[a]!==SEC_ICON)s.className+=' def';  /* [149 보정] 사장님 사진이 오기 전 기본 사진(정사각형): 얼굴 위치 값은 사장님 사진용이라 쓰지 않고 위쪽 가운데로 */
  var F=faceOf(a);if(mini&&F){s.style.setProperty('--fx',F[0]);s.style.setProperty('--fy',F[1]);if(F[2])s.style.setProperty('--z',F[2]);}
  var cl=el('span','tm-cl');if(TEAM_PHOTOS[a]){var im=el('img');im.alt='';im.width=320;im.height=240;im.decoding='async';im.src=TEAM_PHOTOS[a];cl.appendChild(im);}
  else{var fb=el('span','tm-fb');fb.innerHTML=TM_CACHE[a+'|fb|'+(on?1:0)+'|'+(mini?1:0)]||(TM_CACHE[a+'|fb|'+(on?1:0)+'|'+(mini?1:0)]=tmSvg(COLORS[a]?a:'',on,mini));cl.appendChild(fb);}  /* [160] 사진 없이 영상만 있는 팀: 영상이 돌기 전(휴대폰 저전력·자동 재생 막힘)엔 빈 회색 대신 그림 */
  s.appendChild(cl);  /* [137] 사진 없이 영상만 있는 팀도 일하는 중엔 이 틀(영상) */
  var bd=el('span','tm-bd');
  if(on){if(!mini)bd.appendChild(document.createTextNode('작업 중'));var dt=el('span','tm-dots');dt.appendChild(el('i'));dt.appendChild(el('i'));dt.appendChild(el('i'));bd.appendChild(dt);}
  else bd.appendChild(document.createTextNode(down?'꺼짐':mini?'Zz':'쉬는 중 Zzz'));
  s.appendChild(bd);return s;
}
function tmPic(a,on,mini,down){
  down=!on&&!!down;tvPoster(a);
  var k=a+'|'+(on?1:0)+'|'+(mini?1:0)+'|'+(down?1:0)+'|'+(on&&tvAuto(a)?tvSrc(a):'');
  /* 사진: 같은 상태면 만든 요소를 그대로 다시 붙인다(사진을 다시 읽지 않아 깜빡이지 않음) */
  if(TEAM_PHOTOS[a]||(on&&tvAuto(a))){var p=TM_EL[k]||(TM_EL[k]=tmPhoto(a,on,mini,down));var t0=((window.performance&&performance.now)?performance.now():0)/1000;p.style.setProperty('--t',(-t0).toFixed(2)+'s');
    if(on&&tvAuto(a)){var vc=p.querySelector('.tm-cl'),vv=tvGet(a);vv._want=true;vv.autoplay=true;if(vv.parentNode!==vc)vc.appendChild(vv);}  /* [137 보정] 같은 영상 요소를 옮겨 붙임(다시 받지 않고 재생 위치 유지) */
    tvKick(p);return p;}
  if(!TM_CACHE[k])TM_CACHE[k]=tmSvg(COLORS[a]?a:'',on,mini);
  var s=el(mini?'span':'div','tm '+(mini?'tm-mini':'tm-scn')+' '+(on?'on':'off')+(down?' down':''));s.innerHTML=TM_CACHE[k];
  var t=((window.performance&&performance.now)?performance.now():0)/1000;s.style.setProperty('--t',(-t).toFixed(2)+'s');
  if(on&&!mini)s.style.background=color(a)+'26';
  if(mini&&on)s.firstChild.style.background=color(a)+'2e';
  return s;
}
/* 팀(기본 접힘): 접힌 줄에 지금 일하는 팀 이름 */
var TEAM_OPEN=false;
function foldBtn(open,title,sub,on,fn){
  var b=el('button','fold'+(open?' open':''));b.type='button';b.setAttribute('aria-expanded',open?'true':'false');
  b.appendChild(el('span','fold-t',title));if(sub)b.appendChild(el('span','fold-s'+(on?' on':''),sub));
  b.appendChild(el('span','fold-a',open?'▲ 접기':'▼ 펼치기'));b.onclick=fn;return b;
}
/* 사장님 사진(로그인 뒤 서버에서 받음, 지시 #45) — 있으면 기본 사진 대신 쓴다 */
var TP_DONE=false,TP_SEEN=null;
function loadOwnPhotos(tp){if(tp!=null&&tp!==TP_SEEN){TP_SEEN=tp;TP_DONE=false;}if(TP_DONE)return;TP_DONE=true;post({pw:PW,op:'tphotos'}).then(function(r){if(!r||!r.ok||!r.map)return;Object.keys(r.map).forEach(function(a){post({pw:PW,op:'file',id:r.map[a]}).then(function(f){if(!f||!f.ok)return;TEAM_PHOTOS[a]='data:'+f.mime+';base64,'+f.data;OWN_PH[a]=1;delete TV_POSTER[a];TM_EL={};if(LAST_D)drawTeam(LAST_D,Number(LAST_D.now)||Date.now());if(a==='secretary')drawFab(SEC_N);if(B3)SC_SIG={};});});}).catch(function(){TP_DONE=false;});}
/* [137] 팀 카드 영상: 서버가 준 주소(파일 번호 + 서명). 일하는 팀 카드에서만 그때 만들고 불러온다 */
var TEAM_VIDEOS={},TV_SEEN=null,SRV_OFF=0;
var TV_FACE={main:[.58,.3],bonbu2:[.6,.21,2.5]};  /* 접힌 줄 동그라미에서 영상 속 얼굴 위치(본부2팀 영상은 전신이라 2.5배) */
function loadVideos(tv){
  if(tv==null||tv===TV_SEEN)return;TV_SEEN=tv;
  if(!tv){TEAM_VIDEOS={};TM_EL={};return;}
  post({pw:PW,op:'tvideos'}).then(function(r){if(!r||!r.ok)return;TEAM_VIDEOS=r.map||{};TM_EL={};if(LAST_D)drawTeam(LAST_D,Number(LAST_D.now)||Date.now());}).catch(function(){TV_SEEN=null;});
}
function tvSrc(a){var v=TEAM_VIDEOS[a];return v&&v.id&&v.t?'/dashboard/company/tv/'+v.id+'.mp4?t='+v.t:'';}
/* 휴대폰 데이터 접속(데이터 절약·2g/3g·셀룰러)이면 영상 대신 사진(+ 원래 있던 천천히 확대) */
function lowData(){var c=navigator.connection||navigator.mozConnection||navigator.webkitConnection;if(!c)return false;return !!(c.saveData||/2g|3g/.test(String(c.effectiveType||''))||c.type==='cellular');}
function lessMotion(){return !!(window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches);}
function tvAuto(a){return !!tvSrc(a)&&!lowData()&&!lessMotion();}
/* [137 보정] 팀·주소마다 영상 요소 하나. 접힌 줄 동그라미와 펼친 카드가 같은 요소를 번갈아 쓴다(동시에 보이는 일 없음) → 화면을 열 때 팀당 한 번만 받는다 */
var TV_EL={};
function tvGet(a){var src=tvSrc(a),k=a+'|'+src;return TV_EL[k]||(TV_EL[k]=tvMake(a));}
function tvMake(a){
  var v=document.createElement('video');
  v.muted=true;v.defaultMuted=true;v.setAttribute('muted','');v.playsInline=true;v.setAttribute('playsinline','');v.setAttribute('webkit-playsinline','');
  v.loop=true;v.preload='none';v.setAttribute('preload','none');v.setAttribute('aria-hidden','true');v.setAttribute('disablepictureinpicture','');v.tabIndex=-1;
  v._want=false;
  var F=TV_FACE[a];if(F){v.style.setProperty('--fx',F[0]);v.style.setProperty('--fy',F[1]);v.style.setProperty('--z',F[2]||1.5);}  /* 얼굴 위치 값은 동그라미(.tm-pm) 안에서만 쓰인다 */
  v.addEventListener('playing',function(){v.classList.add('tv-on');});
  v.addEventListener('error',function(){v.classList.remove('tv-on');v._want=false;});
  v.src=tvSrc(a);return v;
}
/* [149] 사진이 없고 영상만 있는 팀(본부2팀): 영상 첫 장면을 사진으로 한 번 뽑아 쓴다 — 쉬는 중·꺼짐에도 만화 대신 같은 사람 사진.
   뽑은 사진은 이 브라우저에 보관(영상 번호별)해서 다음부터는 영상을 받지 않는다. 휴대폰 데이터 접속이면 뽑지 않음(그림 그대로) */
var TV_POSTER={},TV_PB={},OWN_PH={};
function tvPoster(a){
  if(TEAM_PHOTOS[a]&&!TV_POSTER[a])return;var v0=TEAM_VIDEOS[a],src=tvSrc(a);if(!src||!v0)return;
  var key='tvp-'+a+'-'+v0.id;if(TV_PB[key])return;TV_PB[key]=1;
  var put=function(d){if(TEAM_PHOTOS[a]&&!TV_POSTER[a])return;TEAM_PHOTOS[a]=d;TV_POSTER[a]=1;TM_EL={};if(LAST_D)setTimeout(function(){drawTeam(LAST_D,Number(LAST_D.now)||Date.now());},0);};
  try{var sv=localStorage.getItem(key);if(sv&&sv.indexOf('data:image/')===0){put(sv);return;}}catch(e){}
  if(lowData())return;
  var v=document.createElement('video');v.muted=true;v.defaultMuted=true;v.setAttribute('muted','');v.playsInline=true;v.setAttribute('playsinline','');v.preload='auto';
  var done=false,tries=0,grab=function(){if(done||v.readyState<2||!v.videoWidth)return;
    try{var c=document.createElement('canvas');c.width=v.videoWidth;c.height=v.videoHeight;var g=c.getContext('2d');g.drawImage(v,0,0);
      /* [160] 아이폰은 첫 장면이 그려지기 전에 까만(빈) 그림을 줄 때가 있다 → 까맣거나 비면 다음 장면에서 다시(최대 8번). 까만 그림을 보관해 두면 계속 까맣게 보임 */
      var px=g.getImageData(0,0,c.width,c.height).data,sum=0,n=0;for(var i=0;i<px.length;i+=4*97){sum+=px[i]+px[i+1]+px[i+2];n++;}
      if(n&&sum/n<24&&++tries<8)return;
      done=true;var d=c.toDataURL('image/jpeg',.86);
      if(d.length>1000){try{localStorage.setItem(key,d);}catch(e){}put(d);}}catch(e){done=true;}
    v._want=false;try{v.pause();v.removeAttribute('src');v.load();}catch(e){}drop();};
  v.setAttribute('aria-hidden','true');v.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  var drop=function(){if(v.parentNode)v.parentNode.removeChild(v);};
  v.addEventListener('loadeddata',grab);v.addEventListener('playing',function(){setTimeout(grab,60);});v.addEventListener('timeupdate',grab);v.addEventListener('error',function(){done=true;v._want=false;drop();});
  v._want=true;v._pg=1;v.src=src;if(document.body)document.body.appendChild(v);tvPlay(v);
}
/* [160] 자동 재생이 막힌 휴대폰(아이폰 저전력 모드 등 — 소리 없는 영상도 누르기 전엔 못 틂): 막히면 화면을 처음 누를 때 다시 튼다(누른 순간엔 허락됨) */
var TV_WAIT=[],TV_WOK=false;
function tvPlay(v){var r;try{r=v.play();}catch(e){tvWake(v);return;}if(r&&r.catch)r.catch(function(e){if(!e||e.name!=='AbortError')tvWake(v);});}
function tvWake(v){if(TV_WAIT.indexOf(v)<0)TV_WAIT.push(v);if(TV_WOK)return;TV_WOK=true;
  var ev=['touchend','click','keydown'],go=function(){TV_WOK=false;ev.forEach(function(t){document.removeEventListener(t,go,true);});
    var l=TV_WAIT;TV_WAIT=[];l.forEach(function(x){if(x._want&&x.paused&&(x.isConnected||x._pg))tvPlay(x);});};
  ev.forEach(function(t){document.addEventListener(t,go,true);});}
/* 다시 그릴 때 떼었다 붙인 영상은 브라우저가 멈추므로 이어서 재생 */
function tvKick(p){var v=p.querySelector('video');if(!v||!v._want)return;setTimeout(function(){if(v._want&&v.paused&&v.isConnected)tvPlay(v);},0);}
/* ---- 카드 인사(목소리): "안녕하세요, ○○입니다" + 지금 하는 일(쉬는 중이면 마지막 일) + 몇 분째. 16초 안 ---- */
var HI={k:null,end:null,t:0,ac:null,src:null},TTS_SRV=true,HI_MAX=18;  /* 2026-12-20 [169] 인사가 120자까지 늘어 16→18초 */
/* [137 보정] 제목 → 말하기 좋은 짧은 말. 앞의 명령 투("git pull 하고,")·번호·옛 번호·괄호·파일 이름은 빼고,
   길면 낱말 단위로 자른 뒤 끝의 조사·연결 어미 낱말("…을", "…하고")을 떼어 {t, cut} 로 돌려준다(잘렸으면 "○○ 등의 일") */
var SAY_MAX=34;
function sayTitle(t){
  t=String(t||'');var ell=/…|\.\.\./.test(t);
  t=t.replace(/<[^>]*>/g,' ').replace(/…|\.\.\./g,' ');
  /* "…겹치지 않는 일부터 해: [131] 할 일, [121] 할 일" 꼴이면 쌍점 뒤(실제 할 일)만 */
  var ci=t.search(/[:：]/);if(ci>=0){
    /* [149] 쌍점 앞이 일 이름("비서실장 만들기: ① …")이면 앞을, 지시 투("…부터 해:")나 짧은 머리("왜:")면 뒤를 */
    var bf=t.slice(0,ci).replace(/지시\s*#\s*\d+|\[[^\]]*\]|#\d+|\([^)]*\)/g,' ').trim();
    if(bf.replace(/\s/g,'').length>=4&&!/[.!?]/.test(bf)&&!/(해|줘|봐|라|요|다|세요|함|음|어|아|야|지)$/.test(bf)&&!/(동안|말고|않|하고|먼저|결과)/.test(bf))t=t.slice(0,ci);
    else if(t.slice(ci+1).replace(/[\s\[\]#\d(),.·]/g,'').length>=4)t=t.slice(ci+1);}
  t=t.replace(/지시\s*#\s*\d+/g,' ').replace(/\[[^\]]*\]/g,' ').replace(/\([^)]*\)/g,' ').replace(/#\d+/g,' ')
    .replace(/(^|\s)[~.]?\/?[\w.-]*\/[\w.\/-]*/g,' ').replace(/\S+\.(mjs|js|md|json|sh|html|css|toml|py)(\s*(의|을|를|에서|에|로))?(?=[\s,]|$)/gi,' ')
    .replace(/\s*[→—–\/|;:：]\s*/g,', ').replace(/([가-힣\d])\s*·\s*(?=[가-힣\d])/g,'$1\u0002').replace(/\s*·\s*/g,', ').replace(/[^0-9A-Za-z가-힣%,.\s\u0002]/g,' ').replace(/\s+/g,' ').replace(/(\s*,)+/g,',').replace(/,(?=\S)/g,', ').replace(/^[,\s.]+|[,\s.]+$/g,'').replace(/\u0002/g,'·');  /* [149] 낱말 사이 가운뎃점(사진·영상)은 그대로 */
  /* 앞의 명령 투 마디: 쉼표 앞 마디가 영어 명령어를 품었거나 "…하고/한 뒤/다음/먼저"로 끝나면 뗀다(두 번까지) */
  for(var i=0;i<2;i++){var m=t.match(/^([^,]{1,40}?),\s*(.+)$/);if(!m)break;
    if(/\b(git|pull|push|commit|npm|node|bash|cd|wr|sync|rebase)\b/i.test(m[1])||/(하고|한\s*뒤|한\s*다음|다음|먼저|하고\s*나서)$/.test(m[1]))t=m[2];else break;}
  t=t.replace(/^(git|pull|push|commit|npm|node|bash|cd|wr|sync|rebase)(\s+\S+)*?\s+(하고|한\s*뒤)\s+/i,'').replace(/^(작업목록|지시함|지시)\s+/,'').replace(/^[,\s.]+|[,\s.]+$/g,'');
  /* [137 보정2] 지시 원문 같은 긴 문장: 쉼표로 나눈 마디마다 지시 투 앞부분("…하는 동안 겹치지 않게", "…하지 말고")과
     끝의 "해 줘/해/보여 줘"를 떼고, 지시 투만 남은 마디는 버린다. 앞에서부터 SAY_MAX 안에 드는 마디만 쓴다 */
  var segs=t.split(/\s*,\s*/).map(function(g){
    g=g.replace(/^.*(동안|말고|않게|않도록|않는\s*일부터|않는\s*것부터|끝나면|끝난\s*뒤|끝난\s*다음|다음에|뒤에|후에)(\s+|$)/,'');
    g=g.replace(/(\S+?)하고\s+\S+(아|어)$/,'$1').replace(/\s*(부터|먼저)?\s*(해\s*줘|해\s*주세요|해주세요|하세요|해라|할\s*것|해)$/,'').replace(/\s+\S+\s+(줘|주세요)$/,'').replace(/(\S)(부터|먼저)$/,'$1');
    return g.trim();
  }).filter(function(g){return g&&!/(동안|말고|않게|않도록|하지)$/.test(g);});
  var out=[],len=0,cut=ell;
  for(var q=0;q<segs.length;q++){var g=segs[q],add=(out.length?2:0)+g.length;
    if(len+add<=SAY_MAX){out.push(g);len+=add;continue;}
    cut=true;
    if(!out.length){var w0=g.slice(0,SAY_MAX).split(' ');if(w0.length>1&&g.charAt(SAY_MAX)!==' ')w0.pop();out.push(w0.join(' '));}
    break;}
  /* 끝 낱말이 동사 연결형·조사(-지·-고·-며·-면·-서·-게·-는·-을…)면 무조건 뗀다(그런 꼴의 이름씨 "화면·페이지·결과" 등은 남김) */
  var w=out.join(', ').split(' '),trim=false;
  while(w.length&&sayCut(w[w.length-1])){w.pop();trim=true;}
  t=w.join(' ').replace(/[,\s.]+$/,'');
  if(t.replace(/[\s,]/g,'').length<3)return {t:'',cut:false};
  return {t:t,cut:cut||trim};
}
var SAY_NOUN=/(페이지|이미지|메시지|문의|회의|주의|동의|합의|추가|평가|단가|원가|정가|전문가|최고|광고|창고|재고|경고|참고|원고|사고|보고|지도|정도|속도|제도|순서|문서|보고서|계약서|설명서|신청서|견적서|화면|측면|전면|가게|경로|도로|종이|높이|길이|결과|효과|성과|학과|올해|피해|이해|방해|가이드|버튼|기능)$/;
function sayCut(e){
  e=String(e||'').replace(/[,.]+$/,'');if(!e)return true;
  if(/^(다시|또|더|먼저|바로|모두|함께|같이|새로|좀|및|또는|그리고|두|세|네|한|몇|이|그|저|각|모든|등)$/.test(e))return true;
  if(SAY_NOUN.test(e))return false;
  return /(지|고|며|면|서|게|는|을|를|이|가|에|의|와|과|도|은|로|해|부터|까지|처럼|보다|하여|려고|도록|않|못|만)$/.test(e);
}
/* [149] 사람이 말하듯 짧게: 작업 기록 글을 말하기 좋게 다듬는다(자막도 같은 글).
   동그라미 숫자·괄호·커밋 번호·[번호]·#번호·파일 이름·영어 약어는 빼거나 우리말로, "습니다"는 "어요"로, 겹친 끝말은 하나로 */
/* 2026-12-20 [169] 대표님 "영어 약어는 읽지 말고 빼기": qa·D1·SEO 같은 기술 약어는 붙은 토씨까지 통째로 뺀다(SAY_ENX). 뜻이 쉬운 말로 바로 바뀌는 것(PC·FAQ·AI·챗GPT)만 우리말로 */
var SAY_EN=[[/(챗\s*|Chat\s*)GPT/gi,'챗지피티'],[/\bPC\b/g,'컴퓨터'],[/\bFAQ\b/g,'자주 묻는 질문'],[/\bAI\b/g,'인공지능']];
var SAY_ENX=/(^|[^A-Za-z0-9])(qa|D1|SEO|TTS|IndexNow|CSS|UI|API|OG|CTA|JSON-LD|LCP)(에서|으로|을|를|이|가|은|는|도|에|로|의|와|과)?(?![A-Za-z0-9가-힣])/gi;
var SAY_CIRC='①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳',SAY_JP={'은':'는','이':'가','을':'를','과':'와'};
/* 받침 번호(없으면 0, ㄹ=8, ㅆ=20). 숫자는 읽는 소리로(영·일·삼·육·칠·팔·십) */
function sayBat(ch){var c=String(ch||'').charCodeAt(0);if(c>=0xAC00&&c<=0xD7A3)return (c-0xAC00)%28;if(c>=48&&c<=57)return '0136781'.indexOf(ch)>=0?1:0;return 0;}
function sayLast(t){t=String(t||'').replace(/[\s.,·]+$/,'');return t.charAt(t.length-1);}
function sayJ(t,a,b){return sayBat(sayLast(t))?a:b;}  /* 받침 있으면 a, 없으면 b(을/를·이에요/예요·은/는) */
function sayP(w,j){if(!j)return w;var b=sayBat(sayLast(w));for(var k in SAY_JP){if(j===k||j===SAY_JP[k])return w+(b?k:SAY_JP[k]);}if(j==='로'||j==='으로')return w+(b&&b!==8&&'178'.indexOf(sayLast(w))<0?'으로':'로');return w+j;}  /* [169] 2차: 숫자 1·7·8(일·칠·팔)은 ㄹ 받침 → "로" */
function sayVow(ch){var c=String(ch||'').charCodeAt(0);return c>=0xAC00&&c<=0xD7A3?Math.floor(((c-0xAC00)%588)/28):-1;}
/* 받침 있는 줄기 뒤 "어요/아요"(ㅆ 받침·었·했은 늘 어요) */
function sayEo(ch){var b=sayBat(ch),v=sayVow(ch);return b!==20&&(v===0||v===8)?'아요':'어요';}
/* "ㅂ니다" 줄기(받침 ㅂ 떼고) → 해요 꼴: 가→가요, 되→돼요, 걸리→걸려요, 쓰→써요, 주→줘요, 보→봐요 */
function sayB(ch){var c=ch.charCodeAt(0)-0xAC00,ini=Math.floor(c/588),v=Math.floor((c%588)/28);var to={8:9,13:14,20:6,18:4,11:10}[v];if(to==null)to=v;return String.fromCharCode(0xAC00+ini*588+to*28)+'요';}
/* 2026-12-20 [169] 2차: mk 가 참이면(일 제목) 영어·파일 이름을 뺀 자리에 표시(\u0003)를 남긴다 → sayEnCut 이 덜렁 남은 조각을 정리 */
function sayClean(t,mk){
  var EX=mk?' \u0003 ':' ';
  t=String(t||'').replace(/\u0003/g,'').replace(/(\d),(?=\d{3}(?!\d))/g,'$1');  /* 2026-12-20 [169] 천 단위 쉼표(1,234)는 떼야 마디 나누기에서 "1, 234"로 안 갈라짐 */
  if(/^\s*<(channel|agent-message|summary|task-notification)/i.test(t))return '';
  t=t.replace(/<[^>]*>/g,' ').replace(/…|\.\.\./g,'…').replace(/\s*→\s*(지금 진행|나중에|빼기|추천대로 진행|[A-D]안?)\s*$/,'');
  t=t.replace(/(^|\s)\d{1,2}\)\s+/g,' ').replace(/\s*\([^)]*\)?/g,'').replace(/\s*（[^）]*）?/g,'');
  /* [149 보정] 번호 빼기: [번호]·#번호·"지시 111"·맨 숫자 지시 번호(세 자리)·선택지 글자(A·B). 번호에 붙은 말("[121]용", "A로", "[133] 다음에")이
     있으면 그 자리에 표시(\u0004)를 남겨 saySents·helloText 가 그 마디(쉼표·마침표 단위)를 통째로 뺀다. 붙은 말이 없으면 번호만 뺀다 */
  var DEP='(?:\\s(?:다음[가-힣]*|뒤[에로서]?|전에|후에|이후[가-힣]*|이전[가-힣]*|부터|까지|에서|으로|로|을|를|와|과|도|에|은|는)(?=[\\s,.]|$))';
  var UNIT=/^(건|개|곳|편|번|분|시|원|명|일|년|월|자|초|가지|단계|째|만|천|줄|쪽|회|차|위|배|살|권|장|칸|대|점|퍼센트|px)/;
  t=t.replace(new RegExp('(지시\\s*)?(#\\s*\\d+|\\[[^\\]]*\\])((\\s*[·,~→]\\s*)(#\\s*\\d+|\\[[^\\]]*\\]))*([가-힣]+|'+DEP+')?','g'),function(m){var w=m.replace(/^(지시\s*)?(#\s*\d+|\[[^\]]*\])((\s*[·,~→]\s*)(#\s*\d+|\[[^\]]*\]))*/,'');return w?' \u0004 ':' ';});
  t=t.replace(new RegExp('(지시\\s*)?(^|[\\s,.:])(\\d{3})(?![\\d.,~%])([가-힣]*'+DEP+'?)','g'),function(m,pre,b,n,w,o,s){
    if(UNIT.test(w)||/(약|총|모두|최대|최소|×)\s*$/.test(s.slice(0,o+(pre?pre.length:0)+b.length)))return m;return b+(w?' \u0004 ':' ');});
  t=t.replace(/(^|[\s,.:])([A-D])(?![A-Za-z0-9])([가-힣]*)/g,function(m,b,l,w){return b+(w?' \u0004 ':' ');});
  /* 동그라미 숫자: "⑤번" → "5번", 줄머리 표시(①)는 뺀다 */
  t=t.replace(/([①-⑳])\s*(번|단계|째)/g,function(m,c,u){return (SAY_CIRC.indexOf(c)+1)+u;}).replace(/[①-⑳](\s*~\s*[①-⑳])?(\s*(은|는|이|가|을|를|도|의)(?=\s))?/g,', ');
  /* 커밋 번호(7자 이상 영문숫자, 배포·커밋 뒤의 숫자 7자리) */
  t=t.replace(/(배포|커밋|보정|라이브)\s*[0-9a-f]{7,40}(\s*[·,\/]\s*[0-9a-f]{7,40})*/gi,'$1').replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/gi,' ');
  t=t.replace(/(^|[\s,.:])\d+((\s*[·,]\s*|\s+)\d+)+(?![\d.]|\s*(번|편|건|개|곳|가지|단계|일|월|시|분|명|%))/g,'$1 ');  /* [152] 맨 숫자만 연달아("96 97") 남은 것은 지시 번호 → 뺀다 */
  /* 숫자 모양: 통과 5 · 문제 0 → 통과 5건, 문제 0건 / 3/7단계 → 7단계 중 3단계 / 12/30 → 12월 30일 / 04:15 → 4시 15분 / 1~4 → 1에서 4 */
  t=t.replace(/(통과|문제|맞음|어긋남|실패|성공)\s*(\d+)(?!\s*(건|개|곳|편|번|가지|단계|분|시간|일|%|\d))/g,'$1 $2건').replace(/(\d+건)\s*[·\/]\s*(?=(통과|문제|맞음|어긋남|실패|성공))/g,'$1, ')
   .replace(/(\d+)\s*\/\s*(\d+)\s*단계/g,'$2단계 중 $1단계').replace(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/g,function(m,a,b){return +a>=1&&+a<=12&&+b>=1&&+b<=31?a+'월 '+b+'일':' ';})
   .replace(/\b(\d{1,2}):(\d{2})\b/g,function(m,h,mi){return (+h)+'시'+(+mi?' '+(+mi)+'분':'');}).replace(/(\d)\s*~\s*(\d)/g,'$1에서 $2');
  /* 영어 약어 → 우리말, 명령어 투·파일 이름·남은 영어 낱말(뒤 토씨까지)은 뺀다 */
  t=t.replace(SAY_ENX,'$1'+EX);
  for(var i=0;i<SAY_EN.length;i++)t=t.replace(SAY_EN[i][0],SAY_EN[i][1]);
  t=t.replace(/\b(git|npx|npm|node|bash|wr)\s+[\w.\-\/]+(\s+[\w.\-\/]+)*\s*(하고|한\s*뒤|해서)?/gi,' ')
   .replace(/(^|\s)[~.]?\/?[\w.-]*\/[\w.\/-]*/g,'$1'+EX).replace(/[^\s,]+\.(mjs|js|md|json|sh|html|css|toml|py|mp4|png|jpg)\b(\s*(을|를|이|가|은|는|도|에|로|의|와|과|에서)(?=[\s,.]))?/gi,EX)
   .replace(/[A-Za-z][A-Za-z0-9_\-]*(\s*[·\-]\s*[A-Za-z][A-Za-z0-9_\-]*)*(\s*(을|를|이|가|은|는|도|에|로|의|와|과|에서)(?=[\s,.]|$))?/g,EX);  /* [169] 3차: 붙은 토씨(primeposkorea에)도 같이 뺌 */
  /* 2026-12-20 [169] 2차: "A → B" 는 "A에서 B로"(sayArrow). 앞뒤가 낱말이 아니면 예전처럼 쉼표 */
  t=t.replace(/([0-9가-힣%](?:[0-9가-힣%]|\.(?=\d))*)\s*[→⇒➜]\s*([0-9가-힣%](?:[0-9가-힣%]|\.(?=\d))*(?:\s+[0-9가-힣%]+){0,3})/g,sayArrow);
  t=t.replace(/["“”'‘’「」『』]/g,'').replace(/[→⇒➜]/g,', ').replace(/\s*[—–|;]\s*/g,', ').replace(/[^0-9가-힣%,.·:~!?…\s\u0004\u0003]/g,' ');
  t=t.replace(/\s+/g,' ').replace(/\s+([,.:])/g,'$1').replace(/([,.:])(?=[^\s\d])/g,'$1 ').replace(/(,\s*)+/g,', ').replace(/,\s*([.:])/g,'$1').replace(/:\s*,/g,':')
   .replace(/\s*·\s*(?=[\s,.]|$)/g,'').replace(/(^|\s)·\s*/g,'$1').replace(/\s(도|을|를|은|는|의|와|과|에서|으로)(?=[\s,.])/g,'$1').replace(/\s+/g,' ').replace(/^[\s,.:·]+|[\s,:·]+$/g,'');
  return t;
}
/* 2026-12-20 [169] 2차: 화살표 "A → B" → "A에서 B로". B 는 뒤 낱말이 움직씨(늘었습니다·바꾸기·교체)·토씨 붙은 말이 나오기 전까지(최대 세 낱말).
   "B입니다"면 "A에서 B가 됐습니다", B 에 "로"가 이미 있으면 그대로, B 끝에 다른 토씨가 붙었으면 예전처럼 쉼표 */
var SAY_ARV=/(기|다|요|고|서|며|면|함|됨|음|게|해|하|되|줘|봐)$|[었았였했됐]/,SAY_ARN=/(단말기|자판기|크기|기기|전기|주기|분기)$/,SAY_ARP=/(은|는|을|를|에|의|와|과|도|만|에서|까지|부터|이|가)$/;
function sayArrow(m,a,b){var w=b.split(/\s+/),k=1;
  while(k<w.length&&k<3&&(!SAY_ARV.test(w[k])||SAY_ARN.test(w[k]))&&!SAY_VN.test(w[k])&&(!SAY_ARP.test(w[k])||SAY_NOUN.test(w[k]))&&(!SAY_ARP.test(w[k-1])||SAY_NOUN.test(w[k-1])))k++;
  var hd=w.slice(0,k).join(' '),rest=w.slice(k).join(' '),lw=w[k-1],e=hd.match(/^(.+?)(입니다|이에요|예요)$/),o;
  if(e)o=a+'에서 '+sayP(e[1],'가')+' 됐습니다';
  else if(/[가-힣%\d](으로|로)$/.test(lw)&&lw.length>2)o=a+'에서 '+hd;
  else if(SAY_ARP.test(lw)&&!SAY_NOUN.test(lw)||/(요|다)$/.test(lw))return a+', '+b;
  else o=a+'에서 '+sayP(hd,'로');
  return o+(rest?' '+rest:'');}
/* "습니다" 투 → "어요" 투(말하듯), 메모 투("~함", "~됨")도 말로, 겹친 끝말은 하나로 */
function sayYo(t){
  t=t.replace(/(입니다|습니다|니다)(\s*(입니다|습니다|니다))+/g,'$1').replace(/(보|쓰|놓|쌓|붙|줄|높|먹|잡|뽑|꽂)입니다/g,function(m,c){return {'보':'보여','쓰':'쓰여','놓':'놓여','쌓':'쌓여','붙':'붙여','줄':'줄여','높':'높여','먹':'먹여','잡':'잡혀','뽑':'뽑혀','꽂':'꽂혀'}[c]+'요';}).replace(/지시함/g,'지시\u0006').replace(/([가-힣\d%])입니다/g,function(m,c){return c+sayJ(c,'이에요','예요');})
   .replace(/합니다/g,'해요').replace(/(만듭|압|엽|겁|놉|듭|삽|웁)니다/g,function(m,s){return {'만듭':'만들어요','압':'알아요','엽':'열어요','겁':'거예요','놉':'놀아요','듭':'들어요','삽':'살아요','웁':'울어요'}[s];}).replace(/([가-힣])습니다/g,function(m,c){return c+sayEo(c);})
   .replace(/([가-힣])니다/g,function(m,c){return sayBat(c)===17?sayB(c):m;});
  var E='(?=[\\s,.]|$)';
  t=t.replace(new RegExp('([가-힣])음'+E,'g'),function(m,c){return /[었았였했됐겠없있]/.test(c)?c+'어요':c==='않'?'않았어요':c==='남'?'남았어요':m;})
   .replace(new RegExp('([가-힣])함'+E,'g'),function(m,c){return c==='포'?m:c+'했어요';}).replace(new RegExp('([가-힣])됨'+E,'g'),'$1됐어요')
   .replace(new RegExp('(마침|끝냄|올라감|나옴|둠)'+E,'g'),function(m){return {'마침':'마쳤어요','끝냄':'끝냈어요','올라감':'올라갔어요','나옴':'나왔어요','둠':'뒀어요'}[m];});
  return sayDedup(t.replace(/\u0006/g,'함'));
}
function sayDedup(t){
  for(var i=0;i<3;i++)t=t.replace(/(입니다|이에요|예요|어요|아요|해요|에요)(\s*(입니다|이에요|예요|어요|아요|해요|에요|요|니다|다)(?![가-힣]))+/g,'$1').replace(/요(\s*요)+/g,'요').replace(/(\S+)(\s+\1)+(?=[\s,.]|$)/g,'$1');
  return t;
}
/* 말로 끝나지 않는 메모 마디("검수 통과", "배포")는 "~했어요"로 */
var SAY_VN=/(통과|배포|확인|완료|수정|조회|검수|재검수|정리|추가|시작|반영|교체|적용|처리|기록|등록|설치|시험|점검|대조|비교|변경|삭제|제출|공개|게시|진행|작성|저장|분석|설계|추천|해결|복구|연결|보고|요청|전달|답변)$/;
function sayFrag(g){
  g=g.replace(/[\s,.:]+$/,'');if(!g)return '';
  if(/(요|다)$/.test(g))return g;
  if(/(^|\s)끝$/.test(g))return g.replace(/끝$/,'끝났어요');
  if(SAY_VN.test(g))return g+'했어요';
  if(/\d\s*(건|개|곳|편|가지|명)$/.test(g))return g+sayJ(g,'이에요','예요');
  return '';
}
/* 이어 붙이기: 앞 마디 "~했어요" → "~했고" / 자를 때는 반대로 "~했고"·"~했지만" → "~했어요" */
function sayLink(a){var m=a.match(/([가-힣])(어요|아요)$/);if(m&&sayBat(m[1]))return a.slice(0,-3)+m[1]+'고';return a.replace(/해요$/,'하고').replace(/돼요$/,'되고').replace(/이에요$/,'이고');}
function sayEnd(a){var m=a.match(/([가-힣])이고$/);if(m)return a.slice(0,-2)+sayJ(m[1],'이에요','예요');m=a.match(/([가-힣])(고|지만)$/);if(m&&sayBat(m[1]))return a.slice(0,-m[2].length)+sayEo(m[1]);return a.replace(/하고$|하지만$/,'해요').replace(/되고$/,'돼요');}
/* [149 보정] 번호 표시(\u0004)가 든 마디(쉼표 단위)는 통째로 뺀다. 끝 마디를 뺐으면 \u0005 를 붙여 끝말을 다시 맺게 한다 */
function sayDrop(p,whole){p=String(p||'').replace(/^[\s,.:]+|[\s,.:]+$/g,'');if(p.indexOf('\u0004')<0)return p;
  var gs=p.split(/\s*,\s*/);if(whole&&gs[0].indexOf('\u0004')>=0)return '';  /* 첫 마디가 빠지면 뒤 마디만으로는 뜻이 끊겨서 문장째 뺀다 */
  var ok=gs.filter(function(g){return g.indexOf('\u0004')<0&&g.replace(/\s/g,'');});
  if(!ok.length)return '';var cutEnd=gs[gs.length-1].indexOf('\u0004')>=0;
  return ok.join(', ').replace(/\s+/g,' ').replace(/^[\s,.:]+|[\s,.:]+$/g,'')+(cutEnd?'\u0005':'');}
/* [152] 쉬는 중·꺼짐 때 읽는 옛 보고 다듬기: 끝난 일만, 지난 꼴로.
   ① "지금·현재…", "…하고 있어요/하는 중/중이에요", "남은 …", "예정·목표·…겠어요·것 같아요" 마디는 뺀다(옛 보고의 '지금'은 지금이 아님)
   ② "…면 돼요"(조건), "…주세요"(부탁), "알림·신호" 이야기, "…결과예요·보고예요·상황이에요" 같은 빈 문장, 알맹이 8자 아래 문장은 뺀다
   ③ 끝말이 지금 꼴(켜요·진행해요)이면 "…하기로 했어요", 그 밖의 지금 꼴 움직씨는 문장째 뺀다 */
var SAY_NOW=/(^|\s)(지금|현재|아직도|아직)(은|도|부터)?\s|(고|하고)\s있(어요|고|는)|(는|진행|작업|검수|확인|대기|배포)\s중(이|인|에|(?=[\s,.]|$))|남은\s(것|일|시간)(은|이)|남았(어요|고)|예정|목표|겠어요|겠고|할게요|것\s같아요|내일|이따|기다리는|전이에요|있어요$|일이고$|것이고$/;
var SAY_EMPTY=/(결과|보고|상황|신호|알림|소식|내용|정리)(예요|이에요)$|알림|신호예요|^아무것도/;
function sayPast(ss){
  var out=[];
  for(var i=0;i<ss.length;i++){var s=ss[i].replace(/\.$/,'').replace(/고\s+(지금|현재)/g,'고, $1');
    if(/(되면|하면|으면|오면|나면|있으면|없으면|보면|이면)\s|주세요$|줘요$/.test(s))continue;
    var gs=s.split(/\s*,\s*/);if(SAY_NOW.test(gs[0])||/^일(은|이|을|도)\s/.test(s))continue;  /* 꾸밈 없는 "일은 …"은 앞 문장(빠진 번호)에 기대는 말이라 뺀다 */
    var ok=gs.filter(function(g){return !SAY_NOW.test(g)&&!(/(예요|이에요)$/.test(g)&&!/\d/.test(g)&&g.replace(/\s/g,'').length<8);});
    if(!ok.length)continue;var cut=ok.length<gs.length&&gs[gs.length-1]!==ok[ok.length-1];
    s=ok.join(', ');if(cut||!/(요|다)$/.test(s))s=sayEnd(s);if(!/(요|다)$/.test(s))continue;
    if(SAY_EMPTY.test(s))continue;
    if(s.replace(/\s/g,'').replace(/(했|됐|었|았|였)?어요$|(이에요|예요)$/,'').length<6)continue;
    /* 지금 꼴 움직씨 끝말: 받침 ㅆ(지난 꼴)·이에요/예요·있어요/없어요/같아요 같은 그림씨가 아니면 */
    var m=s.match(/(\S+)요$/),w=m?m[1]:'',lc=w.charAt(w.length-2);
    if(w&&!/(이에|예|있어|없어|같아|많아|좋아|않아|아니에|적어|커|작아|달라|맞아)$/.test(w)&&sayBat(lc)!==20&&!/[었았였했됐갔왔났봤줬썼냈켰렸졌]/.test(lc)){
      if(/해$/.test(w))s=s.replace(/해요$/,'하기로 했어요');else if(/켜$/.test(w))s=s.replace(/켜요$/,'켜기로 했어요');else continue;}
    out.push(s+'.');}
  return out;
}
/* 글 → 말로 끝나는 문장들. 메모 투("완료: 검수 통과")도 말로. 못 바꾸면 [] */
function saySents(raw){
  var t=sayClean(raw);if(!t)return [];
  var pre='';
  var m=t.match(/^(완료|끝|결정\s*필요|기다림|보류|멈춤)\s*:\s*(.*)$/);
  if(m){t=m[2];pre=/결정/.test(m[1])?'대표님께 정하실 일을 여쭸어요.':/기다림/.test(m[1])?'앞 일이 끝나길 기다렸어요.':/보류/.test(m[1])?'일 하나를 잠시 미뤄 두었어요.':/멈춤/.test(m[1])?'일 하나를 잠시 멈췄어요.':'';}
  /* "A: B" — A 가 "…결과"면 "A는 B", 검수·확인 같은 일이면 "A에서 B", 아니면 B 만 */
  t=t.replace(/^([^:.]{1,24}):\s*(?=\S)/,function(m0,a){a=a.trim();if(/결과$/.test(a))return sayP(a,'는')+' ';if(/(검수|재검수|확인|시험|조회|대조|점검)$/.test(a))return a+'에서 ';return '';});
  t=sayYo(t);
  var ell=/…\s*$/.test(t);t=t.replace(/…/g,' ').replace(/\s+/g,' ').trim();
  var parts=t.replace(/([요다])\s*[.!?](\s+|$)/g,'$1.\u0001').replace(/\.\s+/g,'.\u0001').split('\u0001'),out=[];
  for(var i=0;i<parts.length;i++){var p=sayDrop(parts[i],1);if(!p)continue;if(p.indexOf('\u0005')>=0){p=sayEnd(p.replace('\u0005',''));if(!/(요|다)$/.test(p))continue;}
    var last=i===parts.length-1&&ell;
    if(/(요|다)$/.test(p)&&!last){out.push(p+'.');continue;}
    /* 잘린 문장·메모 투: 쉼표 마디 중 말로 끝나는 데까지만 */
    var gs=p.split(/,\s*/),ok=[];
    for(var j=0;j<gs.length;j++){var f=(last&&j===gs.length-1)?'':sayFrag(gs[j]);if(!f){if(last&&ok.length)ok[ok.length-1]=ok[ok.length-1];break;}ok.push(f);}
    if(!ok.length&&last&&gs.length>1){var e=sayEnd(gs[0]);if(/(요|다)$/.test(e))ok.push(e);}
    if(ok.length){for(var q=0;q<ok.length-1;q++)ok[q]=sayLink(ok[q]);out.push(ok.join(', ')+'.');}
    break;
  }
  if(pre)out.unshift(pre);
  return out.map(sayDedup);
}
/* 문장들을 n 자 안에서 앞에서부터. 첫 문장이 길면 쉼표 마디(…했고,)에서 끊어 "…했어요." */
function sayFit(ss,n){
  var out='',k;
  for(var i=0;i<ss.length;i++){var s=ss[i];
    if((out?out.length+1:0)+s.length<=n){out+=(out?' ':'')+s;continue;}
    if(!out){var gs=s.replace(/\.$/,'').split(/,\s*/),acc='';
      for(k=0;k<gs.length;k++){var nx=(acc?acc+', ':'')+gs[k];if(nx.length>n-1)break;acc=nx;}
      if(acc&&k<gs.length){acc=sayEnd(acc);if(/(요|다)$/.test(acc))out=acc+'.';}}
    break;}
  return out;
}
function sayDur2(ms){var m=Math.floor(Math.max(0,ms)/60000);if(m<1)return '';var h=Math.floor(m/60);if(!h)return m+'분';if(h>=24)return Math.floor(h/24)+'일';return h+'시간';}
/* 2026-12-20 [169] 카드 인사를 친근한 존댓말로 짧게: "안녕하세요, ○○팀이에요!" + 지금 하는 일 한 문장 + 남은 시간(있으면) — 2~3문장, 120자 안.
   목소리가 22% 빨라져서 120자도 약 14초 안에 끝난다. 한 번 읽을 때 문장 끝말(있어요·남았어요…)이 겹치지 않게 고른다 */
var SAY_LEN=120;
/* 남은 분: 단계 표시(본부팀) 중 남은 시간이 적힌 첫 것. 없으면 null */
function sayLeft(c,now){var ps=c.prog||[];for(var i=0;i<ps.length;i++){var l=stepLeft(ps[i],now);if(l!=null)return l;}return null;}
/* 2026-12-20 [169] 2차: 한 시간 넘으면 30분 단위로 내려 말한다(90분 → 1시간 반쯤, 75분 → 1시간 넘게, 120분 → 2시간쯤) */
function sayMin(l){if(l<=0)return '곧 끝나요.';if(l<60)return l+'분쯤 남았어요.';var h=Math.floor(l/60),r=l-h*60;
  return r>=30?h+'시간 반쯤 남았어요.':r>=10?h+'시간 넘게 남았어요.':h+'시간쯤 남았어요.';}
/* 문장 끝말(마지막 낱말 끝 세 글자): "기다리고 있어요." → "있어요", "팀이에요!" → "이에요" */
function sayTail(s){s=String(s||'').replace(/[\s.!?…]+$/,'');var m=s.match(/(\S+)$/);var w=m?m[1]:'';return w.slice(-3);}
/* 후보 중 앞 문장들과 끝말이 겹치지 않는 첫 문장(다 겹치면 '') */
function sayUniq(prev,cands){var tl=prev.map(sayTail);for(var i=0;i<cands.length;i++){var s=cands[i];if(s&&tl.indexOf(sayTail(s))<0)return s;}return '';}
/* 말로 끝난 문장이 있나(필요·중요·주요 같은 이름씨 "~요"는 빼고) */
function saySentQ(t){var re=/([가-힣])요(?=[.!?…,\s]|$)/g,m;while((m=re.exec(t))){if('필중수주'.indexOf(m[1])<0)return true;}return /(니다|했다|됐다)(?=[.!?…,\s]|$)/.test(t);}
function sayJoin(ss){var out='';ss.forEach(function(s){if(!s)return;if(out&&(out+' '+s).length>SAY_LEN)return;out+=(out?' ':'')+s;});return sayDedup(out).trim();}
/* 2026-12-20 [169] 2차: 영어를 뺀 자리(\u0003)가 든 조각(쉼표·"및" 단위)은 두 낱말·4자가 안 남으면 뺀다("D1 저장" → 뺌, "qa 검수 요청" → "검수 요청") */
function sayEnCut(t){if(t.indexOf('\u0003')<0)return t;
  var ok=[];t.split(/\s*,\s*|\s+(?:및|그리고|또는)\s+/).forEach(function(p){var q=String(p||'');var mk=q.indexOf('\u0003')>=0;
    q=q.replace(/\u0003/g,' ').replace(/\s+/g,' ').replace(/^(및|와|과|의|을|를|은|는|이|가|에서|으로|로|에|도)(\s+|$)/,'').replace(/\s+(및|그리고|또는|와|과)$/,'').trim();
    if(!q)return;if(mk&&(q.split(' ').length<2||q.replace(/\s/g,'').length<4))return;ok.push(q);});
  return ok.join(', ');}
/* 2026-12-20 [169] 2차: 대표님이 반말·질문으로 쓴 지시 원문("…너무 느려", "…안돼", "…해 줘", "…?")인지. 그런 제목은 일 이름으로 읽지 않는다 */
var SAY_TALKX=/(배려|한국어|영어|국어|외국어|단어|미디어|아이디어|자바|오디오|검색어|핵심어|용어|언어|금지어)$/;  /* [169] 3차: 이름씨 '…어' 더 */
function sayTalk(t){t=String(t||'');if(/\?/.test(t))return true;
  /* [169] 3차: 메모 투 문장이 뒤에 더 이어지면("…안바뀜. 이것부터 진행") 대표님 메모로 보고 읽지 않는다(ㅁ 받침 끝 + 마침표 + 다음 글) */
  if(/([가-힣]{2,})\.\s*\S/.test(t)&&t.split(/\.\s+/).slice(0,-1).some(function(g){var w=g.trim().split(' ').pop()||'';return w.length>=2&&sayBat(w.slice(-1))===16&&!SAY_NOUN.test(w);}))return true;
  return t.split(/[.!,]+/).some(function(g){g=g.trim();if(!g)return false;var w=g.split(' ').pop();if(SAY_NOUN.test(w)||SAY_TALKX.test(w))return false;
    return /(줘|려|돼|해|봐|어|아|야|래|냐|니|네|라고|잖아|거든|는데|던데)$/.test(w)&&!/(요|다)$/.test(w);});}  /* [169] 3차: 까(결정 제목 '…둘까')·지(가지·페이지)·대(확대)는 이름씨·결정 제목에 많아 뺌 */
function helloText(c,now){
  var name=c.label||c.agent,t='안녕하세요, '+name+sayJ(name,'이에요!','예요!'),n=(c.works||[]).length;
  var title=String(c.title||''),tc=sayClean(title,1).replace(/\s*하는\s*일\s*:.*$/,''),ci=tc.indexOf(':');tc=(ci>=0?tc.slice(0,ci+1)+' '+sayDrop(tc.slice(ci+1)):sayDrop(tc)).replace(/[\u0004\u0005]/g,'').replace(/\s+/g,' ').trim();
  var talk=/(어|아|해|줘|야|지)[.!?](\s|$)/.test(tc)||sayTalk(sayClean(title).replace(/\s*하는\s*일\s*:.*$/,''));  /* [169] 2차: 끝 마침표가 떨어진 뒤에도 반말을 알아보게 */
  tc=sayEnCut(tc).replace(/\s+/g,' ').trim();
  var isSent=saySentQ(sayYo(tc))||/결과\s*:/.test(tc),ask=!isSent&&/\?\s*$/.test(tc);
  var st=isSent||ask||talk?{t:'',cut:false}:sayTitle(tc);
  /* [152] 일 이름 다듬기: 앞의 "…해서" 떼기, 끝의 시킴말(해봐·해줘) 떼기, 그래도 움직씨로 끝나거나 너무 짧거나 잘린 규칙 글("…은 … 때")이면 읽지 않음 */
  if(st.t){st.t=st.t.replace(/^\S+(해서|하고|한\s뒤)\s+/,'').replace(/\s*(해\s*봐|해\s*줘|해\s*주세요|달아\s*줘|봐|줘)$/,'').trim();
    if(/(아|어|해)$/.test(st.t)||st.t.replace(/\s|^(다시|이어서|계속)/g,'').length<4||(st.cut&&/\S(은|는)\s/.test(st.t)))st.t='';}
  if(st.t&&/[가-힣]까$/.test(st.t))st.t=st.t.replace(/까$/,'지')+' 정하기';
  else if(st.t&&!st.cut&&!SAY_VN.test(st.t)&&(!/(기|구현|보강|통일|준비|마련|제작|표시|작업|일)$/.test(st.t)||/크기$/.test(st.t)))st.t+=' 작업';  /* "팀 카드 영상·목소리를 하고" → "… 작업을 하고" */  /* 결정 질문 제목 "…어디에 둘까" → "…어디에 둘지 정하기" */
  var adv=/^(다시|이어서|계속)\s/.test(st.t)&&!st.cut;  /* "다시 진행" → "다시 진행하고 있어요" */  /* talk: 대표님이 반말로 쓴 지시 원문("…멈춰 있었어. …해 줘")은 일 이름으로 못 바꿔서 읽지 않는다 */
  /* 도움이 필요함·일시정지·스스로 살펴보는 중은 일하는 중이어도 그 말을 먼저 */
  if(c.stall)return sayJoin([t,'도움이 필요해요.','스스로 다시 해 봐도 하던 일이 이어지지 않아요.']);
  if(c.ctl&&c.ctl.paused&&!c.working)return sayJoin([t,'지금은 일시정지해 두었어요.','다시 시작을 누르면 이어서 할게요.']);
  if(c.heal_text&&!(c.ctl&&c.ctl.paused))return sayJoin([t,/창을/.test(c.heal_text)?'창을 다시 켜서 하던 일을 이어 가고 있어요.':'하던 일이 잘 되고 있는지 스스로 살펴보고 있어요.']);
  if(!c.working&&(c.ceo_wait||[]).length&&c.online)return sayJoin([t,'지금은 대표님을 기다리는 일이 있어요.']);
  if(c.working){
    var d=c.since?sayDur2(now-c.since):'',ti=st.t,l=sayLeft(c,now),s2='';
    /* [149 보정] 할 일 제목이 보고 글(이미 끝말로 끝남·"결과"·쉼표 두 개 넘는 30자 넘는 글·반말 끝)이면 제목은 읽지 않는다 */
    var rep=isSent||/결과/.test(tc)||(tc.split(',').length>2&&tc.length>30)||/(었어|았어|였어|했어|있어|없어|야|지|요|다)$/.test(ti||'');
    /* 제목을 못 쓰면 단계 이름(본부팀이 적은 "화면 고치기" 같은 짧은 말)으로 */
    /* 2026-12-20 [169] 2차: 단계 이름이 쓸 만하면 제목보다 먼저(본부팀이 적은 지금 단계가 더 정확함). "3단계" 같은 번호만인 이름은 건너뜀 */
    if(!ask){var pl=((c.prog||[])[0]||{}).label||'',ps=pl&&!sayTalk(pl)?sayTitle(sayEnCut(sayClean(pl,1).replace(/[\u0004\u0005]/g,' '))):{t:''};if(ps.t&&ps.t.replace(/\s/g,'').length>=3&&!/(아|어|해|요|다)$/.test(ps.t)&&!/^\d+\s*단계|단계\s*중/.test(ps.t)){ti=ps.t;rep=false;st.cut=ps.cut;}}
    /* "…일정 짜기" 같은 움직씨 이름꼴은 "…일정 짜고 있어요"로(단말기·자판기·크기 같은 이름씨는 앞 글자가 달라 안 걸림) */
    var vk=ti&&!rep&&!st.cut&&n<=1&&!adv&&/(하|짜|치|들|듬|넣|빼|찾|리|이|피|보|쓰|우|누|추|꾸|키|내|옮기)기$/.test(ti.replace(/\s+일$/,''));
    if(vk)s2='지금 '+ti.replace(/\s+일$/,'').replace(/기$/,'고')+' 있어요.';
    else if(ti&&!rep){ti=ti.replace(/\s+일$/,'');s2='지금 '+(st.cut||n>1?ti+' 등의 일을 하고':adv?ti+'하고':sayP(ti,'를')+' 하고')+' 있어요.';}
    else if(ask)s2='지금 대표님 질문에 답하고 있어요.';
    else if(isSec(c))s2='지금 대표님 말씀을 정리하고 있어요.';
    else s2=d||l!=null?'지금 열심히 일하고 있어요.':'방금 일을 시작했어요.';
    var s3=l!=null?sayMin(l):d&&s2.indexOf('시작')<0?'시작한 지 '+d+' 됐어요.':'';
    return sayJoin([t,s2,sayUniq([t,s2],[s3])]);
  }
  var off=(c.team||c.agent==='secretary')&&!c.online;
  var s2r=off?'지금은 꺼져 있어요.':c.team?'지금은 다음 지시를 기다리고 있어요.':isSec(c)?'지금은 대화를 기다리고 있어요.':'지금은 쉬고 있어요.';
  /* 마지막 일: 짧은 일 이름("…를 끝냈어요")을 먼저, 못 쓰면 결과 첫 문장(짧게), 그래도 없으면 기본 문장. 끝말이 앞과 겹치면 다음 후보 */
  var room=Math.min(60,SAY_LEN-t.length-s2r.length-2),cs=[];
  if(st.t&&st.t.replace(/\s|^(다시|이어서|계속)/g,'').length>=4){var p=st.t.replace(/\s+일$/,'');cs.push('마지막으로 '+(st.cut?p+' 등의 일을 끝냈어요.':adv?p+'했어요.':sayP(p,'를')+' 끝냈어요.'));}
  if(isSec(c))return sayJoin([t,s2r]);  /* 비서실장은 쉬는 중엔 두 문장만(마지막 일 = 대화라 읽을 게 없음) */
  var rs=sayPast(saySents(c.result));if(!rs.length&&isSent)rs=sayPast(saySents(title));
  if(rs.length){var body=sayFit(rs.slice(0,1),room-6);if(body)cs.push((/^(지금|현재|아무것도|다만|대표님이|앞 일이|일 하나를|대표님께)/.test(body)?'':'마지막으로 ')+body);}
  if(ask)cs.push('마지막으로 대표님 질문에 답했어요.');
  if(sayClean(c.title)||sayClean(c.result))cs.push('마지막 일은 잘 끝냈어요.');  /* [152] 읽을 만한 알맹이가 안 남으면 기본 문장 */
  cs=cs.filter(function(s){return s.length<=room+12;});
  return sayJoin([t,s2r,sayUniq([t,s2r],cs)]);
}
function hiCard(k){var w=document.querySelector('.ag-card[data-a="'+k+'"]');return w;}
/* 말하는 카드에 자막·멈추기 버튼·영상을 붙인다. 처음 누를 때와, 말하는 중에 카드를 새로 그릴 때(card) 둘 다 */
function hiAttach(w,first){
  var k=HI.k,ph=w.querySelector('.tm-pb')||w.querySelector('.tm-scn'),btn=w.querySelector('.tm-hib');
  if(btn){btn.classList.add('talk');btn.setAttribute('aria-label',HI.label+' 인사 멈추기');}
  /* 자막: 사진 바로 아래 말풍선(좁은 휴대폰 칸에서도 이름·글을 가리지 않게). 다시 붙일 땐 읽어 주기 알림을 또 내지 않는다 */
  if(ph&&ph.parentNode&&!w.querySelector('.tm-say')){var cap=el('div','tm-say',HI.text);if(first)cap.setAttribute('aria-live','polite');ph.parentNode.insertBefore(cap,ph.nextSibling);}
  if(!HI.v||!ph)return;
  var cl=ph.querySelector('.tm-cl');
  /* 사진이 없는 팀(그림 카드)은 말하는 동안만 그림 위에 영상 칸을 덮는다 */
  if(!cl){cl=el('span','tm-cl tm-tmp');ph.appendChild(cl);}
  if(HI.v.parentNode!==cl)cl.appendChild(HI.v);
  if(!first&&HI.v.paused){var r=HI.v.play();if(r&&r.catch)r.catch(function(){});}
}
function hiStop(){
  if(HI.t){clearTimeout(HI.t);HI.t=0;}
  if(HI.src){try{HI.src.onended=null;HI.src.stop();}catch(e){}HI.src=null;}
  try{if(window.speechSynthesis)speechSynthesis.cancel();}catch(e){}
  var f=HI.end;HI.end=null;HI.k=null;if(f)f();
}
/* 아이폰은 누른 순간에만 소리를 열어 준다 → 누를 때 소리 장치를 먼저 깨워 두고, 서버 음성이 오면 그걸로 */
function acGet(){var C=window.AudioContext||window.webkitAudioContext;if(!C)return null;try{if(!HI.ac)HI.ac=new C();if(HI.ac.state==='suspended'&&HI.ac.resume)HI.ac.resume();}catch(e){return null;}return HI.ac;}
/* [162] 서버 목소리를 못 쓸 때(브라우저 목소리): 팀 표의 빠르기·높낮이를 그대로 옮기고, 여성 한국어 목소리를 먼저 고른다(팀 사진이 모두 여성) */
var TTS_V=${JSON.stringify(TTS_VOICES)};
/* 2026-12-20 [169] 팀 목소리: 대표님이 고른 값(TTS_PICK, 서버 'tts-pick') → 없으면 새 기본값(TTS_V) */
var TTS_RT=${JSON.stringify(TTS_RATE)},TTS_PICK={};  /* TTS_PICK 은 서버가 [182] 전 값을 뺀 것 */
function ttsOf(a){var o=Object.prototype.hasOwnProperty.call(TTS_PICK,a)?TTS_PICK[a]:Object.prototype.hasOwnProperty.call(TTS_V,a)?TTS_V[a]:TTS_V.main;return TTS_RT[a]?{v:o.v,r:TTS_RT[a],p:o.p}:o;}  /* [169] 3차: 빠르기는 팀 값 */
function sayLocal(text,done,a){
  var S=window.speechSynthesis;if(!S||!window.SpeechSynthesisUtterance){done();return;}
  try{S.cancel();var u=new SpeechSynthesisUtterance(text);u.lang='ko-KR';
    var o=ttsOf(a),pc=function(x){return (parseFloat(x)||0)/100;};u.rate=Math.max(.5,Math.min(2,1.05*(1+pc(o.r))));u.pitch=Math.max(0,Math.min(2,1+2*pc(o.p)));
    var vs=(S.getVoices&&S.getVoices())||[],v=null,f=null;for(var i=0;i<vs.length;i++){if(!/^ko/i.test(vs[i].lang))continue;if(!v)v=vs[i];if(!f&&/female|여성|여자|yuna|heami|sunhi|jimin|yujin|seoyeon|sora/i.test(vs[i].name))f=vs[i];}if(f||v)u.voice=f||v;
    u.onend=function(){done();};u.onerror=function(){done();};S.speak(u);}catch(e){done();}
}
/* 목소리는 서버가 팀(a)을 보고 고른다(고른 값 → 기본값). 실패하면 fail(서버 오류 이름) */
function sayServer(text,ok,fail,a){
  fetch('/api/agents',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({pw:PW,op:'tts',text:text,a:a||''})}).then(function(r){
    var ct=r.headers.get('Content-Type')||'';
    if(r.ok&&ct.indexOf('audio/')===0)return r.arrayBuffer().then(ok);
    return r.json().then(function(j){if(j&&j.error==='nokey')TTS_SRV=false;fail(j&&j.error||'');});
  }).catch(function(){fail('net');});
}
function hello(k){
  var c=null;((LAST_D&&LAST_D.cards)||[]).forEach(function(x){if(x.agent===k)c=x;});if(!c)return;
  var again=HI.k===k;hiStop();if(again)return;  /* 말하는 카드를 다시 누르면 멈춤 */
  var now=Date.now()+SRV_OFF,text=helloText(c,now),my={};HI.k=k;HI.my=my;HI.text=text;HI.label=c.label||k;
  /* 영상: 처음부터(일하는 중이면 돌던 영상을 되감고, 쉬는 중이면 말하는 동안만 꺼내 튼다). 데이터 접속이면 목소리만 */
  HI.v=tvSrc(k)&&!lowData()?tvGet(k):null;
  var w=hiCard(k);if(w)hiAttach(w,true);
  if(HI.v){HI.v._want=true;try{HI.v.currentTime=0;}catch(e){}tvPlay(HI.v);}
  /* 끝낼 때는 그때 화면에 있는 카드를 다시 찾아 되돌린다(말하는 중에 자동 새로고침이 카드를 새로 그렸을 수 있음) */
  HI.end=function(){var v=HI.v;HI.v=null;
    document.querySelectorAll('.tm-say').forEach(function(x){if(x.parentNode)x.parentNode.removeChild(x);});
    document.querySelectorAll('.tm-hib.talk').forEach(function(b){b.classList.remove('talk');b.setAttribute('aria-label',(b.getAttribute('data-l')||'')+' 인사 듣기');});
    var cc=null;((LAST_D&&LAST_D.cards)||[]).forEach(function(x){if(x.agent===k)cc=x;});
    if(v&&!(cc&&cc.working&&tvAuto(k))){v._want=false;try{v.pause();}catch(e){}if(v.parentNode)v.parentNode.removeChild(v);}
    document.querySelectorAll('.tm-tmp').forEach(function(x){if(x.parentNode)x.parentNode.removeChild(x);});};
  HI.t=setTimeout(hiStop,HI_MAX*1000+400);
  var fin=function(){if(HI.my===my)hiStop();};
  if(!TTS_SRV){sayLocal(text,fin,k);return;}
  var ac=acGet();
  try{if(window.speechSynthesis&&window.SpeechSynthesisUtterance)speechSynthesis.speak(new SpeechSynthesisUtterance(''));}catch(e){}
  sayServer(text,function(buf){
    if(HI.my!==my)return;
    if(!ac){var au=new Audio(URL.createObjectURL(new Blob([buf],{type:'audio/mpeg'})));au.onended=fin;au.play().catch(fin);return;}
    ac.decodeAudioData(buf,function(ab){if(HI.my!==my)return;var s=ac.createBufferSource();s.buffer=ab;s.connect(ac.destination);s.onended=fin;HI.src=s;s.start(0,0,Math.min(ab.duration,HI_MAX));},function(){if(HI.my===my)sayLocal(text,fin,k);});
  },function(){if(HI.my===my)sayLocal(text,fin,k);},k);
}
var SPK_SVG='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
function drawTeam(d,now){
  var w=document.getElementById('team');w.textContent='';
  var cs=d.cards||[];var wk=cs.filter(function(c){return c.working;}).map(function(c){return short(c.label||c.agent);});
  w.appendChild(foldBtn(TEAM_OPEN,'팀 '+cs.length+'명',wk.length?'일하는 중: '+wk.join('·'):'지금 일하는 팀 없음',wk.length>0,function(){TEAM_OPEN=!TEAM_OPEN;drawTeam(LAST_D,Number(LAST_D.now)||Date.now());}));
  if(!TEAM_OPEN){
    /* 접혀 있어도 6명이 작게 한 줄: 일하는 팀만 움직이고 이름표. 누르면 펼침 */
    var r=el('button','tm-row');r.type='button';r.setAttribute('aria-label','팀 '+cs.length+'명 펼쳐 보기'+(wk.length?', 일하는 중: '+wk.join(', '):''));
    r.onclick=function(){TEAM_OPEN=true;drawTeam(LAST_D,Number(LAST_D.now)||Date.now());};
    cs.forEach(function(c){var m=el('span','tm-m '+(c.working?'on':'off'));m.appendChild(tmPic(c.agent,!!c.working,true,isDown(c)));var nm=el('span','tm-nm',short(c.label||c.agent));nm.style.background=color(c.agent);m.appendChild(nm);r.appendChild(m);});
    w.appendChild(r);return;
  }
  var g=el('div','ag-cards fold-in'+(B3?' hq3':''));cs.forEach(function(c){g.appendChild(card(c,now));});w.appendChild(g);
}
/* 사장님이 할 일: 지시 결정 + 작업목록 결정을 한 목록으로(오래된 것부터). 답하면 본부팀에 지시로 가고 목록에서 사라짐 */
var DT_HIDE=lsGet('dcHide'),DT_SEEN=lsGet('dtSeen'),IB_HIDE=lsGet('ibDcHide');
var DT_NOTE={};
function dcSend(x,choice,note,li){
  var n=nn(x.n);
  var text='[결정] 작업목록 ['+n+'] '+(x.title||'')+' → '+choice+(note?' / 메모: '+note:'');
  li.style.opacity='.5';
  post({pw:PW,op:'send',text:text.slice(0,500)}).then(function(d){
    if(d&&d.ok){DT_HIDE[n]=Date.now();lsSet('dcHide',DT_HIDE);delete DT_NOTE[n];load();return;}
    li.style.opacity='1';alert('보내지 못했습니다'+(d&&d.error?': '+d.error:''));
  }).catch(function(){li.style.opacity='1';alert('서버에 연결하지 못했습니다');});
}
function dcTaskItem(x){
  var n=nn(x.n);
  var li=el('li','td-item');li.id='td-t-'+n;
  var hd=el('div','td-hd');hd.appendChild(el('span','td-src','작업목록 ['+n+']'));hd.appendChild(el('span','td-t',x.title||''));li.appendChild(hd);
  /* 지시 #68: 설명을 접지 않고 전부 보여 준다(줄바꿈 유지, 선택지·추천 줄은 구분) */
  var body=String(x.d||'').replace(/\s+$/,'');
  var bx=el('div','dt-body');
  if(!body)bx.textContent='(자세한 내용 없음, 메모로 알려 주세요)';
  body.split('\n').forEach(function(t){
    t=t.trim();if(!t)return;var m,d;
    if((m=t.match(/^(무엇을 정하나|추천)\s*[:：]\s*/))){d=el('div','dt-ln'+(m[1]==='추천'?' dt-rec':''));d.appendChild(el('span','dt-lb',m[1]));d.appendChild(document.createTextNode(t.slice(m[0].length)));}
    else if((m=t.match(/^([A-E]|[①-⑨])(?:\s+|[.)]\s*)/))){d=el('div','dt-ln dt-op');d.appendChild(el('span','dt-k',m[1]));var ot=el('div','dt-ot'),r=t.slice(m[0].length),c=r.search(/ [—–] /);if(!(c>0&&c<80))c=r.indexOf(': ');
      if(c>0&&c<80){ot.appendChild(el('b','',r.slice(0,c)));ot.appendChild(document.createTextNode(r.slice(c)));}else ot.textContent=r;d.appendChild(ot);}
    else d=el('div','dt-ln',t);
    bx.appendChild(d);
  });
  var nt=el('input','dt-note');nt.type='text';nt.placeholder='다른 선택이나 메모 (예: B안으로)';nt.maxLength=200;nt.setAttribute('aria-label','['+n+'] 메모');nt.value=DT_NOTE[n]||'';nt.oninput=function(){DT_NOTE[n]=nt.value;};
  /* [133] 본문의 선택지(A …, B …)와 "추천: X" 를 읽어 버튼으로 — 펼치지 않아도 제목 바로 아래에. 선택지가 없으면 예전 세 버튼 */
  var to=dtOpts(x.d),row=el('div','dt-btns dt-pick');
  if(to.length){
    to.concat([{key:'보류'}]).forEach(function(o){
      var bt=el('button','dt-btn'+(o.rec?' dt-go':''));bt.type='button';
      if(o.key==='보류'){bt.textContent='보류';bt.onclick=function(){dcSend(x,'보류',nt.value.trim(),li);};}
      else{bt.appendChild(el('b',null,o.key+'안'));if(o.title)bt.appendChild(el('span','dc-bt',o.title));if(o.rec)bt.appendChild(el('span','dc-br','추천'));
        bt.onclick=function(){if(!confirm(o.key+'안('+o.title+')으로 보낼까요? 바로 본부팀에 전달됩니다.'))return;dcSend(x,o.key+'안('+o.title+')',nt.value.trim(),li);};}
      row.appendChild(bt);
    });
  }else{
    [['추천대로 진행','추천대로 진행'],['하지 않음','하지 않음(목록에서 빼기)'],['보류','보류']].forEach(function(b){var bt=el('button','dt-btn'+(b[0]==='추천대로 진행'?' dt-go':''),b[0]);bt.type='button';bt.onclick=function(){dcSend(x,b[1],nt.value.trim(),li);};row.appendChild(bt);});
  }
  li.insertBefore(row,hd.nextSibling);
  li.appendChild(bx);
  var ns=el('button','dt-btn','메모로 보내기');ns.type='button';ns.onclick=function(){if(nt.value.trim())dcSend(x,'메모대로',nt.value.trim(),li);else nt.focus();};
  var r2=el('div','dt-btns');r2.appendChild(nt);r2.appendChild(ns);li.appendChild(r2);
  li.appendChild(el('div','dt-help','고르면 본부팀에 지시로 가고, 이 목록에서 사라집니다. 메모는 위 버튼을 누를 때 같이 갑니다.'));
  var ax=el('div','cx-aux dc-aux');ax.appendChild(cxAskBtn({target:n},x.title));li.appendChild(ax);
  return li;
}
/* 작업목록 결정 본문의 선택지: "A 제목: 설명" 줄과 "추천: A" (서버 taskOpts 와 같은 규칙) */
function dtOpts(d){
  var out=[],seen={};
  String(d||'').split('\n').forEach(function(l){var m=l.trim().match(/^([A-E])(?:\s+|[.)]\s*)(.+)$/);if(!m||seen[m[1]])return;seen[m[1]]=1;
    var r=m[2],c=r.search(/ [—–] /);if(!(c>0&&c<80))c=r.indexOf(': ');if(!(c>0&&c<80))c=r.indexOf(':');var t=c>0&&c<80?r.slice(0,c):r;if(t.length>40)t=t.slice(0,39)+'…';out.push({key:m[1],title:t});});
  var rm=String(d||'').match(/(?:^|\n)\s*추천\s*[:：]\s*([A-E])(?![A-Za-z])/);
  out.forEach(function(o){if(rm&&o.key===rm[1])o.rec=true;});
  return out;
}
function todoIb(x){
  var li=el('li','td-item');li.id='td-i-'+x.id;
  var hd=el('div','td-hd');hd.appendChild(el('span','td-src','지시 #'+x.id));hd.appendChild(el('span','td-t',x.text||''));li.appendChild(hd);
  if(x.result)li.appendChild(el('div','td-res',x.result));
  if(x.decide){li.appendChild(dcBlock(x));return li;}
  /* 선택지 없이 결정 필요로 온 지시: 메모로 답 */
  var nt=el('input','dc-note');nt.type='text';nt.maxLength=200;nt.placeholder='답을 한 줄로 적어 주세요';nt.value=DC_NOTE[x.id]||'';nt.oninput=function(){DC_NOTE[x.id]=nt.value;};
  var sb=el('button','dt-btn dt-go','답 보내기');sb.type='button';
  sb.onclick=function(){
    var v=nt.value.trim();if(!v){nt.focus();return;}
    sb.disabled=true;li.style.opacity='.5';
    post({pw:PW,op:'send',text:('[결정] 지시 #'+x.id+' → '+v).slice(0,500)}).then(function(r){
      if(r&&r.ok){IB_HIDE[x.id]=Date.now();lsSet('ibDcHide',IB_HIDE);delete DC_NOTE[x.id];load();return;}
      sb.disabled=false;li.style.opacity='1';alert('보내지 못했습니다'+(r&&r.error?': '+r.error:''));
    }).catch(function(){sb.disabled=false;li.style.opacity='1';alert('서버에 연결하지 못했습니다');});
  };
  var row=el('div','dt-btns');row.appendChild(nt);row.appendChild(sb);li.appendChild(row);
  return li;
}
function todoList(d){
  var now=Date.now(),inbox=d.inbox||[],td=((d.tasks||{}).decide)||[];
  var dcIb={},taskOf={};
  inbox.forEach(function(x){if(x.status==='decide')dcIb[x.id]=1;if(x.decide&&x.decide.task!=null&&x.decide.task!=='')taskOf[nn(x.decide.task)]=1;});
  Object.keys(IB_HIDE).forEach(function(k){if(!dcIb[k]||now-IB_HIDE[k]>86400000)delete IB_HIDE[k];});lsSet('ibDcHide',IB_HIDE);
  var live={};td.forEach(function(x){live[nn(x.n)]=1;});
  Object.keys(DT_HIDE).forEach(function(k){if(!live[k]||now-DT_HIDE[k]>86400000)delete DT_HIDE[k];});lsSet('dcHide',DT_HIDE);
  Object.keys(DT_SEEN).forEach(function(k){if(!live[k])delete DT_SEEN[k];});
  var items=[];
  inbox.forEach(function(x){if(x.status==='decide'&&!x.answer&&!IB_HIDE[x.id]&&vis(x))items.push({k:'i',x:x,t:Number(x.done_ts||x.ts)||0,i:0});});
  var dta=d.dt_ans||{};
  td.forEach(function(x,i){var n=nn(x.n);if(!DT_SEEN[n])DT_SEEN[n]=now;if(DT_HIDE[n]||taskOf[n]||dta[n.toUpperCase()])return;items.push({k:'t',x:x,t:DT_SEEN[n],i:i});});
  lsSet('dtSeen',DT_SEEN);
  items.sort(function(a,b){return (a.t-b.t)||(a.i-b.i);});
  return items;
}
function renderTodo(d){
  if(!d)return;
  var box=document.getElementById('todo');box.textContent='';
  var items=todoList(d);
  box.className='todo'+(items.length?'':' none');
  var h=el('div','todo-h');h.appendChild(el('span',null,'다니엘 대표님 업무처리'+(items.length?' ('+items.length+'건)':'')));
  h.appendChild(el('b',null,items.length?'답을 기다리는 중':'지금 답할 것 없음'));box.appendChild(h);
  SEC_N=items.length;drawFab(SEC_N);
  if(!items.length)return;
  var ul=el('ul','todo-list');items.forEach(function(it){ul.appendChild(it.k==='i'?todoIb(it.x):dcTaskItem(it.x));});box.appendChild(ul);
}
/* 할 일 목록: 진행 중·대기는 눌러서 내용과 버튼, 끝난 일은 접힘 */
var TK_OPEN={},TK_REQ=lsGet('tkReq'),DONE_OPEN=false,TK_NOTE={},TK_MEMO={};
var TK_ACTS={wait:[['지금 진행','지금 진행','go'],['나중에','나중에',''],['빼기','빼기','out']],doing:[['나중에로 멈춤','나중에',''],['빼기','빼기','out']]};
function tkClean(d){
  var t=d.tasks||{},where={},st={},now=Date.now();
  ['wait','doing','done','decide'].forEach(function(k){(t[k]||[]).forEach(function(x){where[nn(x.n)]=k;});});
  (d.inbox||[]).forEach(function(x){st[x.id]=x.status;});
  Object.keys(TK_REQ).forEach(function(k){var r=TK_REQ[k];if(!r||where[k]!==r.col||st[r.id]==='done'||st[r.id]==='cancel'||now-r.ts>86400000)delete TK_REQ[k];});
  lsSet('tkReq',TK_REQ);
}
function tkSend(x,key,a,row){
  var n=nn(x.n);
  if(a[1]==='빼기'&&!confirm('['+n+'] '+(x.title||'')+'\n할 일 목록에서 뺄까요?'))return;
  var bs=row.querySelectorAll('button');[].forEach.call(bs,function(b){b.disabled=true;});
  var undo=function(){[].forEach.call(bs,function(b){b.disabled=false;});};
  var note=String(TK_NOTE[n]||'').trim();
  post({pw:PW,op:'send',text:('[작업목록] ['+n+'] '+(x.title||'')+' → '+a[1]+(note?' / 메모: '+note:'')).slice(0,500)}).then(function(r){
    if(r&&r.ok){TK_REQ[n]={act:a[1],label:a[0],id:r.id,ts:Date.now(),col:key};lsSet('tkReq',TK_REQ);delete TK_NOTE[n];load();return;}
    undo();alert('보내지 못했습니다'+(r&&r.error?': '+r.error:''));
  }).catch(function(){undo();alert('서버에 연결하지 못했습니다');});
}
function taskItem(x,key){
  var n=nn(x.n),open=!!TK_OPEN[n],req=TK_REQ[n];
  var li=el('li','tk-item'+(open?' open':''));
  var hd=el('button','tk-hd');hd.type='button';hd.setAttribute('aria-expanded',open?'true':'false');
  if(n)hd.appendChild(el('span','ag-n','['+n+']'));
  hd.appendChild(el('span','tk-t',x.title||''));
  if(x.later)hd.appendChild(el('span','tk-later','나중에'));
  hd.appendChild(el('span','tk-arr',open?'▲':'▼'));
  hd.onclick=function(){TK_OPEN[n]=!TK_OPEN[n];drawCols(LAST_D);};
  li.appendChild(hd);
  if(req)li.appendChild(el('div','tk-req',req.label+' 요청함 · 지시 #'+req.id));
  if(!open)return li;
  li.appendChild(el('div','tk-body',x.d||'자세한 내용이 없습니다'));
  var row=el('div','tk-btns');
  (TK_ACTS[key]||[]).forEach(function(a){
    if(key==='wait'&&x.later&&a[1]==='나중에')return;
    var b=el('button','tk-btn'+(a[2]?' '+a[2]:''),a[0]);b.type='button';b.disabled=!!req;b.onclick=function(){tkSend(x,key,a,row);};row.appendChild(b);
  });
  li.appendChild(row);
  /* 한 줄 메모: 위 버튼을 누르면 지시 끝에 붙고, [메모로 보내기]는 메모만 보낸다 */
  var mm=el('div','tk-memo');
  var nt=el('input','tk-note');nt.type='text';nt.maxLength=200;nt.placeholder='메모(선택) 예: 이번 주 안에, 글은 짧게';nt.setAttribute('aria-label','['+n+'] 메모');nt.value=TK_NOTE[n]||'';
  var mb=el('button','tk-btn memo','메모로 보내기');mb.type='button';mb.disabled=!String(nt.value).trim();
  nt.oninput=function(){TK_NOTE[n]=nt.value;mb.disabled=!nt.value.trim();};
  nt.onkeydown=function(e){if(e.key==='Enter'&&!e.isComposing&&!mb.disabled)mb.click();};
  mb.onclick=function(){
    var v=String(TK_NOTE[n]||'').trim();if(!v)return;mb.disabled=true;nt.disabled=true;
    post({pw:PW,op:'send',text:('[작업목록] ['+n+'] '+(x.title||'')+' → 메모: '+v).slice(0,500)}).then(function(r){
      if(r&&r.ok){delete TK_NOTE[n];TK_MEMO[n]=r.id;nt.blur();load();return;}
      mb.disabled=false;nt.disabled=false;alert('보내지 못했습니다'+(r&&r.error?': '+r.error:''));
    }).catch(function(){mb.disabled=false;nt.disabled=false;alert('서버에 연결하지 못했습니다');});
  };
  mm.appendChild(nt);mm.appendChild(mb);li.appendChild(mm);
  if(TK_MEMO[n])li.appendChild(el('div','tk-sent','메모를 보냈습니다 · 지시 #'+TK_MEMO[n]));
  return li;
}
function col(key,name,arr,fold){
  arr=arr||[];var w=el('div','ag-col '+key);
  if(fold){
    var hb=el('button','ag-colh');hb.type='button';hb.setAttribute('aria-expanded',DONE_OPEN?'true':'false');
    hb.appendChild(document.createTextNode(name+(DONE_OPEN?' ▲':' ▼')));hb.appendChild(el('span',null,arr.length+'건'));
    hb.onclick=function(){DONE_OPEN=!DONE_OPEN;drawCols(LAST_D);};w.appendChild(hb);
    if(!DONE_OPEN)return w;
  }else{var h=el('h3',null,name);h.appendChild(el('span',null,arr.length+'건'));w.appendChild(h);}
  var ul=el('ul');
  if(!arr.length){var li=el('li','plain');li.appendChild(el('span','ag-empty','없음'));ul.appendChild(li);}
  else arr.forEach(function(x){
    if(key==='done'){var l2=el('li','plain');var n=nn(x.n);if(n)l2.appendChild(el('span','ag-n','['+n+']'));l2.appendChild(el('span',null,x.title||''));ul.appendChild(l2);}
    else ul.appendChild(taskItem(x,key));
  });
  w.appendChild(ul);return w;
}
function drawCols(d){
  if(!d)return;var t=d.tasks||{};tkClean(d);
  var cl=document.getElementById('cols');cl.textContent='';
  cl.appendChild(col('doing','진행 중',t.doing));cl.appendChild(col('wait','대기',t.wait));cl.appendChild(col('done','끝난 일 (최근 10)',(t.done||[]).slice(0,10),true));
}
/* [165] 팀별 사용량(기본 접힘, 펼침·오늘/7일 고른 것은 이 기기에 기억). 달러는 정가로 바꿔 본 값(구독이라 실제 청구 아님) */
var US_OPEN=(function(){try{return localStorage.getItem('usOpen')==='1';}catch(e){return false;}})();
var US_WEEK=(function(){try{return localStorage.getItem('usWeek')==='1';}catch(e){return false;}})();
function usMoney(c){c=Number(c)||0;return c>0&&c<0.01?'$0.01 미만':'$'+c.toFixed(2);}
function usTok(n){n=Number(n)||0;if(n>=1e8)return (n/1e8).toFixed(n>=1e9?0:1)+'억';if(n>=1e4)return Math.round(n/1e4).toLocaleString('ko-KR')+'만';return n.toLocaleString('ko-KR');}
function drawUsage(d,now){
  var w=document.getElementById('usage');if(!w)return;var u=d.usage;
  if(!u||!u.rows){w.hidden=true;return;}
  w.hidden=false;w.textContent='';var t=u.tot||{};
  w.appendChild(foldBtn(US_OPEN,'팀별 사용량','오늘 '+usMoney(t.c1)+', 7일 '+usMoney(t.c7)+' (요금 환산)',false,function(){US_OPEN=!US_OPEN;try{localStorage.setItem('usOpen',US_OPEN?'1':'0');}catch(e){}drawUsage(LAST_D,Number(LAST_D.now)||Date.now());}));
  if(!US_OPEN)return;
  var bx=el('div','us-box fold-in');w.appendChild(bx);
  var sg=el('div','us-seg');sg.setAttribute('role','group');sg.setAttribute('aria-label','기간');
  [[false,'오늘'],[true,'최근 7일']].forEach(function(o){var b=el('button',null,o[1]);b.type='button';b.setAttribute('aria-pressed',US_WEEK===o[0]?'true':'false');
    b.onclick=function(){US_WEEK=o[0];try{localStorage.setItem('usWeek',US_WEEK?'1':'0');}catch(e){}drawUsage(LAST_D,Number(LAST_D.now)||Date.now());};sg.appendChild(b);});
  bx.appendChild(sg);
  var tk=US_WEEK?'t7':'t1',ck=US_WEEK?'c7':'c1';
  var mx=0;u.rows.forEach(function(r){if(r[ck]>mx)mx=r[ck];});
  var ul=el('ul','us-list');ul.setAttribute('aria-label',(US_WEEK?'최근 7일':'오늘')+' 팀별 사용량');
  function row(nm,a,tok,cost,tot){
    var li=el('li','us-row'+(tot?' tot':'')+(!tot&&!(tok>0)?' zero':''));
    var n=el('span','us-nm');if(!tot){var dot=el('i');dot.style.background=color(a);n.appendChild(dot);}n.appendChild(document.createTextNode(nm));li.appendChild(n);
    var br=el('span','us-bar');br.setAttribute('aria-hidden','true');if(!tot&&mx>0&&cost>0){var f=el('i');f.style.width=Math.max(2,Math.round(cost/mx*100))+'%';f.style.background=color(a);br.appendChild(f);}li.appendChild(br);
    var v=el('span','us-v',tok>0?usMoney(cost):'0');if(tok>0)v.appendChild(el('small',null,usTok(tok)+' 토큰'));li.appendChild(v);
    return li;
  }
  u.rows.forEach(function(r){ul.appendChild(row(r.agent==='etc'?'기타':short(r.label||r.agent),r.agent,r[tk],r[ck],false));});
  ul.appendChild(row('합계','',t[tk],t[ck],true));
  bx.appendChild(ul);
  /* 어느 컴퓨터 숫자가 들어갔는지(두 컴퓨터 합계) */
  var got={};(u.pcs||[]).forEach(function(p){got[p.pc]=p.ts;});
  var names=[];(d.online||[]).forEach(function(o){if(names.indexOf(o.pc)<0)names.push(o.pc);});Object.keys(got).forEach(function(p){if(names.indexOf(p)<0)names.push(p);});
  var parts=names.map(function(p){return got[p]?p+' '+ago(now-got[p]):p+' 아직 안 들어옴';});
  var nt=el('div','us-note');
  nt.appendChild(el('b',null,'요금 환산: '));nt.appendChild(document.createTextNode('쓴 양을 정가로 바꿔 본 값입니다. 구독이라 실제로 이만큼 나가지는 않습니다.'));
  nt.appendChild(el('br'));nt.appendChild(document.createTextNode('두 컴퓨터 합계 ('+parts.join(', ')+' 갱신). 최근 7일은 오늘 포함.'));
  bx.appendChild(nt);
}
/* 최근 기록(기본 접힘) */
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
var IB_FOLD=(function(){try{return localStorage.getItem('ibFold')!=='0';}catch(e){return true;}})();
var LOG_SHOW=5,IB_LAST=[],LOG_LAST=[],IB_MORE=false,LOG_MORE=false,LOG_OPEN=false;
function moreBtn(open,hidden,word,fn){var b=el('button','ib-more ag-logmore',open?'▲ 접기':'▼ 지난 '+word+' '+hidden+'건 더 보기');b.type='button';b.setAttribute('aria-expanded',open?'true':'false');b.onclick=fn;return b;}
function renderLog(log){
  LOG_LAST=log||[];var sec=document.getElementById('logsec');sec.textContent='';
  var all=LOG_LAST.filter(vis),nTest=LOG_LAST.length-LOG_LAST.filter(function(r){return !r.test;}).length;
  var now=LAST_D&&Number(LAST_D.now)||Date.now();
  sec.appendChild(foldBtn(LOG_OPEN,'최근 기록',all.length?'마지막 '+ago(now-all[0].ts):'기록 없음',false,function(){LOG_OPEN=!LOG_OPEN;renderLog(LOG_LAST);}));
  if(!LOG_OPEN)return;
  var lg=el('div','ag-log fold-in');sec.appendChild(lg);
  if(!all.length)lg.appendChild(el('div','ag-logempty','아직 기록이 없습니다. 팀이 일을 시작하면 여기에 쌓입니다.'));
  else{
    var hd=el('div','ag-row hd');['시각','팀','구분','일','결과'].forEach(function(x){hd.appendChild(el('span',null,x));});lg.appendChild(hd);
    (LOG_MORE?all:all.slice(0,LOG_SHOW)).forEach(function(r){lg.appendChild(logRow(r));});
    if(all.length>LOG_SHOW)lg.appendChild(moreBtn(LOG_MORE,all.length-LOG_SHOW,'기록',function(){LOG_MORE=!LOG_MORE;renderLog(LOG_LAST);}));
  }
  if(nTest){var tb=el('button','ib-more ag-logmore',SHOW_TEST?'시험 기록 숨기기':'시험 기록 '+nTest+'건도 보기');tb.type='button';tb.onclick=function(){SHOW_TEST=!SHOW_TEST;render(LAST_D);};lg.appendChild(tb);}
}
function ibRestart(id,btn){
  if(!confirm('지시 #'+id+'을(를) 다시 시작할까요? 대기 줄 맨 앞으로 가서 본부팀이 이어서 합니다.'))return;
  btn.disabled=true;btn.textContent='보내는 중…';
  post({pw:PW,op:'restart',id:id}).then(function(d){if(!d||!d.ok)alert((d&&d.error)||'다시 시작하지 못했습니다');load();})
    .catch(function(){alert('서버에 연결하지 못했습니다');btn.disabled=false;btn.textContent='다시 시작';});
}
function ibCancel(id,btn){
  if(!confirm('지시 #'+id+'을(를) 취소할까요? 아직 시작하지 않은 지시만 취소됩니다.'))return;
  btn.disabled=true;
  post({pw:PW,op:'cancel',id:id}).then(function(d){
    if(!d.ok){alert(d.error||'취소하지 못했습니다');}
    load();
  }).catch(function(){alert('서버에 연결하지 못했습니다');btn.disabled=false;});
}
/* 본부팀 보고: 5초마다 새 것만 받아 지시 아래에 붙인다 */
var CH_LAST=0,CH_T=null,CH_ALL=[],CH_BY={};
function renderChat(arr,append){
  arr=arr||[];if(!append){CH_ALL=[];CH_LAST=0;CH_BY={};}
  var got=0;
  /* 이미 받은 보고는 '안 봄(u)' 표시만 새로 받는다 — 다른 기기에서 본 것도 여기서 꺼진다 */
  arr.forEach(function(m){if(m.id<=CH_LAST){var o=CH_BY[m.id];if(o)o.u=m.u;return;}CH_ALL.push(m);CH_BY[m.id]=m;CH_LAST=m.id;got++;});
  if(CH_ALL.length>200)CH_ALL=CH_ALL.slice(-200);
  if(append&&got&&!typing())reList();
}
/* 안 본 보고(지시 #93): 서버가 준 u + 이 화면에서 방금 본 것(UR_MARK). 본 기록은 서버(agent_seen)에 둬서 휴대폰·PC 가 같이 쓴다.
   UR_KEEP: 이번에 빨갛게 보였던 보고·지시는 새로고침 전까지 자리를 지킨다(보는 중에 목록이 접혀 사라지지 않게) */
var UR_MARK={},UR_KEEP={},UR_KEEPI={},UR_TM={},UR_IO=null;
function isUr(m){return !!(m&&m.u)&&m.who!=='me'&&!UR_MARK[m.id];}
function urRows(id){return rpFor(id).filter(isUr);}
function urMap(){var mp={},tot=0;IB_LAST.filter(vis).forEach(function(x){var n=urRows(x.id).length;if(n){mp[x.id]=n;tot+=n;}});return {by:mp,tot:tot};}
function secUr(){return CH_ALL.filter(function(m){return (m.who==='brief'||(m.who==='secretary'&&!m.inbox_id&&/^비서실장 아침 브리핑/.test(m.text||'')))&&!m.test&&isUr(m);});}
function urSend(ids){
  if(!ids.length||!PW)return;
  ids.forEach(function(i){UR_MARK[i]=1;});
  post({pw:PW,op:'seen',ids:ids}).then(function(d){if(!d||!d.ok)ids.forEach(function(i){delete UR_MARK[i];});}).catch(function(){ids.forEach(function(i){delete UR_MARK[i];});});
}
function urSeen(id){
  var ids=urRows(id).map(function(m){return m.id;});if(!ids.length)return;
  urSend(ids);
  var w=document.querySelector('.ib-item[data-ur="'+id+'"]');
  if(w){w.classList.remove('ur');[].forEach.call(w.querySelectorAll('.rp-row.ur'),function(r){r.classList.remove('ur');var d=r.querySelector('.ur-dot');if(d)d.remove();});var p=w.querySelector('.ur-pill');if(p)p.remove();}
  urTotals();
}
function urClear(){if(UR_IO)UR_IO.disconnect();Object.keys(UR_TM).forEach(function(k){clearTimeout(UR_TM[k]);});UR_TM={};}
function urWatch(w,id){
  w.setAttribute('data-ur',id);
  w.addEventListener('click',function(){urSeen(id);});
  if(typeof IntersectionObserver!=='function')return;
  if(!UR_IO)UR_IO=new IntersectionObserver(function(es){es.forEach(function(e){
    var k=e.target.getAttribute('data-ur');
    var big=e.isIntersecting&&(e.intersectionRatio>=0.5||e.intersectionRect.height>=window.innerHeight*0.4);
    if(big&&!UR_TM[k])UR_TM[k]=setTimeout(function(){delete UR_TM[k];if(document.hidden||SEC_OPEN||document.querySelector('.lb'))return;urSeen(k);},1500);
    else if(!big&&UR_TM[k]){clearTimeout(UR_TM[k]);delete UR_TM[k];}
  });},{threshold:[0,0.25,0.5,0.75,1]});
  UR_IO.observe(w);
}
/* 개수: 제목 옆·위 탭·브라우저 탭 이름·접힌 단추·비서실장 버튼 */
function urTotals(){
  var u=urMap(),t=u.tot;
  ['urH2','urH2b'].forEach(function(i){var h=document.getElementById(i);if(h){h.hidden=!t;h.textContent=t>99?'99+':String(t);h.setAttribute('aria-label','안 본 보고 '+t+'건');h.title='안 본 보고 '+t+'건';}});
  var a=document.querySelector('#main nav a[aria-current]');
  if(a){var s=document.getElementById('urTab');if(!s){s=el('span','ur-n');s.id='urTab';s.style.marginLeft='6px';a.appendChild(s);}s.hidden=!t;s.textContent=t>99?'99+':String(t);s.setAttribute('aria-label','안 본 보고 '+t+'건');}
  document.title=(t?'('+t+') ':'')+'나의 회사';
  [].forEach.call(document.querySelectorAll('.ur-n[data-k]'),function(s){var k=s.getAttribute('data-k'),n=0;
    if(k==='fold')n=t;else String(k).split(',').forEach(function(i){n+=u.by[i]||0;});
    s.hidden=!n;s.textContent='안 본 보고 '+n;});
  drawFab(SEC_N);
}
function urBadge(k,n){var s=el('span','ur-n','안 본 보고 '+n);s.setAttribute('data-k',k);if(!n)s.hidden=true;return s;}
document.addEventListener('visibilitychange',function(){if(!document.hidden&&PW&&!typing())reList();});
var RP_OPEN={};
function rpFor(id){return CH_ALL.filter(function(m){return m.inbox_id==id&&m.who!=='me';});}
/* [128] 보고한 팀 이름: who 는 팀 카드 키(본부1팀 'main', 본부2팀 'bonbu2') */
function whoName(w){return w==='bonbu2'?'본부2팀':w==='brief'?'아침 브리핑':w==='secretary'?(B3?'본부3팀':'비서실장'):'본부1팀';}
function rpBlock(x){
  var rs=rpFor(x.id);if(!rs.length)return null;
  var b=el('div','rp'),open=!!RP_OPEN[x.id];
  /* 접혀 있어도 안 본 보고는 모두 보여 준다(새것부터) */
  var keep=rs.filter(function(m){return isUr(m)||UR_KEEP[m.id];});
  var shown=open?rs.slice().reverse():(keep.length?keep.slice().reverse():[rs[rs.length-1]]);
  shown.forEach(function(m){var u=isUr(m);if(u)UR_KEEP[m.id]=1;
    var r=el('div','rp-row'+(u?' ur':'')),t=el('span','rp-t');
    if(u)t.appendChild(el('i','ur-dot'));
    t.appendChild(document.createTextNode(whoName(m.who)+' 보고 · '+kst(m.ts)+(m.pc?' · '+m.pc:'')));
    r.appendChild(t);r.appendChild(document.createTextNode(m.text||''));b.appendChild(r);});
  if(rs.length>1&&(open||rs.length>shown.length)){var tg=el('button','rp-tg',open?'▲ 보고 접기':'▼ 보고 '+rs.length+'건 모두 보기');tg.type='button';tg.onclick=function(){RP_OPEN[x.id]=!RP_OPEN[x.id];reList();};b.appendChild(tg);}
  return b;
}
function chatPoll(){clearTimeout(CH_T);CH_T=setTimeout(function(){
  if(!PW||document.hidden){chatPoll();return;}
  post({pw:PW,op:'chat',after:CH_LAST}).then(function(d){if(d.ok&&d.chat&&d.chat.length)renderChat(d.chat,true);chatPoll();}).catch(function(){chatPoll();});
},5000);}
function ibOpen(x){return x.status==='sent'||x.status==='taken'||x.status==='wait'||x.status==='answered'||x.status==='doing';}
function ibItem(x){
  var st=IB_LABEL[x.status]?x.status:'sent';
  var w=el('div','ib-item '+st+(ibOpen(x)?' open':'')+(x.test?' test':''));
  w.appendChild(el('span','ib-id','#'+(x.id==null?'':x.id)));
  var m=el('div','ib-main');
  m.appendChild(el('div','ib-text',x.text||''));
  if(x.att&&x.att.length)m.appendChild(attRow(x.att,'#'+x.id));
  var meta=el('div','ib-meta');
  var cwy=st==='wait'&&String(x.wait_why||'').indexOf('대표님 기다리는 중')===0; /* [252] 상태 칸 대신 아래 회색 한 줄로 */
  var b=el('span','ib-st '+st);if(st==='doing')b.appendChild(el('i','ag-dot'));b.appendChild(document.createTextNode(x.status_label||IB_LABEL[st]));if(!cwy)meta.appendChild(b);
  if(x.test)meta.appendChild(testTag());
  if(st==='sent'&&x.q)meta.appendChild(el('span','ib-q',x.q+'번째'));
  meta.appendChild(el('span',null,kst(x.ts)+' 보냄'));
  if(x.pc)meta.appendChild(el('span','ib-pc',(x.team_label?x.team_label+' · ':'')+x.pc+'에서 처리'));
  else if(st==='sent')meta.appendChild(el('span',null,x.q>1?'앞 지시를 컴퓨터가 가져간 뒤 차례로':'곧 컴퓨터가 가져갑니다'));
  else if(st==='cancel')meta.appendChild(el('span',null,'취소함'));
  /* [127] 멈춘 지시: 다시 시작(대기 줄 맨 앞으로 되돌려 본부팀이 다시 가져감) */
  if(x.stopped&&x.id!=null){meta.appendChild(el('span','ib-stop','멈춤'));var rb=el('button','ib-restart','다시 시작');rb.type='button';rb.onclick=function(){ibRestart(x.id,rb);};meta.appendChild(rb);}
  if((st==='sent'||st==='wait')&&x.id!=null){var cb=el('button','ib-cancel','취소');cb.type='button';cb.onclick=function(){ibCancel(x.id,cb);};meta.appendChild(cb);}
  m.appendChild(meta);
  /* [128] 기다리는 이유(서버가 지금 잠금으로 매번 새로 계산) */
  if(st==='wait'&&x.wait_why)m.appendChild(cwy?el('div','gy-ln',x.wait_why):el('div','ib-why','기다리는 이유: '+x.wait_why));
  /* [133] 단계 표시(작게) */
  if(x.steps&&ibOpen(x))m.appendChild(stepBar(x.steps,Number((LAST_D||{}).now)||Date.now(),'',true));
  var fin=st==='done'||st==='decide';
  if(fin||(x.result&&!(st==='wait'&&x.wait_why))){
    var r=el('div','ib-res');
    var d=(x.taken_ts&&x.done_ts)?dur(Number(x.done_ts)-Number(x.taken_ts)):'';
    var lb=st==='decide'?'결정 필요':('답변'+(d?' · '+d+' 걸림':''));
    if(fin&&lb)r.appendChild(el('b',null,lb));
    r.appendChild(document.createTextNode(x.result||(fin?'결과 없음':'')));
    m.appendChild(r);
  }
  if(x.decide&&x.answer)m.appendChild(dcBlock(x));
  else if(st==='decide'&&!x.answer)m.appendChild(el('div','ib-go',IB_HIDE[x.id]?'답을 보냈습니다. 본부팀이 이어서 합니다.':'↑ 맨 위 "다니엘 대표님 업무처리"에서 답해 주세요'));
  var rpb=rpBlock(x);if(rpb)m.appendChild(rpb);
  /* 안 본 보고가 있으면 왼쪽 빨간 띠 + 빨간 점(지시 #93) */
  var un=urRows(x.id).length;
  if(un){w.classList.add('ur');UR_KEEPI[x.id]=1;var pl=el('span','ur-pill');pl.appendChild(el('i','ur-dot'));pl.appendChild(document.createTextNode('안 본 보고 '+un+'건'));meta.insertBefore(pl,meta.firstChild);urWatch(w,x.id);}
  w.appendChild(m);return w;
}
/* 결정 펼침: 정할 것·선택지(시안 사진)·추천·선택 버튼+메모. 답 안 한 것은 기본 펼침 */
var DC_OPEN={},DC_NOTE={},IMG={};
function redrawDc(){if(IT_ON){renderItems(IB_LAST);renderTodoIt(LAST_D);return;}renderInbox(IB_LAST);renderTodo(LAST_D);}
/* [163] 지시에 붙은 사진: 작은 그림 줄, 누르면 크게(Esc·누르면 닫힘). 사진은 한 번 받으면 IMG 에 두고 다시 안 받는다 */
var IMG_W={};
function imgGet(fid,cb){
  if(IMG[fid]){cb(IMG[fid]);return;}
  if(IMG_W[fid]){IMG_W[fid].push(cb);return;}
  IMG_W[fid]=[cb];
  var done=function(u){var a=IMG_W[fid]||[];delete IMG_W[fid];a.forEach(function(f){f(u);});};
  post({pw:PW,op:'file',id:fid}).then(function(d){if(d&&d.ok){IMG[fid]='data:'+d.mime+';base64,'+d.data;done(IMG[fid]);}else done(null);}).catch(function(){done(null);});
}
function lbShow(u,alt){
  var o=el('div','lb');o.setAttribute('role','dialog');o.setAttribute('aria-label',alt||'사진 크게');o.tabIndex=-1;
  var b=el('img');b.src=u;b.alt=alt||'사진 크게';o.appendChild(b);
  var close=function(){document.removeEventListener('keydown',esc);if(o.parentNode)o.parentNode.removeChild(o);};
  var esc=function(e){if(e.key==='Escape'){e.stopPropagation();close();}};
  o.onclick=close;document.addEventListener('keydown',esc);document.body.appendChild(o);o.focus();
}
function attRow(ids,who){
  var r=el('div','ib-atl');
  ids.forEach(function(fid,i){
    var b=el('button','ib-atb');b.type='button';b.setAttribute('aria-label',who+' 붙인 사진 '+(i+1)+' 크게 보기');
    var im=el('img');im.alt='';b.appendChild(im);r.appendChild(b);
    imgGet(fid,function(u){if(u){im.src=u;b.onclick=function(){lbShow(u,who+' 붙인 사진 '+(i+1));};}else{b.disabled=true;b.title='사진을 불러오지 못했습니다';}});
  });
  return r;
}
function dcImg(fid,wrap){
  var im=el('img','dc-img');im.alt='시안 사진';im.loading='lazy';wrap.appendChild(im);
  var show=function(u){im.src=u;im.onclick=function(){var o=el('div','lb');var b=el('img');b.src=u;b.alt='시안 크게';o.appendChild(b);o.onclick=function(){document.body.removeChild(o);};document.body.appendChild(o);};};
  if(IMG[fid]){show(IMG[fid]);return;}
  post({pw:PW,op:'file',id:fid}).then(function(d){
    if(d.ok){IMG[fid]='data:'+d.mime+';base64,'+d.data;show(IMG[fid]);}else{im.replaceWith(el('div','dc-noimg','사진을 불러오지 못했습니다'));}
  }).catch(function(){});
}
/* [197] 결정 답 이름: 'A'→A안, 보류, '의견'(옛 '메모대로')→대표님 의견 */
function ansOp(a){return a==='의견'||a==='메모대로';}
function ansLb(a){return a==='보류'?'보류':ansOp(a)?'대표님 의견':a+'안';}
/* [197] 의견 칸(여러 줄, 1,000자): 이름표 + 안내 + 글칸 + [의견으로 보내기]·글자 수. 글이 비면 버튼은 꺼짐 */
function dcFree(x,lab){
  var box=el('div','dc-free');
  var lb=el('label','dc-free-h','의견·메모');box.appendChild(lb);
  var ta=el('textarea','dc-note dc-free-in');ta.maxLength=1000;ta.rows=3;ta.placeholder='선택지 말고 직접 적어 보내셔도 돼요. 예: B안처럼 하되 사진은 그대로 둬 주세요';
  var tid='dcf-'+x.id;ta.id=tid;lb.htmlFor=tid;ta.setAttribute('aria-label',lab+' 의견');ta.value=DC_NOTE[x.id]||'';box.appendChild(ta);
  var row=el('div','dc-free-row');var go=el('button','dc-btn dc-free-go','의견으로 보내기');go.type='button';
  var cnt=el('span','dc-free-n');row.appendChild(go);row.appendChild(cnt);box.appendChild(row);
  var sync=function(){var v=ta.value.trim();go.disabled=!v;cnt.textContent=ta.value.length+' / 1000자';};
  ta.oninput=function(){DC_NOTE[x.id]=ta.value;sync();};sync();
  box.appendChild(el('div','dt-help','위 선택 버튼을 누르면 여기 적은 글이 메모로 같이 가요. [의견으로 보내기]는 선택지 없이 이 글만 보내요.'));
  return {box:box,ta:ta,go:go};
}
/* [197] 결정 답 보내기(선택 버튼·의견 공용). choice 빈칸 = 의견만 */
function dcAnswer(x,choice,note,wrap){
  var bt=wrap.querySelectorAll('button,textarea');var on=function(v){[].forEach.call(bt,function(z){z.disabled=!v;});};on(false);
  post(IT_ON?{pw:PW,op:'item',act:'answer',id:x.id,choice:choice,note:note}:{pw:PW,op:'answer',id:x.id,choice:choice,note:note}).then(function(d){
    if(!d||!d.ok){alert((d&&d.error)||'보내지 못했습니다');on(true);var g=wrap.querySelector('.dc-free-go'),t=wrap.querySelector('.dc-free-in');if(g&&t)g.disabled=!t.value.trim();return;}
    delete DC_NOTE[x.id];load();
  }).catch(function(){alert('서버에 연결하지 못했습니다');on(true);});
}
/* [232] 새 모양 결정 카드: 네 줄(왜·안 정하면·걸리는 시간·추천) → 선택 버튼+좋은 점·아쉬운 점(없으면 설명 전부) → [자세히 보기]·[무슨 말이에요?] → 의견. 네 칸이 하나도 없으면 옛 모양 그대로 */
function dcNew(D){return !!(D.why||D.miss||D.mins||D.rec_why);}
function dcLines(D){var r=(D.options||[]).filter(function(o){return o.rec;})[0];return cxDl([['왜 정하나요',D.why],['안 정하면',D.miss],['걸리는 시간',D.mins],['팀 추천',D.rec_why||(r&&r.title)||'',r?r.key+'안':'','good']]);}
/* 좋은 점·아쉬운 점 두 줄(없는 줄은 안 그림). 둘 다 있을 때만 긴 설명을 [자세히 보기]로 접는다 — 단점이 접힌 채 고르지 않게 */
function dcGr(o,to){[['좋은 점: ',o.good,'g'],['아쉬운 점: ',o.risk,'r']].forEach(function(r){if(!r[1])return;var p=el('p','dc-gr '+r[2]);p.appendChild(el('b',null,r[0]));p.appendChild(document.createTextNode(r[1]));to.appendChild(p);});}
function dcFold(o){return !!(o.good&&o.risk);}
function dcWhat(D){var ul=el('ul','dc-what');(D.what||[]).forEach(function(t){ul.appendChild(el('li',null,t));});return ul;}
/* 선택지 카드(제목·설명·시안). more=1(새 카드의 [자세히 보기])이면 위에 이미 다 보인 글은 빼고, 더 볼 것이 없는 선택지는 안 그림. 시안이 없으면 사진 칸도 없음 */
function dcMore(o){return !!((o.files||[]).length||(dcFold(o)&&o.desc));}
function dcOpts(D,ans,more){
  var g=el('div','dc-opts');
  (D.options||[]).forEach(function(o){
    if(more&&!dcMore(o))return;
    var c=el('div','dc-op'+(o.rec?' rec':'')+(ans===o.key?' pick':''));
    var h=el('div','dc-oh');h.appendChild(el('span','dc-k',o.key));h.appendChild(el('span','dc-t',o.title||''));if(o.rec)h.appendChild(el('span','dc-rec','추천'));c.appendChild(h);
    if(!more)dcGr(o,c);
    if(o.desc&&(!more||dcFold(o)))c.appendChild(el('div','dc-d',o.desc));
    var fs=o.files||[];if(fs.length){var iw=el('div','dc-imgs');fs.forEach(function(f){dcImg(f,iw);});c.appendChild(iw);}
    g.appendChild(c);
  });
  return g;
}
function dcFresh(x,D,q,open){
  q.appendChild(dcLines(D));
  if(!D.why)q.appendChild(dcWhat(D));
  var s0=el('div','dc-ans');s0.appendChild(el('h4',null,'선택하기'));
  var fr=dcFree(x,itNo(x)),note=fr.ta,pk=el('div','dc-pick');
  (D.options||[]).concat([{key:'보류'}]).forEach(function(o){
    var hold=o.key==='보류',w=el('div','dc-pk'),b=el('button','dc-btn'+(o.rec?' rec':'')+(hold?' hold':''));b.type='button';
    if(hold)b.textContent='보류';else{b.appendChild(el('b',null,o.key+'안'));if(o.title)b.appendChild(el('span','dc-bt',o.title));if(o.rec)b.appendChild(el('span','dc-br','추천'));}
    b.onclick=function(){if(!confirm((hold?'보류':o.key+'안')+'(으)로 보낼까요?'+(note.value.trim()?' 적은 의견도 메모로 같이 갑니다.':'')+' 바로 본부팀에 전달됩니다.'))return;dcAnswer(x,o.key,note.value.trim(),s0);};
    w.appendChild(b);if(hold)w.appendChild(el('p',null,'지금 정하지 않고 그대로 둬요.'));else{dcGr(o,w);if(o.desc&&!dcFold(o))w.appendChild(el('p','dc-full',o.desc));}pk.appendChild(w);
  });
  fr.go.onclick=function(){var v=note.value.trim();if(!v){note.focus();return;}if(!confirm('이 의견으로 보낼까요? 바로 본부팀에 전달됩니다.'))return;dcAnswer(x,'',v,s0);};
  s0.appendChild(pk);
  var ax=el('div','cx-aux dc-aux'),tg=cxBtn('sub',open?'자세히 접기':'자세히 보기','',function(){DC_OPEN[x.id]=!open;redrawDc();});tg.setAttribute('aria-expanded',open?'true':'false');
  var hasW=!!(D.why&&(D.what||[]).length),hasO=(D.options||[]).some(dcMore);
  if(hasW||hasO)ax.appendChild(tg);ax.appendChild(cxAskBtn({target:x.id},x.title||x.text));s0.appendChild(ax);
  if(open){if(hasW){var w1=el('div');w1.appendChild(el('h4',null,'무엇을 정하나요'));w1.appendChild(dcWhat(D));s0.appendChild(w1);}if(hasO)s0.appendChild(dcOpts(D,'',1));}
  s0.appendChild(fr.box);q.appendChild(s0);
}
function dcBlock(x){
  var D=x.decide,box=el('div');var ans=x.answer;var open=(x.id in DC_OPEN)?!!DC_OPEN[x.id]:!ans&&!dcNew(D);
  /* [133] 답 안 한 결정: 정할 것 + 선택 버튼을 펼치지 않아도 늘 보여 준다. 접고 펼치는 건 선택지 설명·시안 사진만 */
  if(!ans){
    var q=el('div','dc dq');
    if(dcNew(D)){dcFresh(x,D,q,open);box.appendChild(q);return box;}
    var wl=el('ul','dc-what');(D.what||[]).forEach(function(t){wl.appendChild(el('li',null,t));});q.appendChild(wl);
    var s0=el('div','dc-ans');s0.appendChild(el('h4',null,'선택하기'));
    /* [197] 의견 칸 하나: 선택 버튼을 누르면 이 글이 메모로 같이 가고, [의견으로 보내기]는 선택지 없이 글만 보낸다 */
    var fr=dcFree(x,'지시 #'+x.id),note=fr.ta;
    var bs=el('div','dc-btns');
    (D.options||[]).concat([{key:'보류'}]).forEach(function(o){
      var b=el('button','dc-btn'+(o.rec?' rec':'')+(o.key==='보류'?' hold':''));b.type='button';
      if(o.key==='보류')b.textContent='보류';else{b.appendChild(el('b',null,o.key+'안'));if(o.title)b.appendChild(el('span','dc-bt',o.title));if(o.rec)b.appendChild(el('span','dc-br','추천'));}
      b.onclick=function(){
        var lab=o.key==='보류'?'보류':o.key+'안';if(!confirm(lab+'(으)로 보낼까요?'+(note.value.trim()?' 적은 의견도 메모로 같이 갑니다.':'')+' 바로 본부팀에 전달됩니다.'))return;
        dcAnswer(x,o.key,note.value.trim(),s0);
      };bs.appendChild(b);
    });
    fr.go.onclick=function(){var v=note.value.trim();if(!v){note.focus();return;}if(!confirm('이 의견으로 보낼까요? 바로 본부팀에 전달됩니다.'))return;dcAnswer(x,'',v,s0);};
    s0.appendChild(bs);s0.appendChild(fr.box);q.appendChild(s0);box.appendChild(q);
  }
  var tg=el('button','dc-tg'+(ans?' done':' sub'),ans?((ansOp(ans)?'대표님 의견으로 답함':ansLb(ans)+' 선택함')+' '+(open?'▲ 접기':'▼ 내용 보기')):(open?'▲ 선택지 설명 접기':'▼ 선택지 설명·시안 보기'));tg.type='button';tg.setAttribute('aria-expanded',open?'true':'false');
  tg.onclick=function(){DC_OPEN[x.id]=!open;redrawDc();};box.appendChild(tg);
  /* [232] 옛 모양 카드에도 [무슨 말이에요?] */
  if(!ans){var ax=el('div','cx-aux dc-aux');box.removeChild(tg);tg.className='cx-b sub';tg.textContent=open?'설명 접기':'설명·시안 보기';ax.appendChild(tg);ax.appendChild(cxAskBtn({target:x.id},x.title||x.text));ax.style.marginTop='10px';box.appendChild(ax);}
  if(!open)return box;
  var p=el('div','dc');
  if(ans){var s1=el('div');s1.appendChild(el('h4',null,'무엇을 정해야 하나요'));var ul=el('ul','dc-what');(D.what||[]).forEach(function(t){ul.appendChild(el('li',null,t));});s1.appendChild(ul);var dl=dcLines(D);if(dcNew(D)&&dl){dl.style.marginTop='10px';s1.appendChild(dl);}p.appendChild(s1);}
  var s2=el('div');s2.appendChild(el('h4',null,'선택지'));var g=dcOpts(D,ans,0);
  s2.appendChild(g);p.appendChild(s2);
  if(ans){var s3=el('div','dc-ans');s3.appendChild(el('div','dc-done','내 답: '+(ansOp(ans)?'대표님 의견':ansLb(ans))+(x.answer_ts?' ('+kst(x.answer_ts)+')':'')+', 본부팀에 보냈습니다'));
    if(x.answer_note){var nb=el('div','dc-said');nb.appendChild(el('b',null,ansOp(ans)?'보낸 의견':'같이 보낸 메모'));nb.appendChild(el('div','dc-said-t',x.answer_note));s3.appendChild(nb);}p.appendChild(s3);}
  box.appendChild(p);return box;
}
/* 지시와 보고: 진행 중인 지시는 늘 보이고, 끝난 지시만 "지난 지시 n건"으로 접힘 */
function renderInbox(arr){
  IB_LAST=arr||[];var box=document.getElementById('inbox');box.textContent='';urClear();
  var list=IB_LAST.filter(vis),ur=urMap();
  /* 지시 #41: 지시와 보고 전체를 접기(기본 접힘, 상태는 이 기기에 기억) */
  var opn=list.filter(ibOpen),dec=list.filter(function(x){return x.status==='decide';}).length;
  var fb=el('button','ib-more ib-fold',(IB_FOLD?'▼ 펼치기':'▲ 접기')+' · 진행 중 '+opn.length+'건'+(dec?' · 결정 필요 '+dec+'건':''));fb.type='button';fb.setAttribute('aria-expanded',IB_FOLD?'false':'true');
  if(IB_FOLD)fb.appendChild(urBadge('fold',ur.tot));
  if(IB_FOLD&&opn.length){var ln=el('span','ib-fold-sub',opn.slice(0,3).map(function(x){return '#'+x.id+' '+String(x.text||'').split('\n')[0].slice(0,24);}).join(' / '));fb.appendChild(ln);}
  fb.onclick=function(){IB_FOLD=!IB_FOLD;try{localStorage.setItem('ibFold',IB_FOLD?'1':'0');}catch(e){}renderInbox(IB_LAST);};
  box.appendChild(fb);
  if(IB_FOLD){urTotals();return;}
  if(!list.length){box.appendChild(el('div','ib-empty','보낸 지시가 없습니다. 위 칸에 목표를 적어 보내 보세요.'));urTotals();return;}
  var open=list.filter(ibOpen),past=list.filter(function(x){return !ibOpen(x);});
  /* 끝난 지시라도 안 본 보고가 있으면 접지 않고 진행 중 아래에 보여 준다 */
  var pastUr=IB_MORE?[]:past.filter(function(x){return ur.by[x.id]||UR_KEEPI[x.id];});
  var pastRest=IB_MORE?past:past.filter(function(x){return pastUr.indexOf(x)<0;});
  if(!open.length&&!pastUr.length)box.appendChild(el('div','ib-empty','지금 진행 중인 지시가 없습니다.'));
  open.forEach(function(x){box.appendChild(ibItem(x));});
  pastUr.forEach(function(x){box.appendChild(ibItem(x));});
  if(!pastRest.length){urTotals();return;}
  var b=el('button','ib-more',IB_MORE?'▲ 지난 지시 접기':'▼ 지난 지시 '+pastRest.length+'건');b.type='button';b.setAttribute('aria-expanded',IB_MORE?'true':'false');
  if(!IB_MORE)b.appendChild(urBadge(pastRest.map(function(x){return x.id;}).join(','),pastRest.reduce(function(n,x){return n+(ur.by[x.id]||0);},0)));
  if(open.length||pastUr.length)b.style.borderTop='2px solid #334155';
  b.onclick=function(){IB_MORE=!IB_MORE;renderInbox(IB_LAST);};box.appendChild(b);
  if(IB_MORE)past.forEach(function(x){box.appendChild(ibItem(x));});
  urTotals();
}
/* ===== [132-4] 한 목록(스위치 켜졌을 때만): 업무처리 결정·할 일 목록을 한 줄 모양(itemRow) 하나로 =====
   서버 d.list 한 행 = { id, title, body, refs[], owner, owner_label, k(todo|doing|next|decide|stop|done), label, end, later, ord, q, team_label, pc, ts, taken_ts, done_ts, result, why, steps, stall, decide, answer… }
   버튼은 모두 op 'item' {id, act} → 서버 itemSet 한 길. 끝나면 다시 읽는다 */
var IT_GROUPS=[['doing','진행 중','#1d4ed8','시작한 일은 순서를 바꿀 수 없어요'],['stop','멈춤','#b45309','다시 시작을 누르면 대기 맨 위로 가서 이어서 해요'],['decide','결정 필요','#c2410c','맨 위 "다니엘 대표님 업무처리"에서 답해 주세요'],['cw','대표님 기다리는 중','#64748b','누르시거나 로그인하시면 저절로 이어서 해요'],['next','다음 단계 대기','#7e22ce','앞 일이 끝나면 저절로 시작해요'],['todo','지금 할 일','#475569','위에서부터 차례로 가져가요. ▲▼ 버튼이나 ≡ 를 끌어서 순서를 바꿔요'],['resv','예약','#0e7490','가까운 날짜부터. 날짜가 되면 저절로 지금 할 일 맨 앞으로 가요'],['done','끝난 일','#15803d','']];
var IT_ST={doing:'doing',stop:'stop',decide:'decide',next:'wait',todo:'tw'};
/* 한 줄이 들어갈 칸: 나중에 → 예약, [252] 대표님을 기다리는 일(k 는 next 그대로) → cw */
function itGK(x){return x.k==='todo'&&x.later?'resv':x.k==='next'&&x.ceo?'cw':x.k;}
var IT_OPEN={},IT_MEMO={},IT_NOTE={},IT_BUSY={},IT_DATE={},IT_DV={},IT_PCO={},IT_DONE_N=20,IT_Q='';
/* [158] 끝난 일 칸 접힘·펼침은 이 기기에 기억(기본 접힘) — 새로고침·자동 새로고침 뒤에도 그대로 */
var IT_DONE_OPEN=(function(){try{return localStorage.getItem('itDoneOpen')==='1';}catch(e){return false;}})();
/* [161] 다른 칸(진행 중·멈춤·결정 필요·다음 단계 대기·지금 할 일·예약)도 머리줄을 누르면 접고 편다. 기본 펼침, 접은 칸만 이 기기에 기억 */
var IT_GFOLD=lsGet('itGFold'),IT_FOCUS='';
function itGOpen(k){return k==='done'?IT_DONE_OPEN:!IT_GFOLD[k];}
function itGSet(k,open){
  if(k==='done'){IT_DONE_OPEN=open;IT_DONE_N=20;try{localStorage.setItem('itDoneOpen',open?'1':'0');}catch(e){}return;}
  if(open)delete IT_GFOLD[k];else IT_GFOLD[k]=1;lsSet('itGFold',IT_GFOLD);
}
function itNo(x){return x.id>=134?'['+x.id+']':'#'+x.id;}
/* [150] 예약 칸 날짜: 서버 x.start = {day,time} 또는 {rf,rt,rtime}(범위, 참고) 또는 없음(날짜 미정) */
var IT_WK=['일','월','화','수','목','금','토'];
function itDayKo(day,now){var d=new Date(day+'T00:00:00Z'),y=new Date(Number(now)+9*3600e3).getUTCFullYear();return (d.getUTCFullYear()!==y?d.getUTCFullYear()+'년 ':'')+(d.getUTCMonth()+1)+'월 '+d.getUTCDate()+'일('+IT_WK[d.getUTCDay()]+')';}
function itRel(day,now){var t=new Date(Number(now)+9*3600e3).toISOString().slice(0,10),n=Math.round((Date.parse(day)-Date.parse(t))/864e5);return n<=0?'오늘':n===1?'내일':n+'일 뒤';}
/* [153] 날짜 바꾸기 칸: 날짜(필수)+시각(고르면) → 바꾸기 / 날짜 미정으로. 지난 시각이면 지금 할 일로 바로 옮긴다고 한 번 묻는다 */
function itDatePick(x,now){
  var s=x.start||{},v=IT_DV[x.id]||(IT_DV[x.id]={d:s.day||new Date(Number(now)+33*3600e3).toISOString().slice(0,10),t:s.time||''});
  var w=el('div','it-date'),nm=itNo(x)+' '+(x.title||'');
  var l1=el('label','it-dl');l1.appendChild(el('span',null,'날짜'));var di=el('input','it-di');di.type='date';di.value=v.d;
  di.min=new Date(Number(now)+9*3600e3-365*864e5).toISOString().slice(0,10);di.max=new Date(Number(now)+9*3600e3+730*864e5).toISOString().slice(0,10);l1.appendChild(di);
  var l2=el('label','it-dl');l2.appendChild(el('span',null,'시각(고르면)'));var ti=el('input','it-di');ti.type='time';ti.value=v.t;l2.appendChild(ti);
  var sv=el('button','it-b go','이 날짜로');sv.type='button';var nd=el('button','it-b tg','날짜 미정으로');nd.type='button';
  var help=el('div','it-dh','');
  var upd=function(){v.d=di.value;v.t=ti.value;sv.disabled=!v.d;
    var past=v.d&&Date.parse(v.d+'T'+(v.t||'09:00')+':00+09:00')<=Date.now();
    help.textContent=!v.d?'날짜를 골라 주세요':past?'이미 지난 시각이에요. 누르면 지금 할 일 맨 앞으로 바로 옮겨요':v.t?'그날 '+v.t+'에 지금 할 일로 옮겨요':'시각을 안 고르면 그날 아침 9시에 지금 할 일로 옮겨요';
    help.className='it-dh'+(past?' past':'');return past;};
  di.oninput=ti.oninput=upd;di.onchange=ti.onchange=upd;upd();
  sv.onclick=function(){var past=upd();if(!v.d)return;
    itPost(x,'date',{day:v.d,time:v.t},[sv,nd],past?nm+'\n고른 시각이 이미 지났어요. 지금 할 일로 바로 옮길까요?':'',function(){delete IT_DV[x.id];IT_DATE[x.id]=false;});};
  nd.disabled=!(s&&s.day);
  nd.onclick=function(){itPost(x,'date',{day:'',time:''},[sv,nd],nm+'\n날짜 미정으로 둘까요? 저절로 옮겨지지 않아요.',function(){delete IT_DV[x.id];IT_DATE[x.id]=false;});};
  var row=el('div','it-drow');row.appendChild(l1);row.appendChild(l2);w.appendChild(row);w.appendChild(help);
  var br=el('div','it-drow');br.appendChild(sv);br.appendChild(nd);w.appendChild(br);
  return w;
}
function itStartKey(x){var s=x.start;return s&&s.day?'0'+s.day+(s.time||'09:00'):s&&s.rf?'1'+s.rf:'2';}
function itWhen(x,now){
  var s=x.start,w=el('div','it-when'+(s&&s.day?'':' none'));
  if(s&&s.day){w.appendChild(el('b',null,itDayKo(s.day,now)+(s.time?' '+s.time:'')));w.appendChild(el('span','it-rel',itRel(s.day,now)));return [w];}
  w.appendChild(el('b',null,'날짜 미정'));
  if(!(s&&s.rf))return [w];
  return [w,el('div','it-ref','참고 기간: '+itDayKo(s.rf,now)+'~'+itDayKo(s.rt,now)+(s.rtime?' '+s.rtime:''))];
}
function itRefs(x){return (x.refs||[]).join('·');}
/* 옛 번호로 거르기: "#101" = 옛 지시, "[128]"·"128" = 번호·옛 작업목록, 글자는 제목 */
function itHit(x,q){
  q=String(q||'').trim();if(!q)return true;
  var refs=(x.refs||[]).map(function(r){return String(r).replace(/\s/g,'');});
  var m=q.match(/^(#)?\[?\s*(\d{1,4}(?:-[A-Za-z0-9]{1,4})?)\s*\]?$/);
  if(m){var n=m[2];if(m[1])return refs.indexOf('#'+n)>=0||(Number(n)<134&&String(x.id)===n);return String(x.id)===n||refs.indexOf('['+n+']')>=0||refs.indexOf('#'+n)>=0;}
  return String(x.title||'').toLowerCase().indexOf(q.toLowerCase())>=0;
}
function itPost(x,act,extra,btns,ask,onOk){
  if(ask&&!confirm(ask))return Promise.resolve(null);
  var b={pw:PW,op:'item',id:x.id,act:act};Object.keys(extra||{}).forEach(function(k){b[k]=extra[k];});
  IT_BUSY[x.id]=act;(btns||[]).forEach(function(z){z.disabled=true;});
  return post(b).then(function(d){delete IT_BUSY[x.id];if(!d||!d.ok)alert((d&&d.error)||'바꾸지 못했습니다');else if(onOk)onOk(d);load();return d;})
    .catch(function(){delete IT_BUSY[x.id];alert('서버에 연결하지 못했습니다');load();return null;});
}
/* 휴대폰·PC: ≡ 를 누른 채 위아래로 끌면 같은 묶음(대기끼리, 나중에끼리) 안에서 자리를 바꾸고, 놓으면 서버에 새 자리(pos)를 보낸다 */
function itDrag(h,w,x){
  h.addEventListener('pointerdown',function(e){
    if(e.button>0||IT_BUSY[x.id])return;e.preventDefault();
    var par=w.parentNode,lt=w.getAttribute('data-lt');
    var sib=function(){return [].filter.call(par.querySelectorAll('.it-row'),function(r){return r.getAttribute('data-lt')===lt;});};
    var start=sib().indexOf(w);if(start<0)return;
    /* 움직임·놓기는 창(window)에서 받는다 — 줄을 옮기면(insertBefore) 손잡이의 포인터 잡기가 풀리기 때문 */
    IT_DRAG=true;w.classList.add('it-dragging');
    var mv=function(ev){
      var y=ev.clientY;
      if(y<70)window.scrollBy(0,-14);else if(y>window.innerHeight-70)window.scrollBy(0,14);
      if(par.classList.contains('it-gb')&&par.scrollHeight>par.clientHeight){var pb=par.getBoundingClientRect();if(y<pb.top+48)par.scrollTop-=14;else if(y>pb.bottom-48)par.scrollTop+=14;} /* [153] 칸 안에서만 스크롤될 때 */
      var rs=sib();
      for(var i=0;i<rs.length;i++){var r=rs[i];if(r===w)continue;var bx=r.getBoundingClientRect();
        if(y>bx.top&&y<bx.bottom){if(y>bx.top+bx.height/2){if(r.nextSibling!==w)par.insertBefore(w,r.nextSibling);}else if(r.previousSibling!==w)par.insertBefore(w,r);break;}}
    };
    var up=function(){
      window.removeEventListener('pointermove',mv);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);
      w.classList.remove('it-dragging');IT_DRAG=false;
      var end=sib().indexOf(w);
      if(end===start){renderItems(IB_LAST);return;}
      itPost(x,'pos',{pos:end+1},[]);
    };
    window.addEventListener('pointermove',mv);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);
  });
}
function itSub(x){
  var refs=itRefs(x);if(!refs&&!x.owner_label)return null;
  var sb=el('div','it-sub');if(refs)sb.appendChild(el('span',null,'옛 '+refs));
  if(x.owner_label){var o=el('span','it-own',x.owner_label);o.style.background=color(x.owner);sb.appendChild(o);}
  return sb;
}
function itemRow(x,now){
  var k=x.k,rv=k==='todo'&&!!x.later,w=el('div','ib-item it-row k-'+k+(rv?' rv':'')+(x.test?' test':''));w.id='it-'+x.id;w.setAttribute('data-lt',x.later?'1':'0');
  var L=el('div','it-l');L.appendChild(el('span','ib-id',itNo(x)));
  if(k==='todo'&&!rv&&!IT_Q&&x._n>1){var h=el('button','it-drag','≡');h.type='button';h.title='끌어서 순서 옮기기';h.setAttribute('aria-label',itNo(x)+' 끌어서 순서 옮기기');itDrag(h,w,x);L.appendChild(h);}
  w.appendChild(L);
  var m=el('div','ib-main');
  if(rv)itWhen(x,now).forEach(function(z){m.appendChild(z);});
  m.appendChild(el('div','ib-text',x.title||''));
  var sb=itSub(x);if(sb)m.appendChild(sb);
  if(x.att&&x.att.length)m.appendChild(attRow(x.att,itNo(x)));
  var meta=el('div','ib-meta');
  var b=el('span','ib-st '+(rv?'rv':k==='done'?(x.end==='done'?'done':'end'):(IT_ST[k]||'tw')));if(k==='doing')b.appendChild(el('i','ag-dot'));b.appendChild(document.createTextNode(rv?'예약':x.label||''));if(itGK(x)!=='cw')meta.appendChild(b); /* [252] 대표님 기다리는 일은 아래 회색 한 줄이 상태를 말한다 */
  if(x.test)meta.appendChild(testTag());
  if(k==='todo'&&x.q)meta.appendChild(el('span','ib-q',x.q+'번째'));
  if(x.pc_only_label&&k!=='done')meta.appendChild(el('span','it-pco',x.pc_only_label));  /* [159] */
  if(x.stall)meta.appendChild(el('span','it-stall','도움이 필요해요'));
  if(k==='doing'){if(x.team_label)meta.appendChild(el('span','ib-pc',x.team_label+(x.pc?' · '+x.pc:'')+'에서 하는 중'));var sp=x.taken_ts?span(now-Number(x.taken_ts)):'';meta.appendChild(el('span',null,sp?sp+'째':'방금 시작'));}
  else if(k==='done')meta.appendChild(el('span',null,kst(x.done_ts||x.ts)+' 끝남'));
  else if(k==='stop'&&x.team_label)meta.appendChild(el('span','ib-pc',x.team_label+'이 하다 멈춤'));
  else meta.appendChild(el('span',null,kst(x.ts)+' 넣음'));
  m.appendChild(meta);
  /* 상태마다 한 줄 */
  if(k==='doing'){if(x.steps)m.appendChild(stepBar(x.steps,now,'',true));if(x.stall)m.appendChild(el('div','it-warn','스스로 다시 해 봐도 이어지지 않아요'));else if(x.heal)m.appendChild(el('div','gy-ln',x.heal));}
  else if(k==='stop'){var why=String(x.result||'').replace(/^\s*멈춤\s*[:：]?\s*/,'');m.appendChild(el('div','it-why','멈춘 이유: '+(why||'직접 멈춤')));}
  else if(k==='next'&&x.ceo)m.appendChild(el('div','gy-ln',cwText(x.ceo.what)));
  else if(k==='next')m.appendChild(el('div','ib-why','기다리는 이유: '+(x.why||'앞 일이 끝나길 기다리는 중')));
  else if(k==='decide'&&!x.answer)m.appendChild(el('div','ib-go','↑ 맨 위 "다니엘 대표님 업무처리"에서 답해 주세요'));
  else if(k==='done'){
    var r=el('div','ib-res'),dd=(x.end==='done'&&x.taken_ts&&x.done_ts)?dur(Number(x.done_ts)-Number(x.taken_ts)):'';
    var lb=el('b',null,(x.label||'완료')+(dd?' · '+dd+' 걸림':''));if(x.end!=='done'){r.style.borderColor='#64748b';lb.style.background='#64748b';}
    r.appendChild(lb);r.appendChild(document.createTextNode(x.result||(x.end==='done'?'결과 없음':'')));m.appendChild(r);
  }
  if(x.decide&&x.answer)m.appendChild(dcBlock(x));
  /* 버튼: 대기 ▲▼·맨 위로·나중에·빼기·메모 / 다음 단계 대기 빼기 / 진행 중 즉시 멈춤 / 멈춤 다시 시작·빼기 */
  var acts=el('div','it-acts'),bs=[],nm=itNo(x)+' '+(x.title||'');
  var B=function(t,cls,fn,lab,off){var bt=el('button','it-b'+(cls?' '+cls:''),t);bt.type='button';if(lab)bt.setAttribute('aria-label',lab);bt.disabled=!!IT_BUSY[x.id]||!!off;bt.onclick=fn;acts.appendChild(bt);bs.push(bt);return bt;};
  var go=function(act,extra,ask){itPost(x,act,extra||{},bs,ask);};
  /* [159] 컴퓨터 전용 고르기(펼침): 아무 컴퓨터 / 집 컴만 / 사무실 컴만 */
  var pcB=function(){var pb=B(IT_PCO[x.id]?'컴퓨터 닫기':'컴퓨터','tg',function(){IT_PCO[x.id]=!IT_PCO[x.id];renderItems(IB_LAST);},nm+' 가져갈 컴퓨터 정하기');pb.setAttribute('aria-expanded',IT_PCO[x.id]?'true':'false');};
  if(rv){
    /* [150] 예약 칸: 지금 할 일로(맨 앞)·날짜 바꾸기([153])·빼기·메모 */
    B('지금 할 일로','go',function(){go('now');},nm+' 지금 할 일 맨 앞으로');
    var db=B(IT_DATE[x.id]?'날짜 닫기':'날짜 바꾸기','tg',function(){IT_DATE[x.id]=!IT_DATE[x.id];renderItems(IB_LAST);});db.setAttribute('aria-expanded',IT_DATE[x.id]?'true':'false');
    B('빼기','out',function(){go('out',{},nm+'\n목록에서 뺄까요?');});
    B(IT_MEMO[x.id]?'메모 닫기':'메모','tg',function(){IT_MEMO[x.id]=!IT_MEMO[x.id];renderItems(IB_LAST);});
    pcB();
  }else if(k==='todo'){
    if(!IT_Q&&x._n>1){B('▲','mv',function(){go('up');},nm+' 한 칸 위로',x._i===0);B('▼','mv',function(){go('down');},nm+' 한 칸 아래로',x._i===x._n-1);B('맨 위로','',function(){go('top');},'',x._i===0);}
    B('나중에','',function(){go('later');},nm+' 나중에(예약 칸으로)');
    B('빼기','out',function(){go('out',{},nm+'\n목록에서 뺄까요?');});
    B(IT_MEMO[x.id]?'메모 닫기':'메모','tg',function(){IT_MEMO[x.id]=!IT_MEMO[x.id];renderItems(IB_LAST);});
    pcB();
  }else if(k==='next'){B('빼기','out',function(){go('out',{},nm+'\n목록에서 뺄까요?');});pcB();}
  else if(k==='doing'){var tn=IB_LAST.filter(function(z){return z.k==='doing'&&z.team===x.team;}).length;
    B('즉시 멈춤','stop',function(){go('stop',{},(x.team_label||'본부팀')+'이 하던 일을 지금 멈출까요?\n이 팀이 하던 일 '+tn+'건이 모두 멈춤으로 바뀝니다. 다시 시작을 누르면 이어서 합니다.');});}
  else if(k==='stop'){B('다시 시작','go',function(){go('restart',{},nm+'\n다시 시작할까요? 대기 맨 위로 가서 본부팀이 이어서 합니다.');});B('빼기','out',function(){go('out',{},nm+'\n목록에서 뺄까요?');});pcB();}
  /* 내용(본문)은 접어 두고 버튼 줄 끝의 '내용 보기'로 */
  var op=!!IT_OPEN[x.id];
  if(x.body&&k!=='done'){var tg=B(op?'▲ 내용 접기':'▼ 내용 보기','tg',function(){IT_OPEN[x.id]=!op;renderItems(IB_LAST);});tg.disabled=false;tg.setAttribute('aria-expanded',op?'true':'false');}
  if(bs.length)m.appendChild(acts);
  if(op&&x.body&&k!=='done')m.appendChild(el('div','it-body',x.body));
  if(IT_BUSY[x.id])m.appendChild(el('div','it-pend','바꾸는 중…'));
  if(rv&&IT_DATE[x.id])m.appendChild(itDatePick(x,now));
  if(IT_PCO[x.id]&&k!=='doing'&&k!=='done'&&k!=='decide'){
    var pw=el('div','it-pcw');pw.appendChild(el('span',null,'이 일을 가져갈 컴퓨터'));
    [['','아무 컴퓨터'],['home','집 컴만'],['office','사무실 컴만']].forEach(function(o){var on=(x.pc_only||'')===o[0];
      var pbt=el('button','it-b'+(on?' pc-on':' tg'),o[1]);pbt.type='button';pbt.setAttribute('aria-pressed',on?'true':'false');pbt.disabled=on||!!IT_BUSY[x.id];
      pbt.onclick=function(){itPost(x,'pconly',{pc:o[0]},[pbt],'',function(){IT_PCO[x.id]=false;});};pw.appendChild(pbt);});
    m.appendChild(pw);
  }
  if(k==='todo'&&IT_MEMO[x.id]){
    var mm=el('div','it-memo'),nt=el('input','it-note');nt.type='text';nt.maxLength=200;nt.placeholder='메모 예: 이번 주 안에, 글은 짧게';nt.setAttribute('aria-label',itNo(x)+' 메모');nt.value=IT_NOTE[x.id]||'';
    var sv=el('button','it-b','메모 붙이기');sv.type='button';sv.disabled=!nt.value.trim();
    nt.oninput=function(){IT_NOTE[x.id]=nt.value;sv.disabled=!nt.value.trim();};
    nt.onkeydown=function(e){if(e.key==='Enter'&&!e.isComposing&&!sv.disabled)sv.click();};
    sv.onclick=function(){var v=nt.value.trim();if(!v)return;nt.blur();itPost(x,'note',{note:v},[sv],'',function(){delete IT_NOTE[x.id];IT_MEMO[x.id]=false;});};
    mm.appendChild(nt);mm.appendChild(sv);m.appendChild(mm);
  }
  var rpb=rpBlock(x);if(rpb)m.appendChild(rpb);
  var un=urRows(x.id).length;
  if(un){w.classList.add('ur');UR_KEEPI[x.id]=1;var pl=el('span','ur-pill');pl.appendChild(el('i','ur-dot'));pl.appendChild(document.createTextNode('안 본 보고 '+un+'건'));meta.insertBefore(pl,meta.firstChild);urWatch(w,x.id);}
  w.appendChild(m);return w;
}
function renderItems(arr){
  IB_LAST=arr||[];var box=document.getElementById('items');if(!box)return;box.textContent='';urClear();
  var now=Number((LAST_D||{}).now)||Date.now(),q=IT_Q,G={};
  IT_GROUPS.forEach(function(g){G[g[0]]=[];});
  IB_LAST.filter(vis).forEach(function(x){if(q&&!itHit(x,q))return;(G[itGK(x)]||G.todo).push(x);});
  ['doing','stop','decide','cw','next'].forEach(function(k){G[k].sort(function(a,b){return a.id-b.id;});});
  G.todo.sort(function(a,b){return (a.ord-b.ord)||(a.id-b.id);});
  G.resv.sort(function(a,b){var ka=itStartKey(a),kb=itStartKey(b);return ka<kb?-1:ka>kb?1:(a.ord-b.ord)||(a.id-b.id);}); /* [150] 날짜 빠른 순, 범위(참고)·날짜 미정은 뒤 */
  G.done.sort(function(a,b){return (Number(b.done_ts||b.ts)-Number(a.done_ts||a.ts))||(b.id-a.id);});
  G.todo.forEach(function(x,i){x._i=i;x._n=G.todo.length;});G.resv.forEach(function(x){x._i=0;x._n=0;});
  var any=0;IT_GROUPS.forEach(function(g){any+=G[g[0]].length;});
  if(q){var qb=el('div','it-qon');qb.appendChild(el('span',null,'"'+q+'" 로 거른 목록 · '+any+'건'));var cl=el('button','it-b tg','거르기 지우기');cl.type='button';
    cl.onclick=function(){IT_Q='';document.getElementById('itQ').value='';renderItems(IB_LAST);};qb.appendChild(cl);box.appendChild(qb);}
  if(!any){var e=el('div','it-grp');e.appendChild(el('div','ib-empty',q?'목록에서 찾지 못했어요. 찾기를 누르면 끝난 옛 일·보관함까지 찾아봐요.':'목록이 비어 있어요. 위 칸에 지시를 보내 보세요.'));box.appendChild(e);urTotals();return;}
  /* [153] 지금 할 일(왼쪽)·예약(오른쪽)을 한 쌍으로 — PC 는 나란히(높이 같게, 칸 안에서만 스크롤), 휴대폰은 위아래. 한쪽만 있어도 다른 쪽은 빈 칸 안내 */
  var pair=null,pairOn=!!(G.todo.length||G.resv.length);
  IT_GROUPS.forEach(function(g){
    var a=G[g[0]],pg=g[0]==='todo'||g[0]==='resv',e0=pg&&pairOn&&!q&&!a.length;
    if(!a.length&&!e0)return;
    if(pg&&!pair){pair=el('div','it-pair');box.appendChild(pair);}
    /* [161] 칸마다 머리줄(버튼)만 눌러 접고 편다. 거르는 중에는 모두 펼쳐 보이고 머리줄은 누를 수 없음.
       접힌 칸은 줄 0, 머리줄에 건수·안 본 보고 n(결정 필요는 답할 것 n도). PC 한 쌍에서 접힌 쪽은 머리줄 높이만 */
    var open=!!q||itGOpen(g[0]);
    var w=el('div','it-grp k-'+g[0]+(pg?' it-half':'')+(open?'':' it-fold'));w.style.setProperty('--c',g[2]);
    var h=el(q?'div':'button','it-gh');h.appendChild(el('span','it-gt',g[1]));h.appendChild(el('span','it-gn',a.length+'건'));
    if(!open){
      if(g[0]==='decide'){var nd=a.filter(function(x){return !x.answer;}).length;if(nd)h.appendChild(el('span','it-gw','답할 것 '+nd+'건'));}
      var un=0;a.forEach(function(x){un+=urRows(x.id).length;});h.appendChild(urBadge(a.map(function(x){return x.id;}).join(','),un));
    }
    if(!q){h.type='button';h.id='itgh-'+g[0];h.setAttribute('aria-expanded',open?'true':'false');h.appendChild(el('span','it-ga',open?'▲ 접기':'▼ 펼치기'));
      h.onclick=function(){itGSet(g[0],!open);IT_FOCUS=g[0];renderItems(IB_LAST);};}
    var hint=g[0]==='todo'&&q?'거르는 중에는 순서를 바꿀 수 없어요':e0?'':g[3];if(open&&hint)h.appendChild(el('span','it-gs',hint));w.appendChild(h);
    if(open&&g[0]==='done'){
      a.slice(0,IT_DONE_N).forEach(function(x){w.appendChild(itemRow(x,now));});
      if(a.length>IT_DONE_N){var mb=el('button','ib-more','▼ 끝난 일 '+Math.min(20,a.length-IT_DONE_N)+'건 더 보기 (남은 '+(a.length-IT_DONE_N)+'건)');mb.type='button';mb.style.borderTop='1px solid #cbd5e1';mb.onclick=function(){IT_DONE_N+=20;renderItems(IB_LAST);};w.appendChild(mb);}
    }else if(open){
      var gb=pg?el('div','it-gb'):w;if(pg){w.appendChild(gb);gb.setAttribute('tabindex','0');gb.setAttribute('aria-label',g[1]+' 목록');}
      if(e0)gb.appendChild(el('div','ib-empty',g[0]==='todo'?'지금 바로 할 일이 없어요. 예약에서 지금 할 일로를 누르면 여기 맨 앞으로 와요.':'예약한 일이 없어요. 지금 할 일에서 나중에를 누르면 여기로 와요.'));
      a.forEach(function(x){gb.appendChild(itemRow(x,now));});
    }
    (pg?pair:box).appendChild(w);
  });
  if(IT_FOCUS){var fh=document.getElementById('itgh-'+IT_FOCUS);IT_FOCUS='';if(fh)try{fh.focus({preventScroll:true});}catch(e){fh.focus();}} /* 다시 그린 뒤에도 누른 머리줄에 초점 */
  urTotals();
}
/* 업무처리(맨 위): 결정 필요 중 아직 답하지 않은 것. 선택지가 있으면 dcBlock, 없으면 한 줄 답·보류 */
function todoIt(x){
  var li=el('li','td-item');li.id='td-i-'+x.id;
  var hd=el('div','td-hd');hd.appendChild(el('span','td-src',itNo(x)));hd.appendChild(el('span','td-t',x.title||''));li.appendChild(hd);
  var sb=itSub(x);if(sb)li.appendChild(sb);
  if(x.result)li.appendChild(el('div','td-res',x.result));
  if(x.decide&&(x.decide.options||[]).length){li.appendChild(dcBlock(x));return li;}
  if(x.body)li.appendChild(el('div','dt-body',x.body));
  /* [197] 선택지 없는 결정: 같은 의견 칸(여러 줄)으로 답하고, 보류는 따로 */
  var fr=dcFree(x,itNo(x)),nt=fr.ta,s2=el('button','dc-btn hold','보류');s2.type='button';
  fr.box.lastChild.textContent='적은 글이 대표님 의견으로 본부팀에 가요. 보류를 누르면 적은 글은 메모로 같이 가요.';
  var send=function(choice){var v=nt.value.trim();if(choice!=='보류'&&!v){nt.focus();return;}li.style.opacity='.5';
    itPost(x,'answer',{choice:choice,note:v},[fr.go,s2],choice==='보류'?itNo(x)+' 보류로 둘까요?':'이 의견으로 보낼까요? 바로 본부팀에 전달됩니다.',function(){delete DC_NOTE[x.id];}).then(function(){li.style.opacity='1';});};
  fr.go.onclick=function(){send('');};s2.onclick=function(){send('보류');};
  fr.box.querySelector('.dc-free-row').insertBefore(s2,fr.box.querySelector('.dc-free-n'));
  li.appendChild(fr.box);
  var ax=el('div','cx-aux dc-aux');ax.appendChild(cxAskBtn({target:x.id},x.title));li.appendChild(ax);
  return li;
}
function renderTodoIt(d){
  if(!d)return;
  var box=document.getElementById('todo');box.textContent='';
  var items=(d.list||[]).filter(function(x){return x.k==='decide'&&!x.answer&&vis(x);}).sort(function(a,b){return (Number(a.done_ts||a.ts)-Number(b.done_ts||b.ts))||(a.id-b.id);});
  box.className='todo'+(items.length?'':' none');
  var h=el('div','todo-h');h.appendChild(el('span',null,'다니엘 대표님 업무처리'+(items.length?' ('+items.length+'건)':'')));
  h.appendChild(el('b',null,items.length?'답을 기다리는 중':'지금 답할 것 없음'));box.appendChild(h);
  SEC_N=items.length;drawFab(SEC_N);
  if(!items.length)return;
  var ul=el('ul','todo-list');items.forEach(function(x){ul.appendChild(todoIt(x));});box.appendChild(ul);
}
/* ===== [231]·[232] 할 일 칸·결정 카드가 같이 쓰는 조각 ===== */
var CX_REC={must:'꼭 하세요',good:'하면 좋아요',skip:'안 해도 돼요'};
/* 짧은 네 줄: rows=[[이름, 글, 배지, 배지 모양]] — 글도 배지도 없으면 그 줄은 안 그림. 다 없으면 null */
function cxDl(rows){
  var dl=el('dl','cx-dl');
  rows.forEach(function(r){if(!r[1]&&!r[2])return;dl.appendChild(el('dt',null,r[0]));var dd=el('dd');if(r[2])dd.appendChild(el('span','cx-rec'+(r[3]?' '+r[3]:''),r[2]));if(r[1])dd.appendChild(document.createTextNode(r[1]));dl.appendChild(dd);});
  return dl.firstChild?dl:null;
}
/* 버튼 하나. f = 다시 그린 뒤 초점을 되찾는 이름 */
function cxBtn(c,t,f,fn){var b=el('button','cx-b'+(c?' '+c:''),t);b.type='button';if(f)b.setAttribute('data-f',f);b.onclick=function(){fn(b);};return b;}
/* 복사: 새 방식이 안 되는 브라우저는 숨은 글칸으로, 그것도 안 되면 글 상자를 골라 두고 길게 누르라고 알림 */
function cxCopy(t,b,box){
  var done=function(ok){
    b.textContent=ok?'복사됐어요':'글을 길게 눌러 복사';b.classList.toggle('ok',ok);clearTimeout(b._t);
    b._t=setTimeout(function(){b.textContent='복사';b.classList.remove('ok');},ok?2500:6000);
    if(!ok)try{var r=document.createRange();r.selectNodeContents(box);var g=window.getSelection();g.removeAllRanges();g.addRange(r);}catch(e){}
  };
  var old=function(){
    var a=document.createElement('textarea'),ok=false;a.value=t;a.readOnly=true;a.style.cssText='position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px';
    document.body.appendChild(a);
    try{a.focus({preventScroll:true});a.select();a.setSelectionRange(0,t.length);ok=document.execCommand('copy');}catch(e){}
    document.body.removeChild(a);try{b.focus({preventScroll:true});}catch(e){}
    done(!!ok);
  };
  if(navigator.clipboard&&navigator.clipboard.writeText){try{navigator.clipboard.writeText(t).then(function(){done(true);},old);return;}catch(e){}}
  old();
}
/* [무슨 말이에요?]: q = {id} 또는 {target}. 창을 먼저 열고 질문을 보낸 뒤 비서실장 답을 이어서 읽는다.
   같은 것을 1분 안에 또 누르면 질문은 다시 안 보내고 창만 연다(두 번 눌림 방지) */
var CX_ASK={},CX_OT=0;
function cxAsk(q,b){
  var k=q.target!=null?'t'+q.target:'c'+q.id,now=Date.now();
  if(!PW||CX_ASK[k]===1)return;
  CX_OT=now;if(!SEC_OPEN)secOpen();
  if(CX_ASK[k]&&now-CX_ASK[k]<60000)return;
  CX_ASK[k]=1;b.disabled=true;
  var bad=function(t){delete CX_ASK[k];b.disabled=false;var s=sqSec();s.b.appendChild(el('p','sq-h',t));document.getElementById('secQa').appendChild(s.w);sqScroll(s.w);};
  var o={pw:PW,op:'ceo-ask'};if(q.target!=null)o.target=String(q.target);else o.id=q.id;
  post(o).then(function(d){
    if(!d||!d.ok){bad(d&&d.error?d.error:'질문을 보내지 못했어요. 창을 닫고 다시 눌러 주세요.');return;}
    CX_ASK[k]=Date.now();b.disabled=false;
    if(!SEC_OPEN)return;scApply(d,d.id);scPoll(1500);
  }).catch(function(){bad('서버에 연결하지 못했어요. 잠시 뒤 다시 눌러 주세요.');});
}
function cxAskBtn(q,t){var b=cxBtn('','무슨 말이에요?','q'+(q.target!=null?q.target:q.id),function(z){cxAsk(q,z);});b.setAttribute('aria-label','무슨 말이에요? '+(B3?'본부팀':'비서실장')+'에게 묻기: '+(t||''));return b;}
/* ===== 대표님이 직접 할 일: 서버 d.ceo = {open, go, later, done, skipped}(옛 응답엔 go·later·skipped 없음, ceo 가 없으면 칸을 숨김) =====
   [240]·[242] 행의 who 로 세 종류(ceoKind): ask 질문(답 단추) → team 할까요?([네, 해 주세요]) → me 대표님만 할 일([했어요]·하는 법, 옛 행도 여기).
   go = [네]를 누르셔서 팀이 하는 중. 남은 일 바로 아래 늘 보임. CEO_BUSY 의 답은 'answer:'+답 글자(누른 단추에만 '저장 중…').
   CEO_HOW[id] = 펼친 [하는 법]의 지금 단계. CEO_JUST[id] = 방금 누른 버튼 — 다른 화면에 다녀올 때까지 그 자리에 한 줄 알림+[되돌리기].
   CEO_ACT = 방금 저장한 것 5초 기억(누르기 전에 떠난 새로고침 답이 늦게 와서 되돌아가 보이지 않게).
   달라진 게 없으면 다시 그리지 않는다(CEO_SIG) — 15초 새로고침에 펼침·글 선택·누르던 버튼이 그대로 */
var CEO_JUST={},CEO_BUSY={},CEO_HOW={},CEO_ACT={},CEO_GRP={},CEO_SIG='',CEO_FK='';
var CEO_SAY={done:'했어요로 표시했어요',later:'나중에로 옮겼어요',skip:'안 하기로 했어요',yes:'팀에 맡겼어요'},CEO_TO={done:'done',later:'later',skip:'skipped',undo:'open',yes:'go',answer:'done'};
var CEO_PM={account:'대표님 계정에서 바꿔요','delete':'지우는 일이에요',money:'돈이 드는 일이에요','public':'밖에 보이는 글이에요'},CEO_ND={login:'로그인',password:'비밀번호',code:'인증번호',card:'카드',key:'열쇠 입력'};
var CEO_DK='모르겠어요',CEO_RQ={must:'꼭 답해 주세요',good:'답해 주시면 좋아요',skip:'답 안 하셔도 돼요'};
/* 종류: 차례·묶음 이름·한 줄 설명 */
var CEO_KD=[['ask','여쭤볼 것','답 하나만 눌러 주세요.'],['team','할까요?','[네]를 누르시면 팀이 해요.'],['me','대표님만 할 수 있는 일','끝내신 뒤 [했어요]를 눌러 주세요.']];
function ceoKind(x){return x.who==='ask'||x.who==='team'?x.who:'me';}
function ceoTit(x){return (ceoKind(x)==='ask'&&x.q)||x.t||'';} /* 질문은 제목 대신 질문 글 */
function ceoRank(x){return {ask:0,team:1,me:2}[ceoKind(x)];}
function ceoRisky(x){return x.perm==='delete'||x.perm==='money'||x.perm==='public';}
document.addEventListener('visibilitychange',function(){if(document.hidden)CEO_JUST={};});
function ceoDue(s,now){
  var m=String(s||'').match(/^([0-9]{4})-([0-9]{2})-([0-9]{2})$/);if(!m)return null;
  var dt=new Date(Date.UTC(+m[1],m[2]-1,+m[3])),td=new Date(now+9*3600000).toISOString().slice(0,10),late=s<td;
  return el('span','ceo-due'+(late?' late':''),'~'+(+m[2])+'월 '+(+m[3])+'일('+'일월화수목금토'.charAt(dt.getUTCDay())+')'+(late?' 기한 지남':s===td?' 오늘까지':''));
}
function ceoMove(c,id,act,row){
  ['open','go','later','done','skipped'].forEach(function(k){c[k]=(c[k]||[]).filter(function(z){return z.id!==id;});});
  c[CEO_TO[act]].unshift(row);
}
function ceoSeen(x){return JSON.stringify([x.t||'',x.how||'',x.hand||'',x.risk||'',x.perm||'',x.q||'',x.opts||[],x.then||'',String(x.no||''),x.why||'',x.miss||'',x.mins||'',x.rec||'',x.rec_why||'']);}
function ceoSend(x,act,ans){
  if(CEO_BUSY[x.id])return;
  var going=!!x.go_ts&&!x.done_ts;
  /* 지우기·돈·공개 글만 한 번 더 묻는다. 그 밖의 [네]와 답은 바로 보내고 되돌리기로 고친다 */
  if(act==='yes'&&ceoRisky(x)&&!confirm(CEO_PM[x.perm]+'. 해도 될까요?\n\n허락하시는 일: '+(x.how||x.t)+(x.risk?'\n위험: '+x.risk:'')+'\n\n이 일 하나만 허락하시는 거예요.'))return;
  if(act==='undo'&&going&&!confirm('‘'+x.t+'’ 그만할까요? 팀이 멈추고, 이 일은 남은 일로 돌아와요.'+(ceoRisky(x)?' 이미 한 부분은 되돌리지 못할 수 있어요.':' 벌써 바꾼 것이 있으면 팀에 되돌리라고 전해요.')))return;
  if(act==='done'&&!confirm('‘'+x.t+'’ 다 하셨어요?'))return;
  if(act==='skip'&&!confirm('‘'+x.t+'’ '+(ceoKind(x)==='ask'?'답하지 않고 넘어갈까요?':'안 하기로 할까요?')+' 팀이 이 일을 빼고 마무리해요. 30일 안에는 되돌릴 수 있어요.'))return;
  if(act==='undo'&&x.done_ts&&ceoKind(x)==='team'&&!confirm('‘'+x.t+'’ 팀이 이미 끝낸 일이에요. 누르시면 다시 여쭤보는 카드로만 돌아와요. 한 일을 되돌리려면 지시로 적어 주세요.'))return;
  CEO_BUSY[x.id]=act==='answer'?'answer:'+ans:act;renderCeo(LAST_D);
  var o={pw:PW,op:'ceo-act',id:x.id,act:act};if(act==='answer')o.ans=ans;if(act==='yes'||act==='answer')o.seen=ceoSeen(x);
  post(o).then(function(r){
    delete CEO_BUSY[x.id];
    if(!r||!r.ok){renderCeo(LAST_D);alert('저장하지 못했어요'+(r&&r.error?': '+r.error:''));load();return;}
    if(act==='undo'){delete CEO_JUST[x.id];CEO_FK='d'+x.id;}else{CEO_JUST[x.id]=act;delete CEO_HOW[x.id];CEO_FK='u'+x.id;}
    /* 새로 받기 전에 먼저 옮겨 그린다(누른 게 바로 보이게) */
    CEO_ACT[x.id]={act:act,row:r.row||x,ts:Date.now()};
    renderCeo(LAST_D);if(r.warn)alert(r.warn);load();
  }).catch(function(){delete CEO_BUSY[x.id];renderCeo(LAST_D);alert('서버에 연결하지 못했어요. 잠시 뒤 다시 눌러 주세요.');});
}
function ceoBtn(x,act,c,t){
  var b=cxBtn(c,CEO_BUSY[x.id]===act?'저장 중…':t,{done:'d',yes:'d',later:'l',skip:'s',undo:'r'}[act]+x.id,function(){ceoSend(x,act);});
  b.disabled=!!CEO_BUSY[x.id];b.setAttribute('aria-label',b.textContent+': '+(x.t||''));return b;
}
/* 답 단추: 서버가 준 opts + 늘 [모르겠어요]. 글자 그대로 보낸다 */
function ceoAns(x){
  var w=el('div','ceo-ans');w.setAttribute('role','group');w.setAttribute('aria-label',x.q||x.t||'');
  (x.opts||[]).filter(function(v){return v!==CEO_DK;}).concat(CEO_DK).forEach(function(v,i){
    var b=cxBtn(v===CEO_DK?'':'an',CEO_BUSY[x.id]==='answer:'+v?'저장 중…':v,(i?'a'+i+'-':'d')+x.id,function(){ceoSend(x,'answer',v);});
    b.disabled=!!CEO_BUSY[x.id];w.appendChild(b);});
  return w;
}
function ceoYes(x){var b=ceoBtn(x,'yes','go','네, 해 주세요');b.className+=' ceo-yes';return b;}
/* 작은 단추 줄. old = 접힌 '나중에' 묶음 안 */
function ceoMini(x,old){
  var w=el('div','ceo-mini'+(old?'':' ask3'));
  w.appendChild(old?ceoBtn(x,'undo','','다시 할 일로'):ceoBtn(x,'later','','나중에'));w.appendChild(ceoBtn(x,'skip','','안 할래요'));
  if(!old)w.appendChild(cxAskBtn({id:x.id},x.t));
  return w;
}
function ceoPerm(x){return CEO_PM[x.perm]?el('span','ceo-pm '+x.perm,CEO_PM[x.perm]):null;}
function ceoUndo(x,f){var b=el('button','ceo-un',CEO_BUSY[x.id]?'저장 중…':'되돌리기');b.type='button';b.disabled=!!CEO_BUSY[x.id];b.setAttribute('data-f',f+x.id);b.setAttribute('aria-label',b.textContent+': '+(x.t||''));b.onclick=function(){ceoSend(x,'undo');};return b;}
/* [하는 법 보기]: 한 단계씩. 글 상자·[복사]는 copy, [열기]는 url 이 있을 때만 */
function ceoHow(x){
  var st=x.steps,n=st.length,i=Math.max(0,Math.min(CEO_HOW[x.id]||0,n-1)),q=st[i]||{},w=el('div','ceo-how');w.id='ceo-how-'+x.id;
  w.appendChild(el('div','ceo-n',(i+1)+'/'+n+' 단계'));w.appendChild(el('div','ceo-st',q.s||''));
  var hb=el('div','ceo-hb');
  if(q.copy){var cp=el('div','ceo-cp',q.copy);w.appendChild(cp);var cb=cxBtn('act','복사','cp'+x.id,function(b){cxCopy(String(q.copy),b,cp);});cb.setAttribute('aria-live','polite');hb.appendChild(cb);}
  if(/^https:[/][/]/.test(q.url||'')){var a=el('a','cx-b act','열기');a.href=q.url;a.target='_blank';a.rel='noopener noreferrer';a.setAttribute('aria-label','열기(새 창): '+q.url);hb.appendChild(a);}
  if(hb.firstChild)w.appendChild(hb);
  var go=function(j){return function(){CEO_HOW[x.id]=j;renderCeo(LAST_D);};};
  if(n>1){
    var nv=el('div','ceo-hb'),pv=cxBtn('','이전','pv'+x.id,go(i-1));pv.disabled=i===0;nv.appendChild(pv);
    if(i<n-1)nv.appendChild(cxBtn('nx','다음','nx'+x.id,go(i+1)));
    else nv.appendChild(cxBtn('','처음부터','nx'+x.id,go(0)));
    w.appendChild(nv);
  }
  return w;
}
/* 남은 일 한 건 */
function ceoItem(x,now){
  var K=ceoKind(x),li=el('li','td-item ceo-i'),m=el('div','ceo-m'),t=el('div','td-t'+(K==='ask'?' ceo-q':''));li.id='ceo-i-'+x.id;
  if(x.imp)t.appendChild(el('span','ceo-imp','중요'));
  t.appendChild(document.createTextNode(ceoTit(x)));m.appendChild(t);
  var s=el('div','ceo-s'),du=ceoDue(x.due,now),pm=K==='team'?ceoPerm(x):K==='me'&&CEO_ND[x.need]?el('span','ceo-pm need',CEO_ND[x.need]+' 필요'):null;
  if(pm)s.appendChild(pm);if(du)s.appendChild(du);if(K==='ask'&&x.q&&x.t&&x.t!==x.q)s.appendChild(el('span',null,x.t));if(x.no)s.appendChild(el('span',null,'['+nn(x.no)+']'));if(s.firstChild)m.appendChild(s);
  var dl=cxDl((K==='team'?[['팀이 하는 일',x.how],['대표님 손',x.hand],['위험',x.risk]]:K==='ask'?[['답을 받으면',x.then]]:[]).concat([['왜 하나요',x.why],['안 하면',x.miss],['걸리는 시간',x.mins]],K==='me'?[['그 뒤는 팀이',x.then]]:[],[['팀 추천',x.rec_why,(K==='ask'?CEO_RQ:CX_REC)[x.rec],x.rec]]));if(dl)m.appendChild(dl);
  li.appendChild(m);
  var sd=el('div','ceo-side'),ac=el('div','ceo-acts');
  if(K!=='me'){sd.appendChild(K==='ask'?ceoAns(x):ceoYes(x));sd.appendChild(ceoMini(x));li.appendChild(sd);return li;}
  ac.appendChild(ceoBtn(x,'done','go','했어요'));ac.appendChild(ceoBtn(x,'later','','나중에'));ac.appendChild(ceoBtn(x,'skip','','안 할래요'));sd.appendChild(ac);
  var ax=el('div','cx-aux'),has=!!(x.steps&&x.steps.length),on=has&&x.id in CEO_HOW;
  if(has){var h=cxBtn('sub',on?'하는 법 접기':'하는 법 보기','h'+x.id,function(){if(x.id in CEO_HOW)delete CEO_HOW[x.id];else CEO_HOW[x.id]=0;renderCeo(LAST_D);});h.setAttribute('aria-expanded',on?'true':'false');h.setAttribute('aria-label',h.textContent+': '+(x.t||''));ax.appendChild(h);}
  ax.appendChild(cxAskBtn({id:x.id},x.t));sd.appendChild(ax);li.appendChild(sd);
  if(on)li.appendChild(ceoHow(x));
  return li;
}
/* 방금 누른 자리에 남는 한 줄 */
function ceoNote(x,act){
  var li=el('li','td-item ceo-note'),m=el('div','ceo-m');m.setAttribute('role','status');
  m.appendChild(el('b',null,act==='answer'?'답을 보냈어요: '+(x.ans||''):CEO_SAY[act]));m.appendChild(el('span',null,ceoTit(x)));li.appendChild(m);li.appendChild(ceoUndo(x,'u'));return li;
}
/* 접힌 묶음 안의 한 건 */
function ceoOld(x,k){
  if(k==='later'){
    var K=ceoKind(x),l2=el('li','td-item');l2.appendChild(el('div','td-t'+(K==='ask'?' ceo-q':''),ceoTit(x)));
    if(K!=='me'){
      if(K==='team'){var pm=ceoPerm(x);if(pm){var ps=el('div','ceo-s');ps.appendChild(pm);l2.appendChild(ps);}if(x.how)l2.appendChild(cxDl([['팀이 하는 일',x.how]]));}
      l2.appendChild(K==='ask'?ceoAns(x):ceoYes(x));l2.appendChild(ceoMini(x,1));return l2;
    }
    var ac=el('div','ceo-acts');
    ac.appendChild(ceoBtn(x,'done','go','했어요'));ac.appendChild(ceoBtn(x,'undo','','다시 할 일로'));ac.appendChild(ceoBtn(x,'skip','','안 할래요'));l2.appendChild(ac);return l2;
  }
  var li=el('li','td-item off'),m=el('div','ceo-m'),t=el('div','td-t');
  t.appendChild(k==='done'?el('span','ceo-ok','끝냄'):el('span','ceo-no','안 함'));t.appendChild(document.createTextNode(ceoTit(x)));m.appendChild(t);
  if(k==='done'&&x.ans)m.appendChild(el('div','ceo-an','답: '+x.ans));
  if(k==='done'&&x.done_note)m.appendChild(el('div','ceo-s',(x.done_by&&x.done_by!=='자동 확인'?'확인한 것: ':'저절로 확인했어요: ')+x.done_note));
  li.appendChild(m);li.appendChild(ceoUndo(x,'o'));return li;
}
/* 팀이 하는 중인 한 건 */
function ceoGo(x){
  var li=el('li','td-item off'),m=el('div','ceo-m');m.appendChild(el('div','td-t',x.t||''));if(x.how)m.appendChild(el('div','ceo-hw',x.how));
  li.appendChild(m);li.appendChild(ceoUndo(x,'w'));return li;
}
function ceoHead(c,t,s){var h=el('div','ceo-g'+(c?' '+c:''),t);h.setAttribute('role','heading');h.setAttribute('aria-level','3');if(s)h.appendChild(el('small',null,s));return h;}
/* [188] 할 일 목록을 못 읽었을 때: 마지막으로 읽은 목록(CEO_LAST)을 그대로 두고, 한 번도 못 읽었으면 이 한 줄만 */
var CEO_LAST=null;
function ceoMiss(){
  var box=document.getElementById('ceo');if(!box||CEO_LAST)return;
  CEO_SIG='';box.textContent='';box.hidden=false;box.className='todo ceo none';
  var h=el('div','todo-h');h.appendChild(el('span',null,'목록을 잠깐 못 읽었어요. 곧 다시 읽어요.'));box.appendChild(h);
}
function renderCeo(d){
  var box=document.getElementById('ceo');if(!box||!d)return;
  if(d.ceo_err){if(!CEO_LAST){ceoMiss();return;}d.ceo=CEO_LAST;}else if(d.ceo)CEO_LAST=d.ceo;
  if(!d.ceo){box.hidden=true;CEO_SIG='';return;}
  var c=d.ceo,now=Number(d.now)||Date.now();
  Object.keys(CEO_ACT).forEach(function(k){var a=CEO_ACT[k];if(Date.now()-a.ts>5000){delete CEO_ACT[k];return;}ceoMove(c,Number(k),a.act,a.row);});
  var G={later:c.later||[],done:c.done||[],skip:c.skipped||[]},open=c.open||[],go=c.go||[],n=open.length;
  var sig=JSON.stringify([open,go,G,new Date(now+9*3600000).toISOString().slice(0,10),CEO_JUST,CEO_BUSY,CEO_HOW,CEO_GRP]);
  if(sig===CEO_SIG&&!box.hidden)return;CEO_SIG=sig;
  var ae=document.activeElement,fk=(ae&&box.contains(ae)&&ae.getAttribute('data-f'))||'';if(fk)CEO_FK=fk;else if(ae&&ae!==document.body&&!box.contains(ae))CEO_FK='';
  var rows=open.map(function(x){return {x:x};});
  [[G.later,'later'],[G.done,'done'],[G.done,'answer'],[G.skip,'skip'],[go,'yes']].forEach(function(g){g[0].forEach(function(x){if(CEO_JUST[x.id]===g[1])rows.push({x:x,j:g[1]});});});
  /* 종류별(여쭤볼 것 → 할까요? → 대표님만), 그 안은 서버와 같은 차례(중요 → 기한 → 넣은 순)라 누른 줄이 제자리에 남는다 */
  rows.sort(function(p,q){var a=p.x,b=q.x;return ceoRank(a)-ceoRank(b)||(b.imp?1:0)-(a.imp?1:0)||String(a.due||'9999').localeCompare(String(b.due||'9999'))||a.id-b.id;});
  box.textContent='';box.hidden=false;box.className='todo ceo'+(n?'':' none');
  var h=el('div','todo-h');h.appendChild(el('span',null,n?'대표님께 여쭤봐요 (남은 '+n+'건)':'지금 여쭤볼 것 없음'));box.appendChild(h);
  CEO_KD.forEach(function(k){
    var a=rows.filter(function(r){return ceoKind(r.x)===k[0];}),m=a.filter(function(r){return !r.j;}).length;if(!a.length)return;
    box.appendChild(ceoHead('',k[1]+(m?' '+m+'건':''),m?k[2]:''));
    var ul=el('ul','todo-list');a.forEach(function(r){ul.appendChild(r.j?ceoNote(r.x,r.j):ceoItem(r.x,now));});box.appendChild(ul);
  });
  if(go.length){box.appendChild(ceoHead('run','팀이 하고 있어요 '+go.length+'건'));var gl=el('ul','todo-list ceo-old');go.forEach(function(x){gl.appendChild(ceoGo(x));});box.appendChild(gl);}
  [['later','나중에 할 일'],['done','최근 끝낸 일'],['skip','안 하기로 한 일']].forEach(function(g){
    var a=G[g[0]],on=!!CEO_GRP[g[0]];if(!a.length)return;
    var f=el('button','ceo-f');f.type='button';f.setAttribute('data-f','g'+g[0]);f.setAttribute('aria-expanded',on?'true':'false');
    f.appendChild(el('span',null,g[1]+' '+a.length+'건'));f.appendChild(el('span',null,on?'▲ 접기':'▼ 보기'));
    f.onclick=function(){CEO_GRP[g[0]]=!on;renderCeo(LAST_D);};box.appendChild(f);
    if(on){var ol=el('ul','todo-list ceo-old');a.forEach(function(x){ol.appendChild(ceoOld(x,g[0]));});box.appendChild(ol);}
  });
  if(CEO_FK){var t=box.querySelector('[data-f="'+CEO_FK+'"]');if(t&&!t.disabled){try{t.focus({preventScroll:true});}catch(e){}CEO_FK='';}}
}
/* 옛 번호 찾기: 칠 때마다 목록을 거르고, 찾기(엔터)는 서버에서 끝난 옛 일·보관함까지 */
function itJump(r){
  IT_Q='';document.getElementById('itQ').value='';
  if(r.k==='done'){itGSet('done',true);IT_DONE_N=Math.max(IT_DONE_N,ITEM_DONE_ALL());}
  else{var jx=IB_LAST.filter(function(z){return z.id==r.id;})[0];if(jx){var jk=itGK(jx);if(!itGOpen(jk))itGSet(jk,true);}} /* [161] 접힌 칸에 있으면 그 칸을 펴고 찾아감 */
  renderItems(IB_LAST);
  var t=document.getElementById('it-'+r.id);
  if(!t){alert('목록에 보이지 않는 항목입니다. 끝난 옛 지시는 보관함에만 남아 있어요.');return;}
  var rm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  t.scrollIntoView({behavior:rm?'auto':'smooth',block:'center'});t.classList.add('sec-flash');setTimeout(function(){t.classList.remove('sec-flash');},1800);
}
function ITEM_DONE_ALL(){return IB_LAST.filter(function(z){return z.k==='done';}).length;}
function itFound(d){
  var f=document.getElementById('itFound');f.textContent='';f.hidden=false;
  f.appendChild(el('div','it-fh','"'+d.q+'" 찾은 결과'));
  (d.rows||[]).forEach(function(r){var b=el('button','it-fr');b.type='button';b.appendChild(el('span','ib-id',r.id>=134?'['+r.id+']':'#'+r.id));
    b.appendChild(el('span',null,r.title+' — '+r.label+(r.refs?' (옛 '+String(r.refs).split(',').join('·')+')':'')));b.onclick=function(){itJump(r);};f.appendChild(b);});
  (d.arch||[]).forEach(function(l){f.appendChild(el('div','it-fa','보관함: '+l));});
  if(!(d.rows||[]).length&&!(d.arch||[]).length)f.appendChild(el('div','it-fa','찾지 못했어요. 번호를 다시 확인해 주세요 (예: #101, [128], 134)'));
  var c=el('button','it-b tg','닫기');c.type='button';c.style.alignSelf='flex-start';c.onclick=function(){f.hidden=true;};f.appendChild(c);
}
(function(){
  var q=document.getElementById('itQ'),f=document.getElementById('itFind');if(!q||!f)return;
  q.oninput=function(){IT_Q=q.value.trim();if(IT_ON)renderItems(IB_LAST);};
  f.onsubmit=function(e){e.preventDefault();var v=q.value.trim();if(!v||!PW)return;
    post({pw:PW,op:'item-find',q:v}).then(function(d){if(d&&d.ok)itFound(d);else alert((d&&d.error)||'찾지 못했습니다');}).catch(function(){alert('서버에 연결하지 못했습니다');});};
})();
var LAST_D=null;
function render(d){
  LAST_D=d;b3Set(d);
  TTS_PICK=d.tts_pick&&typeof d.tts_pick==='object'?d.tts_pick:{};  /* [169] 대표님이 고른 팀 목소리. [241] 고르기 창을 없애며 여기로 옮김(팀 카드 인사가 씀) */
  var now=Number(d.now)||Date.now();
  /* [132-4] 스위치가 켜져 있으면 지시와 보고·할 일 칸 대신 한 목록. 꺼져 있으면 예전 그대로 */
  IT_ON=!!(d.items&&d.list);
  IB_LAST=IT_ON?d.list:(d.inbox||[]);renderChat(d.chat,!!CH_LAST);chatPoll();
  drawPcBar(d,now);
  drawTeamCtl(d,now);
  if(!IT_DRAG)renderCeo(d);
  if(IT_ON){
    document.getElementById('ibSec').style.display='none';document.getElementById('colSec').style.display='none';document.getElementById('itSec').style.display='';
    if(!typing()){renderTodoIt(d);renderItems(d.list);}
  }else{
    if(document.getElementById('itSec').style.display!=='none'){document.getElementById('ibSec').style.display='';document.getElementById('colSec').style.display='';document.getElementById('itSec').style.display='none';}
    if(!typing()){renderTodo(d);renderInbox(d.inbox);drawCols(d);}
    document.getElementById('tasksAt').textContent=d.tasks_ts?('갱신 '+ago(now-d.tasks_ts)+(d.tasks_pc?', '+d.tasks_pc:'')):'아직 받은 작업목록이 없습니다';
  }
  drawTeam(d,now);
  drawUsage(d,now);
  renderLog(d.log);
}
function msg(s){var m=document.getElementById('msg');m.textContent=s||'';m.style.display=s?'block':'none';}
/* 자동 새로고침: 끝나지 않은 지시가 있으면 15초, 없으면 1분 */
var TIMER=null;
function sched(ms){if(TIMER)clearTimeout(TIMER);TIMER=setTimeout(function(){if(PW)load();},ms);}
function toLogin(){try{sessionStorage.removeItem('dpw');}catch(e){}if(TIMER)clearTimeout(TIMER);document.getElementById('main').style.display='none';document.getElementById('login').style.display='block';if(PW)document.getElementById('err').style.display='block';}
function load(){return post({pw:PW}).then(function(d){
  if(!d.ok&&!d.error){toLogin();return;}
  try{sessionStorage.setItem('dpw',PW);}catch(e){}document.getElementById('login').style.display='none';document.getElementById('main').style.display='block';
  if(!d.ok){msg('자료를 읽지 못했습니다('+d.error+'). 1분 뒤 다시 읽습니다.');ceoMiss();sched(60000);return;}
  var open=d.items&&d.list?d.list.some(function(x){return x.k==='doing'||x.k==='todo'||x.k==='next';}):(d.inbox||[]).some(ibOpen);
  /* 지시 #48: 열어 둔 화면이 옛 코드면(배포 뒤) 한 번 다시 연다 — 자동 새로고침은 자료만 받아서 새 기능이 안 보였다 */
  if(d.ver&&PAGE_VER.indexOf('__')!==0&&d.ver!==PAGE_VER){try{if(sessionStorage.getItem('verReload')!==d.ver){sessionStorage.setItem('verReload',d.ver);location.reload();return;}}catch(e){}}
  msg('');loadOwnPhotos(d.tp);loadVideos(d.tv);SRV_OFF=d.now?Number(d.now)-Date.now():0;try{render(d);}catch(e){msg('화면 일부를 그리지 못했습니다: '+(e&&e.message)+' — 이 문장을 본부팀에 보내 주세요');}document.getElementById('refAt').textContent='새로고침 '+kst(Date.now())+', '+(open?'15초':'1분')+'마다 자동';
  sched(open?15000:60000);
}).catch(function(){
  if(!LAST_D&&document.getElementById('login').style.display==='none')document.getElementById('main').style.display='block'; /* [188] 첫 읽기부터 끊기면 빈 화면 대신 안내가 보이게 */
  msg('서버에 연결하지 못했습니다. 1분 뒤 다시 읽습니다.');ceoMiss();sched(60000);});}
document.getElementById('go').onclick=function(){PW=document.getElementById('pw').value;load();};
document.getElementById('pw').onkeydown=function(e){if(e.key==='Enter'){PW=this.value;load();}};
/* 지금 새로고침(지시 #46): 누른 게 눈에 보이게 — 누르는 동안 '새로고침 중…', 끝나면 '✓ 새로 받음 시:분:초' 2초 */
document.getElementById('refBtn').onclick=function(){var b=this;if(!PW||b.disabled)return;b.disabled=true;b.textContent='새로고침 중…';
  var t=new Date(),hms=('0'+t.getHours()).slice(-2)+':'+('0'+t.getMinutes()).slice(-2)+':'+('0'+t.getSeconds()).slice(-2);
  Promise.resolve(load()).then(function(){b.textContent='✓ 새로 받음 '+hms;},function(){b.textContent='다시 눌러 주세요';}).then(function(){setTimeout(function(){b.disabled=false;b.textContent='지금 새로고침';},2000);});};
/* 비서실장 버튼·브리핑 창(지시 #86 [116]): 누를 때마다 서버가 새로 짠 브리핑(op brief)을 받아 보여 준다 */
var SEC_N=0,SEC_OPEN=false,SEC_REQ=0;
var SEC_COL={decide:'#c2410c',ceo:'#7e22ce',today:'#854d0e',blocked:'#b91c1c',doing:'#1d4ed8',done:'#15803d',hold:'#6b7280'};
function secFace(k){
  var a=k||'secretary',F=faceOf(a)||[.5,.3],s=el('span','tm tm-pm');s.setAttribute('aria-hidden','true');
  s.style.setProperty('--fx',F[0]);s.style.setProperty('--fy',F[1]);s.style.setProperty('--z',F[2]||1.5);
  var cl=el('span','tm-cl'),im=el('img');im.alt='';im.src=TEAM_PHOTOS[a];cl.appendChild(im);s.appendChild(cl);
  if(k){s.style.boxShadow='0 0 0 2px '+color(a);if(!TEAM_PHOTOS[a]){tvPoster(a);cl.textContent='';cl.innerHTML=tmSvg(a,false,true);}else if(!OWN_PH[a]&&!TV_POSTER[a]&&TEAM_PHOTOS[a]!==SEC_ICON)s.className+=' def';}
  return s;
}
/* [283] 세 본부팀이 나눠 답하므로 버튼·창 머리는 말풍선 그림 */
var SAY_IC='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5.5 4h13A2.5 2.5 0 0 1 21 6.500v7a2.500 2.500 0 0 1-2.500 2.500H12l-5 4.300V16H5.500A2.500 2.500 0 0 1 3 13.500v-7A2.500 2.500 0 0 1 5.500 4z" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linejoin="round"/><path d="M8 8.500h8M8 11.700h5" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>';
var CO_IC='<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 20V5.500A1.500 1.500 0 0 1 6.500 4h7A1.500 1.500 0 0 1 15 5.500V20M15 10h3a1.500 1.500 0 0 1 1.500 1.500V20M3 20h18" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/><path d="M8.500 8.500h3M8.500 12h3M8.500 15.500h3" fill="none" stroke="currentColor" stroke-width="2.200" stroke-linecap="round"/></svg>';
function icEl(c,h,t){var s=el('span',c);s.setAttribute('aria-hidden','true');s.innerHTML=h;if(t)s.appendChild(document.createTextNode(t));return s;}
function drawFab(n){
  var b=document.getElementById('secFab');if(!b)return;var nu=secUr().length;var key=(B3?'b3|':'')+n+'|'+nu+'|'+String(TEAM_PHOTOS.secretary).length;if(b.getAttribute('data-k')===key)return;b.setAttribute('data-k',key);b.textContent='';b.appendChild(B3?icEl('sec-say',SAY_IC,'말하기'):secFace());
  if(n)b.appendChild(el('span','sec-cnt',n>9?'9+':String(n)));
  if(nu)b.appendChild(el('span','sec-ur'));
  b.setAttribute('aria-label',(B3?'본부팀에 말하기':'비서실장에게 말하기')+', 오늘 브리핑'+(n?', 정하실 것 '+n+'건':'')+(nu?', 안 본 아침 브리핑 있음':''));
  var f=document.getElementById('secFace');if(f){f.textContent='';f.appendChild(B3?icEl('sec-ic',SAY_IC):secFace());}
}
function secGo(go){
  secClose(false);
  var id;
  if(go.k==='i'){DC_OPEN[go.id]=true;redrawDc();id='td-i-'+go.id;}else id='td-t-'+nn(go.n);
  var t=document.getElementById(id)||document.getElementById('todo');if(!t)return;
  var rm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  t.scrollIntoView({behavior:rm?'auto':'smooth',block:'start'});
  t.classList.add('sec-flash');setTimeout(function(){t.classList.remove('sec-flash');},1800);
}
function secRender(br){
  var box=document.getElementById('secBr');box.textContent='';
  document.getElementById('secDay').textContent='오늘 브리핑 · '+(br.day_ko||'');
  (br.notes||[]).forEach(function(t){box.appendChild(el('div','sec-note',t));});
  if(br.empty){box.appendChild(el('div','sec-empty','오늘 급한 건 없습니다'));}
  (br.sections||[]).forEach(function(s){
    if(!s.items||(!s.items.length&&!s.more))return;  /* [222] 대표님 할 일은 덜 급한 것만 있어도(외 n건) 보임 */
    var w=el('section','sec-s');w.style.setProperty('--c',SEC_COL[s.key]||'#334155');
    var h=el('h3');h.appendChild(el('i'));h.appendChild(document.createTextNode(s.title));h.appendChild(el('small',null,(s.items.length+(s.more||0))+'건'));w.appendChild(h);
    var ul=el('ul','sec-l');
    s.items.forEach(function(it){
      var li=el('li');
      if(it.go){var b=el('button','sec-go');b.type='button';b.appendChild(document.createTextNode(it.text||''));if(it.sub)b.appendChild(el('small',null,it.sub));b.appendChild(el('span','sec-gt','눌러서 결정하러 가기'));b.onclick=function(){secGo(it.go);};li.appendChild(b);}
      else{li.className='sec-it';li.appendChild(document.createTextNode(it.text||''));if(it.sub)li.appendChild(el('small',null,it.sub));}
      ul.appendChild(li);
    });
    w.appendChild(ul);
    if(s.more)w.appendChild(el('div','sec-more','외 '+s.more+'건'+(s.more_imp?'(중요 '+s.more_imp+'건)':'')));
    box.appendChild(w);
  });
  document.getElementById('secFt').textContent='만든 시각 '+kst(br.at)+', 버튼을 누를 때마다 새로 만듭니다';
}
function secOpen(){
  /* 아침 브리핑(보고 글)은 버튼을 열면 본 것으로 친다(지시 #93) */
  var su=secUr().map(function(m){return m.id;});if(su.length){urSend(su);drawFab(SEC_N);}
  SEC_OPEN=true;var p=document.getElementById('secPanel'),fb=document.getElementById('secFab');
  p.hidden=false;document.getElementById('secBg').hidden=false;fb.setAttribute('aria-expanded','true');
  var box=document.getElementById('secBr');box.textContent='';box.appendChild(el('div','sec-empty','브리핑을 만드는 중입니다'));
  /* [181] 열면 맨 아래(최근 대화)부터. 브리핑은 위로 올리면 보인다 */
  document.getElementById('secFt').textContent='';SEC_UP=false;secVV();secBottom(false);document.getElementById('secX').focus();
  var my=++SEC_REQ;
  scPoll(0);
  /* 브리핑이 늦게 채워져 위쪽 높이가 바뀌면 다시 맨 아래로 — 그 사이 대표님이 위로 올려 읽고 있으면 그대로 둔다 */
  var late=function(){if(my===SEC_REQ&&SEC_OPEN&&!SEC_UP)secBottom(false);};
  post({pw:PW,op:'brief'}).then(function(d){if(my!==SEC_REQ||!SEC_OPEN)return;if(d&&d.ok&&d.brief)secRender(d.brief);else{box.textContent='';box.appendChild(el('div','sec-note','브리핑을 만들지 못했습니다. 잠시 뒤 다시 눌러 주세요.'));}late();})
    .catch(function(){if(my!==SEC_REQ)return;box.textContent='';box.appendChild(el('div','sec-note','서버에 연결하지 못했습니다. 잠시 뒤 다시 눌러 주세요.'));late();});
}
function secClose(back){
  if(!SEC_OPEN)return;SEC_OPEN=false;clearTimeout(SC_T);secVV();
  document.getElementById('secPanel').hidden=true;document.getElementById('secBg').hidden=true;
  var fb=document.getElementById('secFab');fb.setAttribute('aria-expanded','false');if(back!==false)fb.focus();
}
/* 비서실장에게 묻기(지시 #94 [123]): 서버(op ask)가 작업목록·지시 기록으로 바로 답한다. 대화는 이 창 안에만(본부팀 보고에 안 씀).
   글자는 전부 textContent 로 넣는다. 모르는 질문이면 말풍선에 data-unknown — [124] "비서실장에게 넘기기" 버튼 자리 */
var SQ_BUSY=false,SQ_MAX=200;
/* [181] 대화 칸 맨 아래로. 그린 직후엔 높이(사진·글꼴·브리핑)가 늦게 잡힐 수 있어 다음 그림 때와 0.12초 뒤 한 번씩 더 내린다.
   SEC_UP: 대표님이 직접 위로 올려 읽는 중(휠·터치·키·스크롤바로 움직였을 때만 판단 — 자동 스크롤은 안 셈) */
var SEC_UP=false,SEC_UT=0;
function secBottom(smooth){
  var box=document.getElementById('secIn');if(!box)return;
  var rm=window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches;
  var go=function(){if(!SEC_OPEN)return;var top=box.scrollHeight;if(smooth&&!rm&&box.scrollTo)box.scrollTo({top:top,behavior:'smooth'});else box.scrollTop=top;SEC_UP=false;};
  SEC_UT=0; /* [188] 여기부터는 자동 스크롤 — 방금 전 손짓으로 '읽는 중'이 다시 켜지지 않게 */
  go();if(window.requestAnimationFrame)requestAnimationFrame(go);setTimeout(go,120);
}
function sqScroll(){secBottom(true);}
(function(){var box=document.getElementById('secIn');
  var mark=function(){SEC_UT=Date.now();};
  ['wheel','touchstart','touchmove','pointerdown','keydown'].forEach(function(t){box.addEventListener(t,mark,{passive:true});});
  box.addEventListener('scroll',function(){if(box.scrollHeight-box.scrollTop-box.clientHeight<=40){SEC_UP=false;return;}if(Date.now()-SEC_UT<=1200)SEC_UP=true;},{passive:true}); /* [188] 맨 아래에 닿으면 언제든 풀림 */
})();
/* [181] 휴대폰 키보드: 화면에 보이는 높이(visualViewport)가 줄면 창을 키보드 위로 올리고 높이를 맞춘 뒤, 읽는 중이 아니면 맨 아래로 */
function secVV(){
  var p=document.getElementById('secPanel'),vv=window.visualViewport;if(!p)return;
  var kb=vv?Math.round(window.innerHeight-vv.height-vv.offsetTop):0;
  if(!SEC_OPEN||!vv||window.innerWidth>600||kb<60){p.style.bottom='';p.style.maxHeight='';return;}
  p.style.bottom=kb+'px';p.style.maxHeight=Math.max(240,Math.round(vv.height-8))+'px';
  if(!SEC_UP)secBottom(false);
}
if(window.visualViewport){visualViewport.addEventListener('resize',secVV);visualViewport.addEventListener('scroll',secVV);}
document.getElementById('secQ').addEventListener('focus',function(){if(SEC_OPEN&&!SEC_UP)setTimeout(function(){if(!SEC_UP)secBottom(false);},350);});
function sqKeep(){var qa=document.getElementById('secQa'),n=qa.children.length;for(var i=0;i<qa.children.length&&n>40;){var c=qa.children[i];if(c.getAttribute('data-sid')){i++;continue;}qa.removeChild(c);n--;}}
/* [283] 답한 곳의 이름과 얼굴: 팀이 답했으면(by) 그 팀, 팀 이름 없이 비서실장 창이 켜져 있던 때의 답이면 비서실장, 나머지(기본 답·서버가 바로 처리한 답·아직 받은 팀 없음)는 나의 회사 */
var SC_TEAM={'본부1팀':'main','본부2팀':'bonbu2','본부3팀':'secretary'},SC_HB=null;
function scWho(x){
  if(x.by)return {n:x.by,k:SC_TEAM[x.by]};
  if(x.answer&&!x.fb&&!(SC_HB&&Number(x.answer_ts)>SC_HB+25000))return {n:'비서실장',k:'secretary'};
  return null;
}
function sqSec(o){var w=el('div','sq sq-sec'),b=el('div','sq-b'),h=el('div','sq-hd'),f=el('span','sq-face'),q=B3?(o&&o.k?o:{n:o&&o.n||'나의 회사'}):null;
  f.appendChild(!q?secFace():q.k?secFace(q.k):icEl('sec-ic',CO_IC));h.appendChild(f);var nm=el('b','sq-who',q?q.n:'비서실장');if(q)nm.style.color=q.k?color(q.k):'#4338ca';h.appendChild(nm);b.appendChild(h);w.appendChild(b);return {w:w,b:b};}
function sqMe(t,meta){var w=el('div','sq sq-me'),h=el('div','sq-hm');h.appendChild(el('span','sq-av','대'));h.appendChild(document.createTextNode('대표님'+(meta?' · '+meta:'')));w.appendChild(h);w.appendChild(el('div','sq-b',t));return w;}
function sqItems(b,g){
  if(g.title)b.appendChild(el('div','sq-gt',g.title));
  var ul=el('ul','sec-l');ul.style.setProperty('--c',SEC_COL[g.key]||'#854d0e');
  (g.items||[]).forEach(function(it){
    var li=el('li');
    if(it.go){var bt=el('button','sec-go');bt.type='button';bt.appendChild(document.createTextNode(it.text||''));if(it.sub)bt.appendChild(el('small',null,it.sub));bt.appendChild(el('span','sec-gt','눌러서 결정하러 가기'));bt.onclick=function(){secGo(it.go);};li.appendChild(bt);}
    else{li.className='sec-it';li.appendChild(document.createTextNode(it.text||''));if(it.sub)li.appendChild(el('small',null,it.sub));}
    ul.appendChild(li);
  });
  b.appendChild(ul);
  if(g.more)b.appendChild(el('div','sec-more','외 '+g.more+'건'+(g.more_imp?'(중요 '+g.more_imp+'건)':'')));
}
function sqFill(s,a){
  s.b.appendChild(el('p','sq-h',a.head||''));
  (a.groups||[]).forEach(function(g){if(g.items&&(g.items.length||g.more))sqItems(s.b,g);});  /* [222] 외 n건만 있는 묶음도 */
  (a.notes||[]).forEach(function(t){s.b.appendChild(el('p','sq-note',t));});
  if(a.unknown){s.w.setAttribute('data-unknown','1');s.b.appendChild(el('p','sq-note','아래 버튼이나 번호(예: 121번, 지시 94)로 물어봐 주세요.'));}
}
function sqBusy(on){SQ_BUSY=on;document.getElementById('secAsk').disabled=on||SC_BUSY;document.querySelectorAll('.sec-chip').forEach(function(c){c.disabled=on;});}
function sqAsk(q){
  q=String(q||'').trim();if(!q||SQ_BUSY||!PW)return;
  if(q.length>SQ_MAX)q=q.slice(0,SQ_MAX);
  var qa=document.getElementById('secQa'),me=sqMe(q);qa.appendChild(me);
  var s=sqSec();s.b.appendChild(el('p','sq-wait','찾아보는 중입니다'));qa.appendChild(s.w);sqKeep();sqScroll(me);sqBusy(true);
  var fin=function(a){s.b.removeChild(s.b.lastChild);sqFill(s,a);sqBusy(false);sqScroll(me);};
  post({pw:PW,op:'ask',q:q}).then(function(d){
    if(d&&d.ok&&d.a)fin(d.a);
    else if(d&&d.error)fin({head:d.error});
    else fin({head:'답을 가져오지 못했습니다. 다시 로그인해 주세요.'});
  }).catch(function(){fin({head:'서버에 연결하지 못했습니다. 잠시 뒤 다시 물어봐 주세요.'});});
}
/* [127] 비서실장에게(대화): 적은 말은 늘 켜 둔 비서실장 세션이 받아 답한다(op secsend). 창이 열려 있으면 2초마다 새 답을 읽는다(op secchat).
   비서실장이 꺼져 있으면 서버가 기본 답(위 버튼과 같은 답)을 바로 준다. 대화는 서버에 남아 휴대폰·PC·텔레그램이 같이 본다. */
var SC_T=null,SC_EL={},SC_SIG={},SC_BUSY=false,SC_MAX=500;
function scOn(on){var e=document.getElementById('secOn');e.textContent='';if(on==null)return;e.className='sec-on'+(on?' on':'');e.appendChild(el('i'));e.appendChild(document.createTextNode(B3?(on?'세 본부팀 가운데 쉬는 팀이 답해요':'모두 꺼짐 · 정해진 질문만 바로 답해요'):on?'켜짐 · 보통 10초 안에 답해요':'꺼짐 · 정해진 질문만 바로 답해요'));}
function scRow(x){
  var w=el('div','sc');w.setAttribute('data-sid',String(x.id));
  w.appendChild(sqMe(x.text,(x.src==='tg'?'텔레그램 · ':x.src==='app'?'앱 · ':x.src==='chat'?'채팅 · ':'')+kst(x.ts)));
  var s=sqSec(B3?scWho(x):null);
  if(x.answer){
    if(x.aj)sqFill(s,x.aj);else s.b.appendChild(el('div','sq-txt',x.answer));
    s.b.appendChild(el('span','sq-meta',(x.fb?'기본 답 · ':'')+(x.status==='taken'?'찾아보는 중 · ':'')+kst(x.answer_ts)));
  }else{
    var p=el('p','sq-wait',x.status==='taken'?'읽는 중':B3?'세 본부팀에 보냈어요':'비서실장에게 보냈어요');
    if(x.status==='taken'){var dt=el('span','sq-dots');dt.appendChild(el('i'));dt.appendChild(el('i'));dt.appendChild(el('i'));p.appendChild(dt);}
    s.b.appendChild(p);
  }
  w.appendChild(s.w);return w;
}
function scApply(d,focusId){
  if(!d||!d.ok)return;SC_HB=Number(d.hb)||null;scOn(!!d.online);
  var qa=document.getElementById('secQa'),last=null;
  (d.rows||[]).forEach(function(x){
    if(x.test&&!SHOW_TEST)return;
    var sig=x.status+'|'+(x.answer_ts||'')+'|'+(x.answer||'').length+(B3?'|'+(x.by||''):'');if(SC_SIG[x.id]===sig&&SC_EL[x.id]&&SC_EL[x.id].parentNode)return;
    var n=scRow(x),o=SC_EL[x.id];
    if(o&&o.parentNode)o.parentNode.replaceChild(n,o);else qa.appendChild(n);
    SC_EL[x.id]=n;SC_SIG[x.id]=sig;last=n;
  });
  /* [181] 새 글이 붙거나 답이 채워지면(줄이 바뀌면) 늘 맨 아래로. 대표님이 보낸 글(focusId)도 맨 아래로.
     바뀐 줄이 없는 2초 읽기는 스크롤을 건드리지 않는다(위로 올려 읽는 중이면 그대로). 처음 그릴 때는 부드럽게 말고 바로 */
  if(last||(focusId&&SC_EL[focusId]))secBottom(SC_SEEN);
  SC_SEEN=true;
}
var SC_SEEN=false;
function scPoll(ms){clearTimeout(SC_T);if(!SEC_OPEN)return;SC_T=setTimeout(function(){
  if(!SEC_OPEN)return;if(document.hidden||!PW){scPoll(2000);return;}
  post({pw:PW,op:'secchat'}).then(function(d){if(SEC_OPEN)scApply(d);scPoll(2000);}).catch(function(){scPoll(4000);});
},ms==null?2000:ms);}
function scSend(t){
  t=String(t||'').trim();if(!t||SC_BUSY||!PW)return;
  if(t.length>SC_MAX)t=t.slice(0,SC_MAX);
  SC_BUSY=true;document.getElementById('secAsk').disabled=true;
  var i=document.getElementById('secQ');
  post({pw:PW,op:'secsend',text:t}).then(function(d){
    SC_BUSY=false;document.getElementById('secAsk').disabled=SQ_BUSY;
    if(d&&d.ok){i.value='';scApply(d,d.id);scPoll(1500);return;}
    var s=sqSec();s.b.appendChild(el('p','sq-h',d&&d.error?d.error:'보내지 못했습니다. 다시 로그인해 주세요.'));document.getElementById('secQa').appendChild(s.w);sqScroll(s.w);
  }).catch(function(){SC_BUSY=false;document.getElementById('secAsk').disabled=SQ_BUSY;var s=sqSec();s.b.appendChild(el('p','sq-h','서버에 연결하지 못했습니다. 글은 그대로 두었으니 다시 보내 주세요.'));document.getElementById('secQa').appendChild(s.w);sqScroll(s.w);});
}
document.getElementById('secForm').onsubmit=function(e){e.preventDefault();var q=document.getElementById('secQ').value;if(!q.trim()||SC_BUSY)return;scSend(q);};
document.querySelectorAll('.sec-chip').forEach(function(c){c.onclick=function(){
  if(c.getAttribute('data-n')){var i=document.getElementById('secQ');i.placeholder='예: 121번 또는 지시 94';
    var s=sqSec();s.b.appendChild(el('p','sq-h','몇 번을 볼까요?'));s.b.appendChild(el('p','sq-note','작업목록 번호(예: 121번)나 지시 번호(예: 지시 94)를 아래 칸에 적고 보내기를 눌러 주세요.'));
    var qa=document.getElementById('secQa');qa.appendChild(s.w);sqKeep();sqScroll(s.w);i.focus();return;}
  sqAsk(c.getAttribute('data-q'));};});
document.getElementById('secFab').onclick=function(){if(SEC_OPEN)secClose();else secOpen();};
document.getElementById('secX').onclick=function(){secClose();};
document.getElementById('secBg').onclick=function(){if(Date.now()-CX_OT<700)return;secClose();}; /* [232] 무슨 말이에요? 를 두 번 눌러도 방금 연 창이 닫히지 않게 */
document.addEventListener('keydown',function(e){if(e.key==='Escape'&&SEC_OPEN&&!document.querySelector('.lb'))secClose();});
drawFab(0);
/* 지시 보내기 */
var IB_MAX=500,IB_BUSY=false;
var ibT=document.getElementById('ibText'),ibB=document.getElementById('ibSend'),ibC=document.getElementById('ibCount'),ibE=document.getElementById('ibErr');
/* [163] 사진 붙이기: 1~4장. 브라우저에서 긴 변 1600px·JPEG 로 줄여 1.4MB 아래로 → 보내기 때 한 장씩 올리고(op upimg) 번호를 지시와 함께 보낸다 */
var IB_PIC_MAX=4,IB_IMG_BYTES=1400000,IB_PICS=[],IB_PK=0;
var ibP=document.getElementById('ibPic'),ibF=document.getElementById('ibFile'),ibTh=document.getElementById('ibThumbs'),ibAH=document.getElementById('ibAttH'),ibAH0=ibAH.innerHTML;
function ibErr(s){ibE.textContent=s||'';ibE.style.display=s?'block':'none';}
function ibReady(){return IB_PICS.filter(function(p){return p.data;});}
function ibSync(){var left=IB_MAX-ibT.value.length;ibC.textContent='남은 글자 '+left;ibC.className='ib-cnt'+(left<=50?' low':'');
  var wait=IB_PICS.some(function(p){return !p.data;});
  ibB.disabled=IB_BUSY||wait||!(ibT.value.trim()||ibReady().length);ibP.disabled=IB_BUSY||IB_PICS.length>=IB_PIC_MAX;}
function ibDrawPics(){
  ibTh.textContent='';
  IB_PICS.forEach(function(p,i){
    var w=el('div','ib-th'+(p.data?'':' busy'));w.setAttribute('role','listitem');
    if(p.data){var im=el('img');im.src=p.url;im.alt='붙인 사진 '+(i+1);w.appendChild(im);}else w.textContent='줄이는 중';
    if(!IB_BUSY){var x=el('button','ib-thx','×');x.type='button';x.setAttribute('aria-label','사진 '+(i+1)+' 빼기');x.onclick=function(){IB_PICS=IB_PICS.filter(function(q){return q!==p;});ibDrawPics();ibP.focus();};w.appendChild(x);}
    ibTh.appendChild(w);
  });
  if(IB_PICS.length)ibAH.textContent=IB_PICS.length+'장 붙임 · 4장까지';else ibAH.innerHTML=ibAH0;
  ibSync();
}
function ibShrink(file){return new Promise(function(ok,no){
  var u=URL.createObjectURL(file),im=new Image();
  im.onload=function(){
    var w=im.naturalWidth,h=im.naturalHeight;if(!w||!h){URL.revokeObjectURL(u);no('size');return;}
    var T=[[1600,.85],[1600,.72],[1280,.7],[1024,.65],[800,.6]],i=0;
    (function step(){
      var t=T[i],sc=Math.min(1,t[0]/Math.max(w,h)),cw=Math.max(1,Math.round(w*sc)),ch=Math.max(1,Math.round(h*sc));
      var c=document.createElement('canvas');c.width=cw;c.height=ch;var g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,cw,ch);g.drawImage(im,0,0,cw,ch);
      c.toBlob(function(bl){
        if(!bl){URL.revokeObjectURL(u);no('enc');return;}
        if(bl.size>IB_IMG_BYTES&&i<T.length-1){i++;step();return;}
        URL.revokeObjectURL(u);
        if(bl.size>IB_IMG_BYTES){no('big');return;}
        var fr=new FileReader();fr.onload=function(){var d=String(fr.result);ok({mime:'image/jpeg',data:d.slice(d.indexOf(',')+1),url:d});};fr.onerror=function(){no('read');};fr.readAsDataURL(bl);
      },'image/jpeg',t[1]);
    })();
  };
  im.onerror=function(){URL.revokeObjectURL(u);no('decode');};
  im.src=u;
});}
function ibAdd(list){
  if(IB_BUSY)return;
  var fs=Array.prototype.slice.call(list||[]).filter(function(f){return f&&(!f.type||f.type.indexOf('image/')===0);});
  if(!fs.length){if(list&&list.length)ibErr('사진 파일만 붙일 수 있습니다');return;}
  var room=IB_PIC_MAX-IB_PICS.length;
  if(room<=0){ibErr('사진은 '+IB_PIC_MAX+'장까지 붙일 수 있습니다');return;}
  ibErr(fs.length>room?'사진은 '+IB_PIC_MAX+'장까지라 앞의 '+room+'장만 붙였습니다':'');
  fs.slice(0,room).forEach(function(f){
    var p={k:++IB_PK};IB_PICS.push(p);
    ibShrink(f).then(function(r){p.mime=r.mime;p.data=r.data;p.url=r.url;ibDrawPics();},function(){
      IB_PICS=IB_PICS.filter(function(q){return q!==p;});ibDrawPics();ibErr('사진 한 장을 열지 못했습니다. JPG·PNG 사진으로 다시 골라 주세요');});
  });
  ibDrawPics();
}
ibP.onclick=function(){if(!ibP.disabled){ibF.value='';ibF.click();}};
ibF.onchange=function(){ibAdd(ibF.files);ibF.value='';};
/* 붙여넣기(Ctrl+V): 지시 칸이나 빈 곳에서. 다른 입력칸에 붙여넣는 건 건드리지 않는다 */
document.addEventListener('paste',function(e){
  var a=document.activeElement,t=a&&a.tagName;
  if(a!==ibT&&(t==='INPUT'||t==='TEXTAREA'||(a&&a.isContentEditable)))return;
  if(document.getElementById('main').style.display==='none')return;
  var it=(e.clipboardData&&e.clipboardData.items)||[],fs=[];
  for(var i=0;i<it.length;i++){if(it[i].kind==='file'&&String(it[i].type).indexOf('image/')===0){var f=it[i].getAsFile();if(f)fs.push(f);}}
  if(!fs.length)return;
  var txt=e.clipboardData.getData&&e.clipboardData.getData('text/plain');
  if(!txt)e.preventDefault();
  ibAdd(fs);
});
/* PC: 사진을 칸 위로 끌어다 놓기 */
(function(){var bx=ibT.closest('.ib-box'),n=0;if(!bx)return;
  var has=function(e){var ty=e.dataTransfer&&e.dataTransfer.types;return !!ty&&Array.prototype.indexOf.call(ty,'Files')>=0;};
  bx.addEventListener('dragenter',function(e){if(!has(e))return;e.preventDefault();n++;bx.classList.add('ib-drop');});
  bx.addEventListener('dragover',function(e){if(has(e))e.preventDefault();});
  bx.addEventListener('dragleave',function(){n=Math.max(0,n-1);if(!n)bx.classList.remove('ib-drop');});
  bx.addEventListener('drop',function(e){if(!has(e))return;e.preventDefault();n=0;bx.classList.remove('ib-drop');ibAdd(e.dataTransfer.files);});
})();
function ibSend(){
  var text=ibT.value.trim(),pics=ibReady();
  if(IB_BUSY||!PW||IB_PICS.some(function(p){return !p.data;}))return;
  if(!text&&!pics.length)return;
  if(text.length>IB_MAX){ibErr(IB_MAX+'자까지 보낼 수 있습니다');return;}
  IB_BUSY=true;ibErr('');ibDrawPics();
  var fail=function(s){IB_BUSY=false;ibB.textContent='보내기';ibDrawPics();ibErr(s);};
  var up=function(i){
    if(i>=pics.length){send();return;}
    var p=pics[i];if(p.id){up(i+1);return;}
    ibB.textContent='사진 올리는 중 '+(i+1)+'/'+pics.length;
    post({pw:PW,op:'upimg',mime:p.mime,data:p.data}).then(function(d){
      if(d&&d.ok&&d.id){p.id=d.id;up(i+1);return;}
      if(d&&d.error){fail('사진을 올리지 못했습니다: '+d.error);return;}
      IB_BUSY=false;ibB.textContent='보내기';ibDrawPics();toLogin();
    }).catch(function(){fail('서버에 연결하지 못했습니다. 글과 사진은 그대로 두었으니 다시 보내 주세요.');});
  };
  var send=function(){
    ibB.textContent='보내는 중';
    post({pw:PW,op:'send',text:text,files:pics.map(function(p){return p.id;})}).then(function(d){
      IB_BUSY=false;ibB.textContent='보내기';
      if(d&&d.ok){ibT.value='';IB_PICS=[];ibDrawPics();load();return;}
      if(d&&d.error){ibDrawPics();ibErr('보내지 못했습니다: '+d.error);return;}
      ibDrawPics();toLogin();
    }).catch(function(){fail('서버에 연결하지 못했습니다. 글과 사진은 그대로 두었으니 다시 보내 주세요.');});
  };
  ibB.textContent='보내는 중';ibSync();up(0);
}
ibT.oninput=function(){ibSync();if(ibE.style.display!=='none')ibErr('');};
ibT.onkeydown=function(e){if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();ibSend();}};
ibB.onclick=ibSend;
if(/Mac|iPhone|iPad/.test(navigator.platform||'')){document.getElementById('ibKey').textContent='Cmd+Enter';ibAH0=ibAH0.replace('Ctrl+V','Cmd+V');ibAH.innerHTML=ibAH0;}
ibSync();
(function(){var s='';try{s=sessionStorage.getItem('dpw')||'';}catch(e){}if(s){PW=s;load();}else document.getElementById('login').style.display='block';})();
</script></body></html>`;
/* 화면 코드 버전(내용 해시) — 배포로 화면이 바뀌면 값이 바뀐다 */
const PAGE_VER = (function () { let h = 5381; for (let i = 0; i < AGENTS_PAGE_HTML.length; i++) h = ((h << 5) + h + AGENTS_PAGE_HTML.charCodeAt(i)) | 0; return (h >>> 0).toString(36); })();
