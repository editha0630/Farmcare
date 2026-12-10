// FarmCare 호스트 팝업: 처리할 예약(승인 대기·취소 요청)을 확정·취소하고, 다가오는 체험 명단에서 참석을 체크한다.
// 저장소·규칙은 운영자 화면과 같다 (app/js/api.js → set_booking_status). 사용자 입력은 textContent 로만 넣는다.
(function () {
  const { $, el, clear, fmt, STATUS, ERRORS, toast, statusBadge, headcount } = window.FC;
  const api = window.FarmApi;
  const FARM_KEY = 'fc-host-farm';
  const DAYS_AHEAD = 14;

  // 운영자 화면(admin.js)의 ACTIONS 와 같은 전환
  const ACTIONS = {
    pending: [['confirmed', '확정', 'btn-ok'], ['cancelled', '취소', 'btn-danger']],
    cancel_requested: [['cancelled', '취소 승인', 'btn-danger'], ['confirmed', '요청 반려(확정 유지)', 'btn-secondary']],
  };

  let db = null;
  let P = {}, S = {}, F = {};
  const ui = { view: 'todo', farm: '', cancelFor: null, busy: false };
  const by = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));
  const errMsg = (e) => (e && (ERRORS[e.code] || e.message)) || ERRORS.network;
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;

  const store = {
    async get(k) { if (hasChrome) return (await chrome.storage.local.get(k))[k]; return localStorage.getItem(k); },
    async set(k, v) { if (hasChrome) return chrome.storage.local.set({ [k]: v }); localStorage.setItem(k, v); },
  };
  function setBadge(n) {
    if (typeof chrome === 'undefined' || !chrome.action) return;
    chrome.action.setBadgeText({ text: n ? String(Math.min(n, 99)) : '' });
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
  }

  // ─── 로그인 ──────────────────────────────────────
  function showLogin(msg) {
    $('login').hidden = false; $('main').hidden = true; $('refresh').hidden = true;
    $('login-error').hidden = !msg; $('login-error').textContent = msg || '';
    setBadge(0);
  }
  async function boot() {
    if (api.isDemo) {
      const op = window.APP_CONFIG.DEMO_OPERATOR;
      $('demo-note').hidden = false;
      $('demo-note').textContent = `데모 모드 · 계정 ${op.email} / ${op.password}`;
    }
    const me = await api.getSession();
    if (!me) return showLogin();
    let ok = false;
    try { ok = await api.isOperator(); } catch (e) { ok = false; }
    if (!ok) return showLogin('운영자로 등록되지 않은 계정입니다. 농장 관리자에게 등록을 요청해 주세요.');
    $('login').hidden = true; $('main').hidden = false; $('refresh').hidden = false;
    $('me').textContent = me.email;
    ui.farm = (await store.get(FARM_KEY)) || '';
    await reload();
  }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); $('login-error').hidden = true;
    try { await api.signIn($('email').value.trim(), $('password').value); $('password').value = ''; await boot(); }
    catch (err) { showLogin('이메일 또는 비밀번호가 맞지 않습니다.'); }
  });
  $('logout').addEventListener('click', async () => { await api.signOut(); db = null; showLogin(); });
  $('refresh').addEventListener('click', () => reload());
  $('open-admin').addEventListener('click', () => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.runtime) chrome.tabs.create({ url: chrome.runtime.getURL('app/admin.html') });
    else window.open('app/admin.html', '_blank');
  });

  // ─── 데이터 ──────────────────────────────────────
  async function reload() {
    try {
      db = await api.loadAll();
      P = by(db.products); S = by(db.sessions); F = by(db.farms);
      $('pop-error').hidden = true;
    } catch (e) {
      $('pop-error').textContent = '예약을 불러오지 못했습니다: ' + errMsg(e); $('pop-error').hidden = false; return;
    }
    if (ui.farm && !F[ui.farm]) ui.farm = '';
    renderFarmSel();
    render();
  }

  const sessionOf = (b) => S[b.session_id] || {};
  const productOf = (s) => P[s.product_id] || {};
  const inFarm = (s) => !ui.farm || productOf(s).farm_id === ui.farm;
  const todoList = () => db.bookings
    .filter((b) => (b.status === 'pending' || b.status === 'cancel_requested') && inFarm(sessionOf(b)))
    .sort((a, b) => String(sessionOf(a).starts_at).localeCompare(String(sessionOf(b).starts_at)));

  function renderFarmSel() {
    const sel = clear($('farm-sel'));
    sel.append(el('option', { value: '', text: '모든 농장' }));
    db.farms.filter((f) => f.active !== false).forEach((f) => sel.append(el('option', { value: f.id, text: f.name, selected: ui.farm === f.id })));
  }
  $('farm-sel').addEventListener('change', async (e) => { ui.farm = e.target.value; await store.set(FARM_KEY, ui.farm); render(); });
  document.querySelector('.pop-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-view]'); if (!b) return;
    ui.view = b.dataset.view; ui.cancelFor = null; render();
  });

  function render() {
    if (!db) return;
    const todo = todoList();
    $('cnt-todo').hidden = !todo.length; $('cnt-todo').textContent = todo.length;
    setBadge(todo.length);
    document.querySelectorAll('.pop-tabs [data-view]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.view === ui.view)));
    const box = clear($('list'));
    if (ui.view === 'todo') renderTodo(box, todo); else renderUpcoming(box);
  }

  // ─── 상태 바꾸기 ─────────────────────────────────
  async function changeStatus(b, to, note) {
    if (ui.busy) return;
    ui.busy = true;
    try {
      const res = await api.setStatus(b.id, to, note || '');
      if (!res || !res.ok) { toast(ERRORS[res && res.code] || ERRORS.invalid); return; }
      toast(`${b.name}님 예약: ${STATUS[to].label}`);
      ui.cancelFor = null;
      await reload();
    } catch (e) { toast(errMsg(e)); }
    finally { ui.busy = false; }
  }

  function people(b) {
    return [`어른 ${b.adults}`, Number(b.children) ? `어린이 ${b.children}` : null, Number(b.infants) ? `영유아 ${b.infants}(무료)` : null]
      .filter(Boolean).join(' · ');
  }

  // 취소는 사유를 적는 칸을 연다 (팝업에서는 prompt 창을 쓸 수 없다)
  function cancelBox(b) {
    const input = el('input', { type: 'text', placeholder: '취소 사유 (고객 요청, 우천 등)', value: b.cancel_reason || '' });
    const box = el('div', { class: 'cancel-box' }, [
      input,
      el('button', { type: 'button', class: 'btn-danger btn-sm', text: '취소하기', onclick: () => changeStatus(b, 'cancelled', input.value.trim()) }),
      el('button', { type: 'button', class: 'btn-ghost btn-sm', text: '닫기', onclick: () => { ui.cancelFor = null; render(); } }),
    ]);
    setTimeout(() => input.focus(), 0);
    return box;
  }

  function actionButtons(b, list) {
    return el('div', { class: 'acts' }, list.map(([to, label, cls]) => el('button', {
      type: 'button', class: `${cls} btn-sm`, text: label,
      onclick: () => { if (to === 'cancelled') { ui.cancelFor = b.id; render(); } else changeStatus(b, to); },
    })));
  }

  // ─── 처리할 예약 ─────────────────────────────────
  function renderTodo(box, todo) {
    if (!todo.length) { box.append(el('p', { class: 'muted empty', text: '지금 처리할 예약이 없습니다.' })); return; }
    box.append(el('p', { class: 'small muted', text: `체험 날짜가 가까운 순서 · ${todo.length}건` }));
    todo.forEach((b) => {
      const s = sessionOf(b); const p = productOf(s);
      box.append(el('div', { class: 'bk' }, [
        el('div', { class: 'spread' }, [el('b', { class: 'who', text: `${b.name}님` }), statusBadge(b.status)]),
        el('div', { class: 'line', text: `${s.starts_at ? fmt.when(s.starts_at) : '회차 정보 없음'} · ${p.title || ''}` }),
        el('div', { class: 'line muted', text: `${fmt.phone(b.phone)} · ${people(b)} · ${fmt.won(b.amount)}` }),
        b.child_ages ? el('div', { class: 'line muted', text: `아이 나이: ${b.child_ages}` }) : null,
        b.status === 'cancel_requested' ? el('div', { class: 'reason', text: `고객 취소 사유: ${b.cancel_reason || '(적지 않음)'}` }) : null,
        el('div', { class: 'line muted small', text: `예약번호 ${b.code} · 신청 ${fmt.when(b.created_at)}` }),
        ui.cancelFor === b.id ? cancelBox(b) : actionButtons(b, ACTIONS[b.status] || []),
      ]));
    });
  }

  // ─── 다가오는 체험 (회차별 명단) ─────────────────
  function renderUpcoming(box) {
    const now = Date.now();
    const today = fmt.date(new Date().toISOString());
    const sessions = db.sessions
      .filter((s) => s.status !== 'cancelled' && inFarm(s))
      .filter((s) => { const t = new Date(s.starts_at).getTime(); return fmt.date(s.starts_at) === today || (t > now && t < now + DAYS_AHEAD * 86400000); })
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const withPeople = sessions.map((s) => ({ s, list: db.bookings.filter((b) => b.session_id === s.id && b.status !== 'cancelled') }))
      .filter((x) => x.list.length);
    const empty = sessions.length - withPeople.length;
    if (!withPeople.length) {
      box.append(el('p', { class: 'muted empty', text: `앞으로 ${DAYS_AHEAD}일 안에 예약이 들어온 체험이 없습니다.` }));
      return;
    }
    box.append(el('p', { class: 'small muted', text: `앞으로 ${DAYS_AHEAD}일 · 예약 있는 회차 ${withPeople.length}개${empty ? ` (예약 없는 회차 ${empty}개는 숨김)` : ''}` }));
    withPeople.forEach(({ s, list }) => {
      const isToday = fmt.date(s.starts_at) === today;
      const taken = list.reduce((a, b) => a + headcount(b), 0);
      const card = el('div', { class: 'sess' }, [
        el('div', { class: `sess-head${isToday ? ' today' : ''}` }, [
          el('b', { text: `${isToday ? '오늘 ' : ''}${fmt.when(s.starts_at)}` }),
          el('span', { class: 'small', text: `${productOf(s).title || ''} · ${taken}/${s.capacity}명` }),
        ]),
      ]);
      list.sort((a, b) => a.name.localeCompare(b.name, 'ko')).forEach((b) => {
        let acts = [];
        if (ACTIONS[b.status]) acts = ACTIONS[b.status];
        else if (b.status === 'confirmed' && isToday) acts = [['attended', '참석', 'btn-ok'], ['no_show', '불참', 'btn-secondary']];
        card.append(el('div', { class: 'sess-row' }, [
          el('div', { class: 'spread' }, [el('b', { text: `${b.name}님` }), statusBadge(b.status)]),
          el('div', { class: 'line muted', text: `${fmt.phone(b.phone)} · ${people(b)}` }),
          ui.cancelFor === b.id ? cancelBox(b) : (acts.length ? actionButtons(b, acts) : null),
        ]));
      });
      box.append(card);
    });
  }

  boot();
})();
