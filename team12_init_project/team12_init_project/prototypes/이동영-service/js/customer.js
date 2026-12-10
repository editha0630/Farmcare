// 고객 화면: 체험 찾기(AI 추천) → 상품 상세 → 예약 신청 → 완료 → 예약 조회·취소 요청
(function () {
  const { $, el, clear, fmt, ERRORS, toast, statusBadge, normalizePhone, safeImage, place } = window.FC;
  const api = window.FarmApi;
  const cfg = window.APP_CONFIG;

  let catalog = [];
  let current = null;          // 보고 있는 상품
  let selectedSession = null;
  let lastDone = null;

  if (api.isDemo) $('demo-banner').hidden = false;

  // ─── 공통 입력 도구 ───────────────────────────────
  function setupStepper(root, min, max, onChange) {
    const out = root.querySelector('output');
    const [minus, plus] = root.querySelectorAll('button');
    const get = () => Number(out.textContent);
    const set = (v) => { out.textContent = String(Math.max(min, Math.min(max, v))); onChange && onChange(); };
    minus.addEventListener('click', () => set(get() - 1));
    plus.addEventListener('click', () => set(get() + 1));
    return { get, set };
  }
  function setupChips(root, multi) {
    root.addEventListener('click', (e) => {
      const b = e.target.closest('.chip'); if (!b) return;
      if (!multi) root.querySelectorAll('.chip').forEach((c) => c.setAttribute('aria-pressed', 'false'));
      b.setAttribute('aria-pressed', multi && b.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    });
    return () => [...root.querySelectorAll('.chip[aria-pressed=true]')].map((c) => c.dataset.v);
  }
  const parseAges = (t) => String(t || '').split(/[^0-9]+/).filter(Boolean).map(Number).filter((n) => n >= 0 && n <= 18);

  // ─── 라우팅 ──────────────────────────────────────
  const views = ['home', 'list', 'product', 'done', 'my'];
  function show(name) {
    views.forEach((v) => { $('view-' + v).hidden = v !== name; });
    const nav = name === 'home' || name === 'my' ? name : 'list';
    document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === nav));
    window.scrollTo(0, 0);
  }
  async function route() {
    const h = location.hash || '#/';
    if (h.startsWith('#/p/')) {
      if (!catalog.length) await loadCatalog();
      openProduct(h.slice(4));
    } else if (h === '#/done' && lastDone) show('done');
    else if (h === '#/my') show('my');
    else if (h === '#/list') show('list');
    else if (h === '#/rec') { show('list'); $('rec-form').scrollIntoView({ block: 'start' }); }
    else show('home');
  }
  $('foot-phone').textContent = cfg.CONTACT_PHONE;
  window.addEventListener('hashchange', route);

  // ─── 체험 목록 ───────────────────────────────────
  async function loadCatalog() {
    try {
      catalog = await api.listCatalog();
      $('catalog-error').hidden = true;
    } catch (e) {
      $('catalog-error').textContent = '체험 목록을 불러오지 못했습니다. 잠시 후 새로고침해 주세요.';
      $('catalog-error').hidden = false;
      catalog = [];
    }
    renderCatalog();
  }

  const photoList = (list) => (Array.isArray(list) ? list : [])
    .map((x) => ({ src: safeImage(x && x.src), caption: String((x && x.caption) || '') })).filter((x) => x.src);
  const photosOf = (p) => photoList(p.photos);
  const photoNote = () => el('p', { class: 'hint photo-note' }, ['예시 사진 · ', el('a', { href: 'credits.html', text: '사진 출처' })]);

  function productCard(p) {
    const open = p.status === 'open';
    const next = p.sessions && p.sessions[0];
    const cover = photosOf(p)[0];
    return el('a', { class: 'card product' + (open ? '' : ' closed'), href: '#/p/' + p.id }, [
      cover ? el('img', { class: 'thumb', src: cover.src, alt: cover.caption || p.title, loading: 'lazy' }) : null,
      el('div', { class: 'meta' }, [`${p.farm.region} · ${p.farm.farm_type}`, p.kind !== '수확체험' ? ` · ${p.kind}` : '']),
      el('h3', { text: p.title }),
      el('p', { class: 'small muted', text: p.description }),
      el('div', { class: 'spread' }, [
        el('span', { class: 'price', text: p.price_adult ? `어른 ${fmt.won(p.price_adult)}` : '가격 문의' }),
        open
          ? (next ? el('span', { class: 'badge badge-ok', text: `${fmt.day(next.starts_at)}부터 예약 가능` }) : el('span', { class: 'badge badge-muted', text: '회차 준비 중' }))
          : el('span', { class: 'badge badge-muted', text: '시즌 종료' }),
      ]),
    ]);
  }

  function renderCatalog() {
    const box = clear($('catalog'));
    const sorted = [...catalog].sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1));
    if (!sorted.length) box.append(el('p', { class: 'muted', text: '지금 열린 체험이 없습니다.' }));
    sorted.forEach((p) => box.append(productCard(p)));
    renderHome();
  }

  // 홈: 가장 빨리 갈 수 있는 판매 중 체험 3개
  function renderHome() {
    const box = clear($('home-featured'));
    const soon = catalog.filter((p) => p.status === 'open' && p.sessions && p.sessions.length)
      .sort((a, b) => a.sessions[0].starts_at.localeCompare(b.sessions[0].starts_at)).slice(0, 3);
    if (!soon.length) box.append(el('p', { class: 'card muted', text: '지금 예약할 수 있는 체험을 준비하고 있어요.' }));
    soon.forEach((p) => box.append(productCard(p)));
  }

  // ─── AI 추천 ─────────────────────────────────────
  const recWindow = setupChips($('rec-window'), false);
  const recInterests = setupChips($('rec-interests'), true);
  const recAdults = setupStepper(document.querySelector('#rec-form [data-name=adults]'), 1, 10);
  const recChildren = setupStepper(document.querySelector('#rec-form [data-name=children]'), 0, 8);

  $('rec-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const box = clear($('rec-result'));
    box.append(el('p', { class: 'muted small', text: '실제 열린 회차를 살펴보는 중...' }));
    if (!catalog.length) await loadCatalog();
    const ages = parseAges($('rec-ages').value);
    const input = {
      window: recWindow()[0] || 'any', adults: recAdults.get(), children: recChildren.get(),
      childAges: ages, interests: recInterests(), budget: Number($('rec-budget').value) || 0,
    };
    const res = await window.FarmAI.recommend(catalog, input);
    clear(box);
    if (!res.items.length) {
      box.append(el('p', { class: 'notice notice-warn', text: '조건에 맞는 열린 회차가 없어요. 기간을 넓히거나 인원을 바꿔 보세요.' }));
    }
    res.items.forEach((it, i) => {
      box.append(el('div', { class: 'rec-item' }, [
        el('div', { class: 'rec-head' }, [el('h3', {}, [el('span', { class: 'rank', text: `${i + 1}` }), it.product.title]),
          el('span', { class: 'small muted', text: it.product.farm.region })]),
        el('ol', {}, it.reasons.map((r) => el('li', { text: r }))),
        el('a', { class: 'btn-secondary btn-sm', href: '#/p/' + it.product.id, text: '이 체험 보기' }),
      ]));
    });
    res.notes.forEach((n) => box.append(el('p', { class: 'hint', text: n })));
    box.append(el('p', { class: 'hint', text: `추천은 지금 등록된 체험과 남은 자리만 보고 정했어요. 날씨·작황 예측은 하지 않아요. (엔진: ${res.engine})` }));
    api.logRecommendation(input, res.items.map((it, i) => ({ rank: i + 1, product_id: it.product.id, score: it.score })));
  });

  // ─── 상품 상세 ───────────────────────────────────
  // 사진: 1장이면 크게, 2~3장이면 대표 사진 + 작은 사진
  function gallery(p) {
    const photos = photosOf(p).slice(0, 3);
    if (!photos.length) return null;
    return el('div', { class: `gallery g${photos.length}` }, photos.map((x, i) => el('figure', { class: i === 0 ? 'main' : '' }, [
      el('img', { src: x.src, alt: x.caption || p.title, loading: i ? 'lazy' : null }),
      x.caption ? el('figcaption', { text: x.caption }) : null,
    ])));
  }

  // 프로그램 표: 순서 · 시간대(시작 후 몇 분) · 내용(+한 줄 설명)
  function programTable(p) {
    if (!p.program || !p.program.length) return null;
    let t = 0;
    const rows = p.program.map((s, i) => {
      const from = t; t += Number(s.min) || 0;
      return el('tr', {}, [
        el('td', { class: 'n' }, el('span', { class: 'num', text: String(i + 1) })),
        el('td', { class: 't', text: `${from} ~ ${t}분` }),
        el('td', {}, [String(s.title || ''), s.desc ? el('div', { class: 'd', text: s.desc }) : null]),
      ]);
    });
    return el('div', { class: 'card' }, [
      el('h2', { text: '프로그램' }),
      el('div', { class: 'table-wrap' }, el('table', { class: 'program' }, [
        el('thead', {}, el('tr', {}, [el('th', { 'aria-label': '순서' }), el('th', { text: '시간' }), el('th', { text: '내용' })])),
        el('tbody', {}, rows),
        el('tfoot', {}, el('tr', {}, [el('td'), el('td', { class: 't', text: `총 ${t}분` }),
          el('td', { text: `어른 ${fmt.won(p.price_adult)} · 어린이 ${fmt.won(p.price_child)} · 24개월 미만 무료` })])),
      ])),
    ]);
  }

  // 농장과 호스트: 호스트(사진 없으면 이름 첫 글자) + 시설 사진
  function farmCard(f) {
    const host = String(f.host_name || '').trim();
    const intro = String(f.host_intro || '').trim();
    const photos = photoList(f.photos).slice(0, 4);
    if (!host && !intro && !photos.length) return null;
    const hostPhoto = safeImage(f.host_photo);
    return el('div', { class: 'card' }, [
      el('h2', { text: '농장과 호스트' }),
      host || intro ? el('div', { class: 'host' }, [
        hostPhoto ? el('img', { class: 'avatar', src: hostPhoto, alt: `${host || '호스트'} 사진` })
          : el('div', { class: 'avatar initial', 'aria-hidden': 'true', text: (host || f.name || '농').slice(0, 1) }),
        el('div', {}, [
          el('b', { text: host ? `호스트 · ${host}` : '호스트' }),
          el('div', { class: 'small muted', text: f.name }),
          intro ? el('p', { class: 'host-intro', text: intro }) : null,
        ]),
      ]) : null,
      photos.length ? el('div', { class: 'facility' }, photos.map((x) => el('figure', {}, [
        el('img', { src: x.src, alt: x.caption || '시설 사진', loading: 'lazy' }),
        x.caption ? el('figcaption', { text: x.caption }) : null,
      ]))) : null,
      photos.length ? photoNote() : null,
    ]);
  }

  // 오시는 길: 좌표가 있으면 지도, 주소가 있으면 주소와 길찾기 버튼
  function placeCard(f) {
    const pl = place(f);
    if (!pl.map && !pl.address) return null;
    return el('div', { class: 'card' }, [
      el('h2', { text: '오시는 길' }),
      pl.map ? el('iframe', { class: 'map', src: pl.map, title: `${f.name} 위치 지도`, loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin' }) : null,
      pl.address ? el('p', { class: 'addr', text: pl.address }) : null,
      el('div', { class: 'row map-btns' }, [
        pl.kakao ? el('a', { class: 'btn-map kakao', href: pl.kakao, target: '_blank', rel: 'noopener', text: '카카오맵 길찾기' }) : null,
        pl.naver ? el('a', { class: 'btn-map naver', href: pl.naver, target: '_blank', rel: 'noopener', text: '네이버지도에서 보기' }) : null,
      ]),
      pl.map ? el('p', { class: 'hint', text: '지도 © OpenStreetMap 기여자' }) : null,
    ]);
  }

  function openProduct(id) {
    const p = catalog.find((x) => x.id === id);
    if (!p) { toast('체험을 찾을 수 없습니다.'); location.hash = '#/list'; return; }
    current = p; selectedSession = null;
    const d = clear($('product-detail'));
    const g = gallery(p);
    if (g) d.append(g, photoNote());
    d.append(el('div', { class: 'card' }, [
      el('div', { class: 'small muted', text: `${p.farm.name} · ${p.farm.region} · ${p.farm.farm_type}` }),
      el('h1', { style: 'margin-top:6px', text: p.title }),
      el('p', { text: p.description }),
      p.farm.intro ? el('p', { class: 'small muted', text: p.farm.intro }) : null,
      el('dl', { class: 'facts' }, [
        el('dt', { text: '가격' }), el('dd', { text: `어른 ${fmt.won(p.price_adult)} · 어린이 ${fmt.won(p.price_child)} · 24개월 미만 무료` }),
        el('dt', { text: '시간' }), el('dd', { text: `약 ${p.duration_min}분` }),
        el('dt', { text: '가져가는 것' }), el('dd', { text: p.harvest_amount || '-' }),
        p.min_child_age ? el('dt', { text: '참여 나이' }) : null, p.min_child_age ? el('dd', { text: `만 ${p.min_child_age}세 이상` }) : null,
        el('dt', { text: '시즌' }), el('dd', { text: fmt.season(p.season_start, p.season_end) || '-' }),
        el('dt', { text: '시설' }), el('dd', { text: p.farm.facilities || '-' }),
      ]),
    ]));
    const prog = programTable(p);
    if (prog) d.append(prog);
    const farmBox = farmCard(p.farm || {});
    if (farmBox) d.append(farmBox);
    const where = placeCard(p.farm);
    if (where) d.append(where);

    const list = clear($('session-list'));
    const open = p.status === 'open' && p.sessions.length;
    $('book-form').hidden = p.status !== 'open';
    if (p.status !== 'open') d.append(el('p', { class: 'notice notice-warn', text: '이번 시즌 체험이 끝났습니다. 다음 시즌에 다시 열려요.' }));
    $('session-empty').hidden = !!open;
    const LIMIT = 8;
    (p.sessions || []).forEach((s, idx) => {
      const btn = el('button', { type: 'button', class: 'session-opt', 'aria-pressed': 'false', disabled: s.remaining <= 0 }, [
        el('div', { class: 'd', text: `${fmt.day(s.starts_at)} ${fmt.time(s.starts_at)}` }),
        el('div', { class: 'r', text: s.remaining > 0 ? `남은 자리 ${s.remaining}명` : '마감' }),
      ]);
      btn.addEventListener('click', () => {
        list.querySelectorAll('.session-opt').forEach((b) => b.setAttribute('aria-pressed', 'false'));
        btn.setAttribute('aria-pressed', 'true'); selectedSession = s; updateAmount();
      });
      if (idx >= LIMIT) btn.hidden = true;
      list.append(btn);
    });
    if ((p.sessions || []).length > LIMIT) {
      const more = el('button', { type: 'button', class: 'btn-ghost btn-sm', style: 'grid-column:1/-1', text: `회차 ${p.sessions.length - LIMIT}개 더 보기` });
      more.addEventListener('click', () => { list.querySelectorAll('.session-opt[hidden]').forEach((b) => { b.hidden = false; }); more.remove(); });
      list.append(more);
    }
    const safety = clear($('b-safety-list'));
    String(p.farm.safety_notes || '').split(/[,·\n]/).map((x) => x.trim()).filter(Boolean)
      .concat(['어린이는 반드시 보호자와 함께합니다.'])
      .forEach((x) => safety.append(el('li', { text: x })));
    $('book-error').hidden = true;
    updateAmount();
    show('product');
  }

  // ─── 예약 신청 ───────────────────────────────────
  const bAdults = setupStepper(document.querySelector('#book-form [data-name=adults]'), 1, 10, () => updateAmount());
  const bChildren = setupStepper(document.querySelector('#book-form [data-name=children]'), 0, 9, () => updateAmount());
  const bInfants = setupStepper(document.querySelector('#book-form [data-name=infants]'), 0, 4, () => updateAmount());

  function updateAmount() {
    if (!current) return;
    const a = bAdults.get(), c = bChildren.get(), i = bInfants.get();
    const amount = a * current.price_adult + c * current.price_child;
    let t = `예상 금액 ${fmt.won(amount)} (어른 ${a} · 어린이 ${c}${i ? ` · 24개월 미만 ${i}명 무료` : ''})`;
    if (selectedSession && a + c > selectedSession.remaining) t += ` — 이 회차는 ${selectedSession.remaining}명까지 가능해요`;
    $('b-amount').textContent = t;
  }

  function showBookError(msg) { $('book-error').textContent = msg; $('book-error').hidden = false; $('book-error').scrollIntoView({ block: 'center' }); }

  $('book-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('book-error').hidden = true;
    const b = {
      sessionId: selectedSession && selectedSession.id, name: $('b-name').value.trim(), phone: $('b-phone').value,
      adults: bAdults.get(), children: bChildren.get(), infants: bInfants.get(), childAges: $('b-ages').value.trim(),
      heardFrom: $('b-heard').value, safetyAgreed: $('b-safety').checked, privacyAgreed: $('b-privacy').checked,
    };
    if (!b.sessionId) return showBookError('회차를 골라 주세요.');
    if (!b.name) return showBookError('예약자 이름을 적어 주세요.');
    if (!/^01[0-9]{8,9}$/.test(normalizePhone(b.phone))) return showBookError(ERRORS.invalid_phone);
    if (current.min_child_age && parseAges(b.childAges).some((a) => a >= 2 && a < current.min_child_age))
      return showBookError(`이 체험은 만 ${current.min_child_age}세 이상만 참여할 수 있어요.`);
    if (!b.safetyAgreed || !b.privacyAgreed) return showBookError(ERRORS.not_agreed);

    const btn = $('book-btn'); btn.disabled = true; btn.textContent = '신청 중...';
    try {
      const res = await api.createBooking(b);
      if (!res || !res.ok) {
        showBookError(ERRORS[res && res.code] || ERRORS.invalid);
        if (res && (res.code === 'full' || res.code === 'closed')) { await loadCatalog(); openProduct(current.id); showBookError(ERRORS[res.code]); }
        return;
      }
      lastDone = { ...res, phone: normalizePhone(b.phone), adults: b.adults, children: b.children, infants: b.infants };
      renderDone();
      $('book-form').reset(); bInfants.set(0);
      loadCatalog();
      location.hash = '#/done';
    } catch (err) {
      showBookError('신청이 저장되지 않았습니다. 입력한 내용은 그대로 있으니 다시 시도해 주세요.');
    } finally {
      btn.disabled = false; btn.textContent = '예약 신청';
    }
  });

  function renderDone() {
    $('done-code').textContent = lastDone.code;
    const f = clear($('done-facts'));
    [['체험', lastDone.title], ['일시', fmt.when(lastDone.starts_at)],
      ['인원', `어른 ${lastDone.adults} · 어린이 ${lastDone.children}${lastDone.infants ? ` · 24개월 미만 ${lastDone.infants}` : ''}`],
      ['예상 금액', fmt.won(lastDone.amount)], ['문의', cfg.CONTACT_PHONE]]
      .forEach(([k, v]) => f.append(el('dt', { text: k }), el('dd', { text: v })));
    $('done-my').onclick = () => { $('m-phone').value = fmt.phone(lastDone.phone); $('m-code').value = lastDone.code; };
  }

  // ─── 예약 조회·취소 요청 ─────────────────────────
  $('my-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('my-error').hidden = true;
    const phone = $('m-phone').value, code = $('m-code').value.trim().toUpperCase();
    if (!/^01[0-9]{8,9}$/.test(normalizePhone(phone)) || code.length !== 6) {
      $('my-error').textContent = '휴대폰 번호와 6자리 예약번호를 확인해 주세요.'; $('my-error').hidden = false; return;
    }
    let r;
    try { r = await api.lookupBooking(phone, code); } catch (err) { r = undefined; }
    if (r === undefined) { $('my-error').textContent = ERRORS.network; $('my-error').hidden = false; return; }
    renderMy(r, phone, code);
  });

  function renderMy(r, phone, code) {
    const box = clear($('my-result'));
    if (!r) { $('my-error').textContent = ERRORS.not_found; $('my-error').hidden = false; return; }
    box.append(el('div', { class: 'card' }, [
      el('div', { class: 'spread' }, [el('h2', { text: r.title }), statusBadge(r.status)]),
      el('dl', { class: 'facts' }, [
        el('dt', { text: '예약번호' }), el('dd', { text: r.code }),
        el('dt', { text: '일시' }), el('dd', { text: `${fmt.when(r.starts_at)} (약 ${r.duration_min}분)` }),
        el('dt', { text: '농장' }), el('dd', { text: `${r.farm.name} · ${r.farm.region}` }),
        el('dt', { text: '인원' }), el('dd', { text: `어른 ${r.adults} · 어린이 ${r.children}${r.infants ? ` · 24개월 미만 ${r.infants}` : ''}` }),
        el('dt', { text: '금액' }), el('dd', { text: fmt.won(r.amount) }),
      ]),
      r.status === 'pending' ? el('p', { class: 'notice notice-warn', text: '운영자가 확인 중이에요. 확정되면 문자로 알려드립니다.' }) : null,
      r.status === 'cancel_requested' ? el('p', { class: 'notice notice-warn', text: '취소 요청을 받았어요. 운영자가 확인 후 연락드립니다.' }) : null,
    ]));

    box.append(el('div', { class: 'card' }, [
      el('h2', { text: '방문 전 안내' }),
      r.notice ? el('pre', { class: 'notice-text', text: r.notice })
        : el('p', { class: 'muted', text: '방문 안내를 준비하고 있어요. 확정 문자와 함께 보내드립니다.' }),
    ]));

    if (['pending', 'confirmed'].includes(r.status)) {
      const reason = el('textarea', { id: 'cancel-reason', placeholder: '취소 이유 (선택)', style: 'min-height:70px' });
      const btn = el('button', { type: 'button', class: 'btn-danger', text: '취소 요청하기' });
      btn.addEventListener('click', async () => {
        if (!confirm('취소를 요청할까요? 운영자가 확인 후 처리합니다.')) return;
        btn.disabled = true;
        try {
          const res = await api.requestCancel(phone, code, reason.value);
          if (!res.ok) { toast(ERRORS[res.code] || ERRORS.invalid); btn.disabled = false; return; }
          toast('취소 요청을 보냈습니다.');
          renderMy(await api.lookupBooking(phone, code), phone, code);
        } catch (err) { toast(ERRORS.network); btn.disabled = false; }
      });
      box.append(el('div', { class: 'card' }, [el('h3', { text: '일정이 바뀌었나요?' }),
        el('p', { class: 'small muted', text: '우천·작황으로 진행이 어려우면 연기를 먼저 안내드리고, 어려우면 전액 환불합니다.' }), reason, el('div', { style: 'margin-top:10px' }, btn)]));
    }
  }

  loadCatalog().then(route);
})();
