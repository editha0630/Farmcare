// 운영자 화면: 대시보드 · 예약 관리 · 현장 명단 · 농장·상품·일정 · 운영 기록 · AI 운영지원
(function () {
  const { $, el, clear, fmt, ERRORS, toast, statusBadge, headcount, safeImage, place } = window.FC;
  const api = window.FarmApi;
  const AI = window.FarmAI;

  let db = null;
  let me = null;
  const ui = { aiProduct: '', aiKind: 'notice', tab: 'dash', status: 'todo', product: '', q: '', fieldSession: '', farmSel: '', productSel: '', aiSel: null, openEvents: new Set() };

  if (window.APP_CONFIG.CUSTOMER_URL) $('customer-link').href = window.APP_CONFIG.CUSTOMER_URL;
  if (api.isDemo) {
    $('demo-banner').hidden = false;
    $('demo-login-hint').hidden = false;
    $('demo-login-hint').textContent = `데모 계정: ${window.APP_CONFIG.DEMO_OPERATOR.email} / ${window.APP_CONFIG.DEMO_OPERATOR.password}`;
    $('reset-demo').addEventListener('click', async () => {
      if (!confirm('이 브라우저의 데모 데이터를 표본 데이터로 되돌릴까요?')) return;
      api.resetDemo(); await reload(); toast('표본 데이터로 초기화했습니다.');
    });
  }

  // ─── 데이터 도우미 ───────────────────────────────
  const by = (list) => Object.fromEntries((list || []).map((x) => [x.id, x]));
  let P = {}, S = {}, F = {};
  const nowMs = () => Date.now();
  const sessionTitle = (s) => { const p = P[s.product_id]; return `${p ? p.title : '?'} · ${fmt.when(s.starts_at)}`; };
  const bookingsOf = (sid, withCancelled) => db.bookings.filter((b) => b.session_id === sid && (withCancelled || b.status !== 'cancelled'));
  const takenOf = (sid) => bookingsOf(sid).reduce((a, b) => a + headcount(b), 0);
  const parseAges = (t) => String(t || '').split(/[^0-9]+/).filter(Boolean).map(Number);
  const errMsg = (e) => (e && (ERRORS[e.code] || e.message)) || ERRORS.network;

  async function reload() {
    try {
      db = await api.loadAll();
      P = by(db.products); S = by(db.sessions); F = by(db.farms);
      $('app-error').hidden = true;
    } catch (e) {
      $('app-error').textContent = '데이터를 불러오지 못했습니다: ' + errMsg(e); $('app-error').hidden = false; return;
    }
    const todo = db.bookings.filter((b) => b.status === 'pending' || b.status === 'cancel_requested').length;
    $('cnt-bookings').hidden = !todo; $('cnt-bookings').textContent = todo;
    const drafts = db.suggestions.filter((a) => a.status === 'draft').length;
    $('cnt-ai').hidden = !drafts; $('cnt-ai').textContent = drafts;
    render();
  }

  // ─── 로그인 ──────────────────────────────────────
  async function boot() {
    me = await api.getSession();
    if (!me) { $('login').hidden = false; $('app').hidden = true; return; }
    let ok = false;
    try { ok = await api.isOperator(); } catch (e) { ok = false; }
    if (!ok) {
      $('login').hidden = false; $('app').hidden = true;
      $('login-error').textContent = '운영자로 등록되지 않은 계정입니다. operators 표에 이메일을 추가해 주세요.'; $('login-error').hidden = false;
      return;
    }
    $('login').hidden = true; $('app').hidden = false;
    $('user-email').textContent = me.email; $('logout-btn').hidden = false;
    await reload();
  }
  $('login-form').addEventListener('submit', async (e) => {
    e.preventDefault(); $('login-error').hidden = true;
    try { await api.signIn($('email').value.trim(), $('password').value); await boot(); }
    catch (err) { $('login-error').textContent = '이메일 또는 비밀번호가 맞지 않습니다.'; $('login-error').hidden = false; }
  });
  $('logout-btn').addEventListener('click', async () => { await api.signOut(); location.reload(); });

  // ─── 탭 ─────────────────────────────────────────
  document.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]'); if (!b) return;
    ui.tab = b.dataset.tab; render();
  });
  function render() {
    if (!db) return; // 데이터를 다 불러오기 전에 탭을 누르면 건너뛴다. 불러온 뒤 reload()가 다시 그린다.
    document.querySelectorAll('.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === ui.tab)));
    document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== 'tab-' + ui.tab; });
    ({ dash: renderDash, bookings: renderBookings, field: renderField, catalog: renderCatalog, reports: renderReports, ai: renderAI })[ui.tab]();
  }
  const go = (tab, patch) => { Object.assign(ui, patch || {}); ui.tab = tab; render(); window.scrollTo(0, 0); };

  // ─── 대시보드 ────────────────────────────────────
  function stat(v, l) { return el('div', { class: 'stat' }, [el('div', { class: 'v', text: v }), el('div', { class: 'l', text: l })]); }
  function bar(used, cap) {
    const pct = cap ? Math.min(100, Math.round((used / cap) * 100)) : 0;
    return el('div', { class: 'row' }, [el('div', { class: 'bar', style: 'flex:1' }, el('i', { style: `width:${pct}%` })), el('span', { class: 'small', text: `${used}/${cap}명` })]);
  }

  function renderDash() {
    const box = clear($('tab-dash'));
    const upcoming = db.sessions.filter((s) => s.status !== 'cancelled' && new Date(s.starts_at).getTime() > nowMs())
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const in14 = upcoming.filter((s) => new Date(s.starts_at).getTime() < nowMs() + 14 * 86400000);
    const pending = db.bookings.filter((b) => b.status === 'pending').length;
    const cancelReq = db.bookings.filter((b) => b.status === 'cancel_requested').length;
    const attended = db.bookings.filter((b) => b.status === 'attended');
    const revenue = db.reports.reduce((a, r) => a + (Number(r.revenue) || 0), 0);
    const live = db.bookings.filter((b) => b.status !== 'cancelled');
    const confirmedish = live.filter((b) => ['confirmed', 'attended', 'no_show'].includes(b.status)).length;

    box.append(el('div', { class: 'grid3', style: 'margin-bottom:14px' }, [
      stat(pending, '승인 대기'), stat(cancelReq, '취소 요청'), stat(in14.length, '2주 안 회차'),
      stat(`${attended.reduce((a, b) => a + headcount(b), 0)}명`, '누적 참석 인원'), stat(fmt.won(revenue), '기록된 매출'),
      stat(live.length ? `${Math.round((confirmedish / live.length) * 100)}%` : '-', '확정 전환율 (목표 50%)'),
    ]));
    if (pending || cancelReq) box.append(el('p', { class: 'notice notice-warn' }, [`처리할 예약이 ${pending + cancelReq}건 있습니다. `,
      el('button', { type: 'button', class: 'btn-ghost btn-sm', text: '예약 관리로 →', onclick: () => go('bookings', { status: 'todo' }) })]));

    const card = el('div', { class: 'card' }, [el('h2', { text: '다가오는 회차' })]);
    const rows = in14.slice(0, 12).map((s) => {
      const bs = bookingsOf(s.id);
      return el('tr', {}, [
        el('td', { text: fmt.when(s.starts_at) }), el('td', { text: (P[s.product_id] || {}).title || '' }),
        el('td', {}, bar(takenOf(s.id), s.capacity)),
        el('td', { class: 'num', text: bs.filter((b) => b.status === 'pending').length }),
        el('td', { class: 'num', text: bs.filter((b) => b.status === 'confirmed').length }),
        el('td', {}, el('button', { type: 'button', class: 'btn-ghost btn-sm', text: '명단', onclick: () => go('field', { fieldSession: s.id }) })),
      ]);
    });
    card.append(rows.length ? el('div', { class: 'table-wrap' }, el('table', {}, [
      el('thead', {}, el('tr', {}, ['일시', '체험', '예약 인원', '대기', '확정', ''].map((h, i) => el('th', { class: i === 3 || i === 4 ? 'num' : '', text: h })))),
      el('tbody', {}, rows)])) : el('p', { class: 'muted', text: '2주 안에 잡힌 회차가 없습니다.' }));
    box.append(card);

    // AI 사용 현황 (추천 요청 수, AI 초안 처리, 운영자가 고친 비율)
    const sug = db.suggestions;
    const decided = sug.filter((a) => a.status !== 'draft');
    const approved = sug.filter((a) => a.status === 'approved');
    box.append(el('div', { class: 'card' }, [
      el('h2', { text: 'AI 사용 현황' }),
      el('div', { class: 'grid3' }, [
        stat(`${db.recLogs.length}건`, '고객 체험 추천 요청'),
        stat(`${sug.length - decided.length}건`, `AI 초안 검토 대기 (승인 ${approved.length} · 반려 ${decided.length - approved.length})`),
        stat(`${approved.length ? Math.round(approved.filter((a) => a.edited).length / approved.length * 100) : 0}%`, '승인한 초안 중 고쳐서 쓴 비율'),
      ]),
      el('p', { class: 'hint', style: 'margin-top:10px', text: 'AI 초안은 운영자가 승인해야 고객에게 보입니다.' }),
    ]));
  }

  // ─── 예약 관리 ───────────────────────────────────
  const ACTIONS = {
    pending: [['confirmed', '확정', 'btn-ok'], ['cancelled', '취소', 'btn-danger']],
    confirmed: [['cancelled', '취소', 'btn-danger']],
    cancel_requested: [['cancelled', '취소 승인', 'btn-danger'], ['confirmed', '요청 반려(확정 유지)', 'btn-secondary']],
    cancelled: [['pending', '되살리기', 'btn-secondary']],
    attended: [], no_show: [],
  };

  async function changeStatus(b, to) {
    let note = '';
    if (to === 'cancelled') {
      note = prompt('취소 사유를 적어 주세요 (고객 요청, 우천 등)', b.cancel_reason || '');
      if (note === null) return;
    }
    try {
      const res = await api.setStatus(b.id, to, note);
      if (!res.ok) { toast(ERRORS[res.code] || ERRORS.invalid); return; }
      toast(`${b.name}님 예약: ${window.FC.STATUS[to].label}`);
      await reload();
    } catch (e) { toast(errMsg(e)); }
  }

  function renderBookings() {
    const box = clear($('tab-bookings'));
    const productSel = el('select', { onchange: (e) => { ui.product = e.target.value; renderBookings(); } },
      [el('option', { value: '', text: '전체 체험' })].concat(db.products.map((p) => el('option', { value: p.id, text: p.title, selected: ui.product === p.id }))));
    const statusSel = el('select', { onchange: (e) => { ui.status = e.target.value; renderBookings(); } },
      [['todo', '처리 필요 (대기·취소 요청)'], ['', '전체 상태']].concat(Object.entries(window.FC.STATUS).map(([k, v]) => [k, v.label]))
        .map(([v, t]) => el('option', { value: v, text: t, selected: ui.status === v })));
    const search = el('input', { type: 'text', placeholder: '이름·전화·예약번호', value: ui.q,
      oninput: (e) => { ui.q = e.target.value; clearTimeout(search._t); search._t = setTimeout(() => { renderBookings(); const s = document.querySelector('#tab-bookings input[type=text]'); s.focus(); s.setSelectionRange(s.value.length, s.value.length); }, 250); } });
    box.append(el('div', { class: 'row', style: 'margin-bottom:12px' }, [
      el('div', { style: 'flex:1;min-width:180px' }, productSel), el('div', { style: 'flex:1;min-width:180px' }, statusSel),
      el('div', { style: 'flex:1;min-width:160px' }, search),
      el('button', { type: 'button', class: 'btn-secondary', text: '새로고침', onclick: reload }),
    ]));

    const q = ui.q.trim().toLowerCase().replace(/-/g, '');
    const list = db.bookings.filter((b) => {
      const s = S[b.session_id];
      if (ui.product && (!s || s.product_id !== ui.product)) return false;
      if (ui.status === 'todo' && !['pending', 'cancel_requested'].includes(b.status)) return false;
      if (ui.status && ui.status !== 'todo' && b.status !== ui.status) return false;
      if (q && !(`${b.name}${b.phone}${b.code}`.toLowerCase().includes(q))) return false;
      return true;
    }).sort((a, b) => b.created_at.localeCompare(a.created_at));

    box.append(el('p', { class: 'muted small', text: `${list.length}건` }));
    if (!list.length) { box.append(el('p', { class: 'card muted', text: '해당하는 예약이 없습니다.' })); return; }

    const rows = [];
    list.forEach((b) => {
      const s = S[b.session_id];
      const acts = (ACTIONS[b.status] || []).map(([to, label, cls]) => el('button', { type: 'button', class: `${cls} btn-sm`, text: label, onclick: () => changeStatus(b, to) }));
      acts.push(el('button', { type: 'button', class: 'btn-ghost btn-sm', text: ui.openEvents.has(b.id) ? '기록 닫기' : '기록',
        onclick: () => { ui.openEvents.has(b.id) ? ui.openEvents.delete(b.id) : ui.openEvents.add(b.id); renderBookings(); } }));
      rows.push(el('tr', {}, [
        el('td', { class: 'small', text: fmt.when(b.created_at) }),
        el('td', {}, [el('b', { text: b.code })]),
        el('td', {}, [b.name, el('div', { class: 'small muted', text: fmt.phone(b.phone) })]),
        el('td', {}, [s ? (P[s.product_id] || {}).title : '?', el('div', { class: 'small muted', text: s ? fmt.when(s.starts_at) : '' })]),
        el('td', {}, [`어른 ${b.adults} · 어린이 ${b.children}${b.infants ? ` · 영유아 ${b.infants}` : ''}`,
          b.child_ages ? el('div', { class: 'small muted', text: `나이 ${b.child_ages}` }) : null]),
        el('td', { class: 'num', text: fmt.won(b.amount) }),
        el('td', {}, [statusBadge(b.status), b.cancel_reason ? el('div', { class: 'small muted', text: `사유: ${b.cancel_reason}` }) : null]),
        el('td', {}, el('div', { class: 'row' }, acts)),
      ]));
      if (ui.openEvents.has(b.id)) {
        const evs = db.events.filter((e) => e.booking_id === b.id).sort((x, y) => String(x.at).localeCompare(String(y.at)));
        rows.push(el('tr', {}, el('td', { colspan: 8 }, el('ul', { class: 'events' }, evs.map((e) => el('li', {
          text: `${fmt.when(e.at)} · ${e.actor === 'customer' ? '고객' : e.actor === 'operator' ? `운영자 ${e.actor_email}` : '시스템'} · ${e.from_status ? window.FC.STATUS[e.from_status].label + ' → ' : ''}${window.FC.STATUS[e.to_status].label}${e.note ? ` (${e.note})` : ''}` }))))));
      }
    });
    box.append(el('div', { class: 'table-wrap card', style: 'padding:0' }, el('table', {}, [
      el('thead', {}, el('tr', {}, ['신청', '예약번호', '예약자', '체험·회차', '인원', '금액', '상태', '처리'].map((h, i) => el('th', { class: i === 5 ? 'num' : '', text: h })))),
      el('tbody', {}, rows)])));
    box.append(el('p', { class: 'hint', text: '확정·취소 후 고객에게 보내는 문자는 지금은 운영자가 직접 보냅니다 (자동 발송은 다음 단계).' }));
  }

  // ─── 현장 명단 ───────────────────────────────────
  function renderField() {
    const box = clear($('tab-field'));
    const candidates = db.sessions.filter((s) => s.status !== 'cancelled' && bookingsOf(s.id, true).length)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    if (!candidates.length) { box.append(el('p', { class: 'card muted', text: '예약이 있는 회차가 없습니다.' })); return; }
    if (!ui.fieldSession || !S[ui.fieldSession]) {
      const next = candidates.find((s) => new Date(s.starts_at).getTime() > nowMs() - 6 * 3600000);
      ui.fieldSession = (next || candidates[candidates.length - 1]).id;
    }
    const s = S[ui.fieldSession];
    box.append(el('div', { class: 'row', style: 'margin-bottom:12px' }, [
      el('select', { style: 'flex:1;min-width:240px', onchange: (e) => { ui.fieldSession = e.target.value; renderField(); } },
        candidates.map((c) => el('option', { value: c.id, text: sessionTitle(c), selected: c.id === s.id }))),
      el('button', { type: 'button', class: 'btn-secondary', text: '명단 인쇄', onclick: () => window.print() }),
    ]));

    const bs = bookingsOf(s.id).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    const att = bs.filter((b) => b.status === 'attended');
    box.append(el('div', { class: 'grid3', style: 'margin-bottom:14px' }, [
      stat(`${bs.length}팀`, '예약 (취소 제외)'), stat(`${bs.reduce((a, b) => a + headcount(b), 0)}명`, `정원 ${s.capacity}명 중`),
      stat(`${att.length}팀 · ${att.reduce((a, b) => a + headcount(b), 0)}명`, '참석 체크'),
    ]));
    const rows = bs.map((b) => el('tr', {}, [
      el('td', {}, [el('b', { text: b.name }), el('div', { class: 'small muted', text: `${fmt.phone(b.phone)} · ${b.code}` })]),
      el('td', { text: `어른 ${b.adults} · 어린이 ${b.children}${b.infants ? ` · 영유아 ${b.infants}` : ''}` }),
      el('td', { text: b.child_ages || '-' }),
      el('td', {}, statusBadge(b.status)),
      el('td', {}, el('div', { class: 'row' }, [
        el('button', { type: 'button', class: 'btn-ok btn-sm', text: '참석', disabled: b.status === 'attended' || b.status === 'cancel_requested', onclick: () => changeStatus(b, 'attended') }),
        el('button', { type: 'button', class: 'btn-danger btn-sm', text: '불참', disabled: b.status === 'no_show' || b.status === 'cancel_requested', onclick: () => changeStatus(b, 'no_show') }),
      ])),
    ]));
    box.append(el('div', { class: 'table-wrap card', style: 'padding:0' }, el('table', {}, [
      el('thead', {}, el('tr', {}, ['예약자', '인원', '아이 나이', '상태', '현장 체크'].map((h) => el('th', { text: h })))),
      el('tbody', {}, rows)])));
    const pend = bs.filter((b) => b.status === 'pending').length;
    if (pend) box.append(el('p', { class: 'notice notice-warn', text: `아직 확정하지 않은 예약이 ${pend}건 있습니다.` }));
  }

  // ─── 농장·상품·일정 ──────────────────────────────
  function field(label, input, hint) {
    return el('label', { class: 'field' }, [el('span', { text: label }), input, hint ? el('p', { class: 'hint', text: hint }) : null]);
  }
  const inp = (name, value, type, extra) => el('input', { name, type: type || 'text', value: value ?? '', ...(extra || {}) });
  const sel = (name, value, options) => el('select', { name }, options.map((o) => {
    const [v, t] = Array.isArray(o) ? o : [o, o];
    return el('option', { value: v, text: t, selected: String(value) === String(v) });
  }));
  const ta = (name, value, rows) => { const t = el('textarea', { name, rows: rows || 3 }); t.value = value || ''; return t; };

  function renderCatalog() {
    const box = clear($('tab-catalog'));
    const left = el('div', {});
    left.append(el('div', { class: 'spread', style: 'margin-bottom:8px' }, [el('h2', { text: '농장과 체험' }),
      el('button', { type: 'button', class: 'btn-secondary btn-sm', text: '+ 농장', onclick: () => { ui.farmSel = 'new'; ui.productSel = ''; renderCatalog(); } })]));
    db.farms.forEach((f) => {
      left.append(el('button', { type: 'button', class: 'list-btn', 'aria-current': String(ui.farmSel === f.id && !ui.productSel),
        onclick: () => { ui.farmSel = f.id; ui.productSel = ''; renderCatalog(); } },
        [el('b', { text: f.name }), el('div', { class: 'small muted', text: `${f.region} · ${f.farm_type}${f.active ? '' : ' · 비활성'}` })]));
      db.products.filter((p) => p.farm_id === f.id).forEach((p) => {
        left.append(el('button', { type: 'button', class: 'list-btn', style: 'margin-left:16px;width:calc(100% - 16px)', 'aria-current': String(ui.productSel === p.id),
          onclick: () => { ui.productSel = p.id; ui.farmSel = f.id; renderCatalog(); } },
          [p.title, ' ', el('span', { class: `badge ${p.status === 'open' ? 'badge-ok' : p.status === 'closed' ? 'badge-muted' : 'badge-warn'}`, text: { open: '판매 중', closed: '시즌 종료', draft: '준비 중' }[p.status] })]));
      });
      left.append(el('button', { type: 'button', class: 'btn-ghost btn-sm', style: 'margin:0 0 10px 16px', text: '+ 이 농장에 체험 추가',
        onclick: () => { ui.farmSel = f.id; ui.productSel = 'new'; renderCatalog(); } }));
    });

    const right = el('div', {});
    if (ui.productSel) right.append(productEditor(ui.productSel === 'new' ? { farm_id: ui.farmSel, status: 'draft', duration_min: 90, price_adult: 20000, price_child: 18000, infant_free_months: 24, min_child_age: 0, interests: [], program: [], kind: '수확체험' } : P[ui.productSel]));
    else if (ui.farmSel) right.append(farmEditor(ui.farmSel === 'new' ? { farm_type: '전통 농가', active: true } : F[ui.farmSel]));
    else right.append(el('div', { class: 'card muted', text: '왼쪽에서 농장이나 체험을 고르세요. 체험을 고르면 회차(일정)도 여기서 관리합니다.' }));
    box.append(el('div', { class: 'split' }, [left, right]));
  }

  // 사진 목록 입력: 한 줄에 "주소|설명"
  const photosToText = (list) => (Array.isArray(list) ? list : []).map((x) => `${x.src}${x.caption ? `|${x.caption}` : ''}`).join('\n');
  function parsePhotos(text) {
    const photos = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean)
      .map((l) => { const [src, ...c] = l.split('|'); return { src: src.trim(), caption: c.join('|').trim() }; });
    const bad = photos.find((x) => !safeImage(x.src));
    return { photos, error: bad ? `사진 주소를 확인해 주세요: ${bad.src} (images/ 파일 또는 https 주소)` : '' };
  }

  function farmEditor(f) {
    const form = el('form', { class: 'card' }, [
      el('h2', { text: f.id ? '농장 정보' : '새 농장' }),
      field('농장 이름', inp('name', f.name)),
      el('div', { class: 'grid2' }, [field('지역', inp('region', f.region)), field('유형', sel('farm_type', f.farm_type, ['스마트팜', '전통 농가', '주말농장']))]),
      field('호스트', inp('host_name', f.host_name), '예: 농가 부모님, 청년 농부'),
      field('호스트 소개', ta('host_intro', f.host_intro, 2), '고객 화면 "농장과 호스트"에 보입니다'),
      field('호스트 사진', inp('host_photo', f.host_photo, 'text', { placeholder: 'images/host-○○.jpg' }), '본인 동의를 받은 사진만 넣어 주세요. 비우면 이름 첫 글자로 보입니다'),
      field('소개', ta('intro', f.intro)),
      field('시설', inp('facilities', f.facilities), '주차·화장실 등'),
      field('시설 사진', ta('photos', photosToText(f.photos), 3), '한 줄에 하나씩 "사진 주소|설명" (최대 4장). 예: images/farm-greenhouse-exterior.jpg|온실 외관'),
      field('안전 수칙', ta('safety_notes', f.safety_notes), '쉼표로 나누면 고객 화면에 항목으로 보입니다'),
      field('주소', inp('address', f.address, 'text', { placeholder: '예: 경기도 용인시 처인구 ○○로 123' }), '고객이 "네이버지도에서 보기"를 누르면 이 주소로 검색합니다'),
      el('div', { class: 'grid2' }, [
        field('위도', inp('lat', f.lat, 'number', { step: 'any', min: -90, max: 90, placeholder: '예: 37.2411' })),
        field('경도', inp('lng', f.lng, 'number', { step: 'any', min: -180, max: 180, placeholder: '예: 127.1776' }))]),
      el('p', { class: 'hint', style: 'margin:-8px 0 14px' }, ['좌표를 넣으면 고객 화면에 지도와 카카오맵 길찾기가 나옵니다. 비우면 주소와 버튼만 보입니다. ',
        (() => { const pl = place(f); return pl.osm ? el('a', { href: pl.osm, target: '_blank', rel: 'noopener', text: '저장된 위치 지도에서 확인' }) : null; })()]),
      el('label', { class: 'check field' }, [el('input', { type: 'checkbox', name: 'active', checked: f.active !== false }), '고객 화면에 보이기']),
      el('button', { type: 'submit', class: 'btn-primary', text: '저장' }),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const num = (k) => { const v = String(fd.get(k) || '').trim(); return v === '' ? null : Number(v); };
      const row = { ...(f.id ? { id: f.id } : {}), name: fd.get('name').trim(), region: fd.get('region').trim(), farm_type: fd.get('farm_type'),
        host_name: fd.get('host_name').trim(), intro: fd.get('intro').trim(), facilities: fd.get('facilities').trim(),
        safety_notes: fd.get('safety_notes').trim(), address: fd.get('address').trim(), lat: num('lat'), lng: num('lng'),
        host_intro: fd.get('host_intro').trim(), host_photo: fd.get('host_photo').trim(),
        active: fd.get('active') === 'on' };
      if (!row.name) return toast('농장 이름을 적어 주세요.');
      if (row.host_photo && !safeImage(row.host_photo)) return toast(`호스트 사진 주소를 확인해 주세요: ${row.host_photo} (images/ 파일 또는 https 주소)`);
      const ph = parsePhotos(fd.get('photos'));
      if (ph.error) return toast(ph.error);
      row.photos = ph.photos;
      if ((row.lat === null) !== (row.lng === null)) return toast('위도와 경도를 둘 다 넣거나 둘 다 비워 주세요.');
      if (row.lat !== null && !(Math.abs(row.lat) <= 90 && Math.abs(row.lng) <= 180)) return toast('위도·경도 숫자를 확인해 주세요.');
      try { const saved = await api.saveFarm(row); ui.farmSel = saved.id; toast('저장했습니다.'); await reload(); } catch (err) { toast(errMsg(err)); }
    });
    return form;
  }

  function productEditor(p) {
    const programText = (p.program || []).map((s) => `${s.min}|${s.title}${s.desc ? `|${s.desc}` : ''}`).join('\n');
    const photosText = photosToText(p.photos);
    const form = el('form', { class: 'card' }, [
      el('h2', { text: p.id ? '체험 정보' : '새 체험' }),
      field('농장', sel('farm_id', p.farm_id, db.farms.map((f) => [f.id, f.name]))),
      field('체험 이름', inp('title', p.title)),
      el('div', { class: 'grid3' }, [field('작물', inp('crop', p.crop)), field('유형', sel('kind', p.kind, ['수확체험', '일손돕기', '주말농장'])),
        field('판매 상태', sel('status', p.status, [['draft', '준비 중'], ['open', '판매 중'], ['closed', '시즌 종료']]))]),
      el('div', { class: 'grid3' }, [field('시즌 시작', inp('season_start', p.season_start, 'date')), field('시즌 끝', inp('season_end', p.season_end, 'date')),
        field('소요 시간(분)', inp('duration_min', p.duration_min, 'number', { min: 10, max: 600 }))]),
      el('div', { class: 'grid3' }, [field('어른 1인', inp('price_adult', p.price_adult, 'number', { min: 0, step: 1000 })),
        field('어린이 1인', inp('price_child', p.price_child, 'number', { min: 0, step: 1000 })),
        field('최소 나이(만)', inp('min_child_age', p.min_child_age, 'number', { min: 0, max: 18 }))]),
      field('가져가는 것', inp('harvest_amount', p.harvest_amount), '예: 딸기 500g, 단감 1박스'),
      field('관심 태그', inp('interests', (p.interests || []).join(', ')), 'AI 추천에 쓰입니다. 수확, 스마트팜, 농촌 이야기, 일손 돕기, 요리, 자연 중에서'),
      field('설명', ta('description', p.description)),
      field('프로그램', ta('program', programText, 5), '한 줄에 하나씩 "분|순서 이름|한 줄 설명" (설명은 빼도 됨. 예: 10|도착·안전교육|장갑과 바구니를 나눠 드려요). 고객 화면에 표로 보입니다'),
      field('사진', ta('photos', photosText, 3), '한 줄에 하나씩 "사진 주소|설명", 첫 줄이 대표 사진 (최대 3장 표시). images/ 폴더 파일(예: images/berry-basket.jpg|수확한 딸기) 또는 https 주소. 남의 사진을 쓰면 credits.html 에 출처를 적어 주세요'),
      el('p', { class: 'hint', text: '24개월 미만은 무료로 받고, 정원 계산에서도 빠집니다.' }),
      el('button', { type: 'submit', class: 'btn-primary', text: '저장' }),
    ]);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(form);
      const program = String(fd.get('program')).split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
        const [m, t, ...d] = l.split('|');
        const step = { min: Number(m) || 0, title: (t || '').trim() || l };
        const desc = d.join('|').trim();
        return desc ? { ...step, desc } : step;
      });
      const { photos, error: photoError } = parsePhotos(fd.get('photos'));
      if (photoError) return toast(photoError);
      const row = { ...(p.id ? { id: p.id } : {}), farm_id: fd.get('farm_id'), title: fd.get('title').trim(), crop: fd.get('crop').trim(),
        kind: fd.get('kind'), status: fd.get('status'), season_start: fd.get('season_start') || null, season_end: fd.get('season_end') || null,
        duration_min: Number(fd.get('duration_min')) || 90, price_adult: Number(fd.get('price_adult')) || 0, price_child: Number(fd.get('price_child')) || 0,
        min_child_age: Number(fd.get('min_child_age')) || 0, infant_free_months: 24, harvest_amount: fd.get('harvest_amount').trim(),
        interests: String(fd.get('interests')).split(',').map((x) => x.trim()).filter(Boolean),
        description: fd.get('description').trim(), program, photos };
      if (!row.title) return toast('체험 이름을 적어 주세요.');
      try { const saved = await api.saveProduct(row); ui.productSel = saved.id; toast('저장했습니다.'); await reload(); } catch (err) { toast(errMsg(err)); }
    });
    const wrap = el('div', {}, form);
    if (p.id) wrap.append(sessionsEditor(p));
    return wrap;
  }

  function sessionsEditor(p) {
    const card = el('div', { class: 'card' }, [el('h2', { text: '회차' })]);
    const list = db.sessions.filter((s) => s.product_id === p.id).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const rows = list.map((s) => {
      const statusSel = sel('status', s.status, [['open', '모집 중'], ['closed', '마감'], ['cancelled', '취소']]);
      statusSel.addEventListener('change', async () => {
        if (statusSel.value === 'cancelled' && bookingsOf(s.id).length && !confirm('예약이 있는 회차입니다. 회차를 취소해도 예약은 따로 취소해야 합니다. 계속할까요?')) { statusSel.value = s.status; return; }
        try { await api.saveSession({ ...s, status: statusSel.value }); toast('회차 상태를 바꿨습니다.'); await reload(); } catch (err) { toast(errMsg(err)); }
      });
      const past = new Date(s.starts_at).getTime() < nowMs();
      return el('tr', { style: past ? 'opacity:.6' : '' }, [el('td', { text: fmt.when(s.starts_at) }), el('td', {}, bar(takenOf(s.id), s.capacity)),
        el('td', { text: bookingsOf(s.id).length + '팀' }), el('td', {}, statusSel)]);
    });
    card.append(rows.length ? el('div', { class: 'table-wrap' }, el('table', {}, [
      el('thead', {}, el('tr', {}, ['일시', '예약 인원/정원', '예약', '상태'].map((h) => el('th', { text: h })))), el('tbody', {}, rows)]))
      : el('p', { class: 'muted', text: '아직 회차가 없습니다.' }));

    const add = el('form', { class: 'row', style: 'margin-top:14px;align-items:flex-end' }, [
      el('div', {}, field('시작 날짜', inp('from', '', 'date'))), el('div', {}, field('끝 날짜 (비우면 하루)', inp('to', '', 'date'))),
      el('div', {}, field('시간', inp('time', '10:00', 'time'))), el('div', { style: 'width:90px' }, field('정원', inp('capacity', 12, 'number', { min: 1, max: 200 }))),
      el('label', { class: 'check field' }, [el('input', { type: 'checkbox', name: 'weekendOnly', checked: true }), '토·일만']),
      el('div', { class: 'field' }, el('button', { type: 'submit', class: 'btn-secondary', text: '회차 추가' })),
    ]);
    add.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(add);
      const from = fd.get('from'); const to = fd.get('to') || from; const time = fd.get('time') || '10:00';
      if (!from) return toast('시작 날짜를 골라 주세요.');
      const days = [];
      for (let d = new Date(from + 'T00:00:00'); d <= new Date(to + 'T00:00:00'); d.setDate(d.getDate() + 1)) {
        if (fd.get('weekendOnly') === 'on' && from !== to && ![0, 6].includes(d.getDay())) continue;
        const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), dd = String(d.getDate()).padStart(2, '0');
        days.push(new Date(`${y}-${m}-${dd}T${time}:00+09:00`).toISOString());
      }
      if (!days.length) return toast('추가할 날짜가 없습니다.');
      if (days.length > 40 && !confirm(`${days.length}개 회차를 추가할까요?`)) return;
      try {
        for (const iso of days) await api.saveSession({ product_id: p.id, starts_at: iso, capacity: Number(fd.get('capacity')) || 12, status: 'open' });
        toast(`회차 ${days.length}개를 추가했습니다.`); await reload();
      } catch (err) { toast(errMsg(err)); }
    });
    card.append(add, el('p', { class: 'hint', text: '정원은 어른+어린이 인원 기준입니다. 고객 신청은 체험 하루 전에 자동 마감됩니다.' }));
    return card;
  }

  // ─── 운영 기록 ───────────────────────────────────
  function renderReports() {
    const box = clear($('tab-reports'));
    const R = Object.fromEntries(db.reports.map((r) => [r.session_id, r]));
    const list = db.sessions.filter((s) => s.status !== 'cancelled' && (new Date(s.starts_at).getTime() < nowMs() || R[s.id])
      && bookingsOf(s.id, true).length).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
    box.append(el('p', { class: 'muted', text: '지난 회차의 결과를 남깁니다. 매출은 참석 처리된 예약 금액을 먼저 채워 두니, 실제 입금액과 다르면 고쳐 주세요.' }));
    if (!list.length) { box.append(el('p', { class: 'card muted', text: '아직 지난 회차가 없습니다.' })); return; }
    let tRev = 0, tCost = 0, tPeople = 0, tNoShow = 0;
    const rows = list.map((s) => {
      const bs = bookingsOf(s.id);
      const att = bs.filter((b) => b.status === 'attended');
      const people = att.reduce((a, b) => a + headcount(b), 0);
      const noShow = bs.filter((b) => b.status === 'no_show').length;
      const r = R[s.id] || {};
      const autoRev = att.reduce((a, b) => a + (b.amount || 0), 0);
      const rev = inp('revenue', r.revenue ?? autoRev, 'number', { min: 0, step: 1000, style: 'width:110px' });
      const cost = inp('cost', r.cost ?? 0, 'number', { min: 0, step: 1000, style: 'width:100px' });
      const burden = sel('burden', r.burden ?? '', [['', '-'], ['1', '1 가벼움'], ['2', '2'], ['3', '3 보통'], ['4', '4'], ['5', '5 무거움']]);
      const notes = inp('notes', r.notes || '', 'text', { placeholder: '현장에서 배운 점', style: 'min-width:200px' });
      const save = el('button', { type: 'button', class: 'btn-secondary btn-sm', text: r.session_id ? '수정' : '저장', onclick: async () => {
        try {
          await api.saveReport({ session_id: s.id, revenue: Number(rev.value) || 0, cost: Number(cost.value) || 0,
            burden: burden.value ? Number(burden.value) : null, notes: notes.value.trim(), updated_by: me ? me.email : '' });
          toast('운영 기록을 저장했습니다.'); await reload();
        } catch (err) { toast(errMsg(err)); }
      } });
      if (r.session_id) { tRev += Number(r.revenue) || 0; tCost += Number(r.cost) || 0; }
      tPeople += people; tNoShow += noShow;
      return el('tr', {}, [el('td', {}, [fmt.when(s.starts_at), el('div', { class: 'small muted', text: (P[s.product_id] || {}).title })]),
        el('td', { class: 'num', text: `${att.length}팀 ${people}명` }), el('td', { class: 'num', text: noShow }),
        el('td', {}, rev), el('td', {}, cost), el('td', {}, burden), el('td', {}, notes), el('td', {}, save)]);
    });
    box.append(el('div', { class: 'grid3', style: 'margin-bottom:14px' }, [
      stat(`${tPeople}명`, '참석 인원'), stat(tNoShow + '팀', '불참'), stat(fmt.won(tRev - tCost), `저장된 기록 기준 이익 (매출 ${fmt.won(tRev)} − 비용 ${fmt.won(tCost)})`)]));
    box.append(el('div', { class: 'table-wrap card', style: 'padding:0' }, el('table', {}, [
      el('thead', {}, el('tr', {}, ['회차', '참석', '불참', '매출', '비용', '농가 부담', '메모', ''].map((h, i) => el('th', { class: i === 1 || i === 2 ? 'num' : '', text: h })))),
      el('tbody', {}, rows)])));
  }

  // ─── AI 운영지원 (AI 초안 → 운영자 승인) ──────────
  const KIND = { program: '프로그램 제안', notice: '방문 전 안내문', checklist: '준비 체크리스트' };

  function checklistCtx(s) {
    const bs = bookingsOf(s.id);
    const ages = bs.flatMap((b) => parseAges(b.child_ages));
    return { when: fmt.when(s.starts_at), teams: bs.length, people: bs.reduce((a, b) => a + headcount(b), 0),
      children: bs.reduce((a, b) => a + b.children, 0), infants: bs.reduce((a, b) => a + (b.infants || 0), 0), ages, session_id: s.id };
  }

  function renderAI() {
    const box = clear($('tab-ai'));
    const products = db.products;
    if (!P[ui.aiProduct]) ui.aiProduct = (products.find((p) => p.status === 'open') || products[0] || {}).id;
    const prodSel = sel('product', ui.aiProduct, products.map((p) => [p.id, p.title]));
    const kindSel = sel('kind', ui.aiKind, Object.entries(KIND));
    const sessSel = el('select', { name: 'session' });
    const sessField = field('회차 (체크리스트용)', sessSel, '이 회차의 예약 인원으로 물품 수량을 계산합니다');
    const syncSessions = () => {
      clear(sessSel);
      db.sessions.filter((s) => s.product_id === prodSel.value && s.status !== 'cancelled' && new Date(s.starts_at).getTime() > nowMs() - 86400000)
        .sort((a, b) => a.starts_at.localeCompare(b.starts_at)).slice(0, 20)
        .forEach((s) => sessSel.append(el('option', { value: s.id, text: `${fmt.when(s.starts_at)} · ${bookingsOf(s.id).length}팀` })));
      sessField.hidden = kindSel.value !== 'checklist';
    };
    prodSel.addEventListener('change', () => { ui.aiProduct = prodSel.value; syncSessions(); });
    kindSel.addEventListener('change', () => { ui.aiKind = kindSel.value; syncSessions(); });
    const gen = el('form', { class: 'card' }, [
      el('h2', { text: 'AI 초안 만들기' }),
      el('div', { class: 'grid2' }, [field('체험', prodSel), field('종류', kindSel)]), sessField,
      el('button', { type: 'submit', class: 'btn-primary', text: 'AI 초안 만들기' }),
      el('p', { class: 'hint', text: `AI는 등록된 상품·농장·예약 정보만으로 초안을 씁니다. 운영자가 승인하기 전에는 고객에게 보이지 않습니다. (엔진: ${window.APP_CONFIG.AI_ENDPOINT ? '외부 AI 서버' : AI.ENGINE})` }),
    ]);
    syncSessions();
    gen.addEventListener('submit', async (e) => {
      e.preventDefault();
      const p = P[prodSel.value]; const f = F[p.farm_id]; const kind = kindSel.value;
      let ctx = {};
      if (kind === 'checklist') { const s = S[sessSel.value]; if (!s) return toast('회차를 골라 주세요.'); ctx = checklistCtx(s); }
      const d = await AI.draft(kind, p, f, ctx);
      try {
        const row = await api.createSuggestion({ kind, product_id: p.id, engine: d.engine, input: { product: p.title, ...ctx }, draft: d.text, created_by: me ? me.email : '' });
        ui.aiSel = row.id; await reload(); toast('초안을 만들었습니다. 검토 후 승인해 주세요.');
      } catch (err) { toast(errMsg(err)); }
    });

    const left = el('div', {}, [gen]);
    const hist = el('div', { class: 'card' }, [el('h2', { text: '초안 기록' })]);
    const sug = [...db.suggestions].sort((a, b) => (a.status === 'draft' ? 0 : 1) - (b.status === 'draft' ? 0 : 1) || b.created_at.localeCompare(a.created_at));
    if (!sug.length) hist.append(el('p', { class: 'muted', text: '아직 초안이 없습니다.' }));
    sug.forEach((a) => {
      const badge = a.status === 'draft' ? el('span', { class: 'badge badge-warn', text: '검토 대기' })
        : a.status === 'approved' ? el('span', { class: 'badge badge-ok', text: a.edited ? '수정 후 승인' : '그대로 승인' })
        : el('span', { class: 'badge badge-muted', text: '반려' });
      hist.append(el('button', { type: 'button', class: 'list-btn', 'aria-current': String(ui.aiSel === a.id), onclick: () => { ui.aiSel = a.id; renderAI(); } },
        [el('div', { class: 'spread' }, [el('b', { text: KIND[a.kind] }), badge]),
          el('div', { class: 'small muted', text: `${(P[a.product_id] || {}).title || ''} · ${fmt.when(a.created_at)}` })]));
    });
    left.append(hist);

    const right = el('div', {});
    const a = db.suggestions.find((x) => x.id === ui.aiSel);
    if (!a) right.append(el('div', { class: 'card muted', text: '초안을 만들거나 기록에서 하나를 고르세요.' }));
    else {
      const text = el('textarea', { rows: 18 }); text.value = a.status === 'approved' ? a.final_text : a.draft;
      text.disabled = a.status !== 'draft';
      const card = el('div', { class: 'card' }, [
        el('h2', { text: `${KIND[a.kind]} · ${(P[a.product_id] || {}).title || ''}` }),
        el('p', { class: 'small muted', text: `엔진 ${a.engine} · 만든 사람 ${a.created_by || '-'} · ${fmt.when(a.created_at)}` }), text]);
      if (a.status === 'draft') {
        const decide = async (status) => {
          if (status === 'approved' && !text.value.trim()) return toast('내용이 비어 있습니다.');
          try { await api.decideSuggestion(a.id, status, text.value, me ? me.email : ''); toast(status === 'approved' ? '승인했습니다.' : '반려했습니다.'); await reload(); }
          catch (err) { toast(errMsg(err)); }
        };
        card.append(el('p', { class: 'hint', text: a.kind === 'notice' ? '승인하면 이 체험을 예약한 고객의 예약 조회 화면에 "방문 전 안내"로 보입니다.' : '승인한 내용은 운영 자료로 남습니다. 고친 내용은 AI 원문과 함께 기록됩니다.' }),
          el('div', { class: 'row', style: 'margin-top:10px' }, [
            el('button', { type: 'button', class: 'btn-ok', text: '승인', onclick: () => decide('approved') }),
            el('button', { type: 'button', class: 'btn-danger', text: '반려', onclick: () => decide('rejected') })]));
      } else {
        card.append(el('p', { class: 'hint', text: `${a.status === 'approved' ? '승인' : '반려'}: ${a.decided_by || '-'} · ${a.decided_at ? fmt.when(a.decided_at) : ''}` }));
        if (a.status === 'approved' && a.edited) {
          const det = el('details', {}, [el('summary', { class: 'small', text: 'AI 원문 보기' }), el('pre', { class: 'notice-text small', text: a.draft })]);
          card.append(det);
        }
      }
      right.append(card);
    }
    box.append(el('div', { class: 'split' }, [left, right]));
  }

  boot();
})();
