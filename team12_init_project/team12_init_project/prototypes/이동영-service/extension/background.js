// FarmCare 호스트 백그라운드: 1분마다 처리할 예약(승인 대기·취소 요청) 수를 세어 툴바 아이콘에 숫자로 보여 준다.
// 로그인 정보는 팝업·전체 관리 화면과 같은 곳(chrome.storage.local)에서 읽는다. 데모 모드(주소 없음)에서는 쉰다.
self.window = self;                // config.js 는 window.APP_CONFIG 에 설정을 둔다
importScripts('app/js/config.js');

const cfg = self.APP_CONFIG || {};
const URL_BASE = cfg.SUPABASE_URL;
const KEY = cfg.SUPABASE_ANON_KEY;
const AUTH_KEY = URL_BASE ? `sb-${new URL(URL_BASE).hostname.split('.')[0]}-auth-token` : '';
const FARM_KEY = 'fc-host-farm';
const ALARM = 'fc-host-poll';

function badge(n) {
  chrome.action.setBadgeText({ text: n ? String(Math.min(n, 99)) : '' });
  chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
}

async function session() {
  const raw = (await chrome.storage.local.get(AUTH_KEY))[AUTH_KEY];
  if (!raw) return null;
  let s; try { s = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return null; }
  if (!s || !s.access_token) return null;
  // 1분 안에 만료되면 새 토큰을 받아 같은 자리에 저장한다 (팝업·관리 화면도 이 값을 읽는다)
  if (s.expires_at && s.expires_at * 1000 < Date.now() + 60000 && s.refresh_token) {
    const r = await fetch(`${URL_BASE}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    });
    if (!r.ok) return null;
    const n = await r.json();
    if (!n.expires_at && n.expires_in) n.expires_at = Math.floor(Date.now() / 1000) + n.expires_in;
    s = { ...s, ...n };
    await chrome.storage.local.set({ [AUTH_KEY]: JSON.stringify(s) });
  }
  return s;
}

async function refreshBadge() {
  if (!URL_BASE || !KEY) return;
  try {
    const s = await session();
    if (!s) { badge(0); return; }
    const farm = (await chrome.storage.local.get(FARM_KEY))[FARM_KEY] || '';
    const q = farm
      ? `select=id,sessions!inner(products!inner(farm_id))&sessions.products.farm_id=eq.${encodeURIComponent(farm)}`
      : 'select=id';
    const r = await fetch(`${URL_BASE}/rest/v1/bookings?${q}&status=in.(pending,cancel_requested)&limit=1`, {
      headers: { apikey: KEY, Authorization: `Bearer ${s.access_token}`, Prefer: 'count=exact' },
    });
    if (!r.ok) return;                       // 잠깐의 네트워크 오류는 다음 확인 때 다시
    const total = Number(String(r.headers.get('content-range') || '').split('/')[1]) || 0;
    badge(total);
  } catch (e) { /* 다음 확인 때 다시 */ }
}

function setup() { chrome.alarms.create(ALARM, { periodInMinutes: 1 }); refreshBadge(); }
chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(setup);
chrome.alarms.onAlarm.addListener((a) => { if (a.name === ALARM) refreshBadge(); });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes[FARM_KEY] || (AUTH_KEY && changes[AUTH_KEY]))) refreshBadge();
});
