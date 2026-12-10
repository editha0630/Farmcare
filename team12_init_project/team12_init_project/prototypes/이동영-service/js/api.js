// 데이터 저장소와 이야기하는 부분.
// config.js 에 Supabase 주소가 있으면 Supabase를, 없으면 이 브라우저 안의 데모 저장소를 쓴다.
// 두 저장소는 같은 규칙(체험 하루 전 마감, 같은 회차 중복 금지, 번호당 3건, 인원 정원)을 따른다.
(function () {
  const cfg = window.APP_CONFIG;
  const { normalizePhone, headcount } = window.FC;
  const isDemo = !cfg.SUPABASE_URL || !cfg.SUPABASE_ANON_KEY;
  const ACTIVE_FOR_LIMIT = ['pending', 'confirmed', 'cancel_requested'];

  // ─── Supabase 모드 ───────────────────────────────
  function createSupabaseApi() {
    // 크롬 익스텐션(extension/) 안에서는 로그인 정보를 chrome.storage 에 둔다.
    // 팝업·전체 관리 화면·백그라운드(알림 숫자)가 같은 로그인을 함께 쓴다. 웹에서는 기본값(localStorage) 그대로.
    const ext = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
    const storage = ext ? {
      getItem: async (k) => { const v = (await chrome.storage.local.get(k))[k]; return v === undefined ? null : v; },
      setItem: (k, v) => chrome.storage.local.set({ [k]: v }),
      removeItem: (k) => chrome.storage.local.remove(k),
    } : undefined;
    const client = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_ANON_KEY, storage ? { auth: { storage } } : undefined);
    async function rpc(name, params) {
      const { data, error } = await client.rpc(name, params);
      if (error) throw error;
      return data;
    }
    async function all(table, order) {
      let q = client.from(table).select('*');
      if (order) q = q.order(order, { ascending: true });
      const { data, error } = await q;
      if (error) throw error;
      return data;
    }
    async function upsert(table, row, conflict) {
      const { data, error } = await client.from(table).upsert(row, conflict ? { onConflict: conflict } : undefined).select().single();
      if (error) throw error;
      return data;
    }
    return {
      isDemo: false,
      listCatalog: () => rpc('list_catalog'),
      createBooking: (b) => rpc('create_booking', {
        p_session_id: b.sessionId, p_name: b.name, p_phone: b.phone, p_adults: b.adults,
        p_children: b.children, p_infants: b.infants, p_child_ages: b.childAges,
        p_heard_from: b.heardFrom, p_safety_agreed: b.safetyAgreed, p_privacy_agreed: b.privacyAgreed,
      }),
      lookupBooking: (phone, code) => rpc('lookup_booking', { p_phone: phone, p_code: code }),
      requestCancel: (phone, code, reason) => rpc('request_cancel', { p_phone: phone, p_code: code, p_reason: reason }),
      logRecommendation: (input, result) => rpc('log_recommendation', { p_input: input, p_result: result }).catch(() => null),

      async signIn(email, password) {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw error;
      },
      signOut: () => client.auth.signOut(),
      async getSession() {
        const { data } = await client.auth.getSession();
        return data.session ? { email: data.session.user.email } : null;
      },
      isOperator: () => rpc('is_operator'),

      async loadAll() {
        const [farms, products, sessions, bookings, events, reports, suggestions, recLogs] = await Promise.all([
          all('farms', 'created_at'), all('products', 'created_at'), all('sessions', 'starts_at'),
          all('bookings', 'created_at'), all('booking_events', 'at'), all('session_reports'),
          all('ai_suggestions', 'created_at'), all('recommendation_logs', 'at'),
        ]);
        return { farms, products, sessions, bookings, events, reports, suggestions, recLogs };
      },
      saveFarm: (f) => upsert('farms', f),
      saveProduct: (p) => upsert('products', p),
      saveSession: (s) => upsert('sessions', s),
      saveReport: (r) => upsert('session_reports', r, 'session_id'),
      setStatus: (id, status, note) => rpc('set_booking_status', { p_id: id, p_status: status, p_note: note || '' }),
      createSuggestion: (s) => upsert('ai_suggestions', s),
      async decideSuggestion(id, status, finalText, by) {
        const { data: cur, error: e1 } = await client.from('ai_suggestions').select('draft').eq('id', id).single();
        if (e1) throw e1;
        const { data, error } = await client.from('ai_suggestions').update({
          status, final_text: status === 'approved' ? finalText : '',
          edited: status === 'approved' && finalText.trim() !== cur.draft.trim(),
          decided_at: new Date().toISOString(), decided_by: by || '',
        }).eq('id', id).select().single();
        if (error) throw error;
        return data;
      },
    };
  }

  // ─── 데모 모드 (이 브라우저의 localStorage에만 저장) ───────────
  function createDemoApi() {
    const KEY = 'farmcare-service-demo-v1';
    const SESSION_KEY = 'farmcare-service-demo-session';
    let memory = null;
    let memorySession = null;
    const uid = () => (crypto.randomUUID ? crypto.randomUUID() : 'id-' + Date.now() + Math.random().toString(16).slice(2));
    const delay = (v) => new Promise((r) => setTimeout(() => r(JSON.parse(JSON.stringify(v ?? null))), 150));

    function kstIso(dateObj, hhmm) {
      const y = dateObj.getFullYear();
      const m = String(dateObj.getMonth() + 1).padStart(2, '0');
      const d = String(dateObj.getDate()).padStart(2, '0');
      return new Date(`${y}-${m}-${d}T${hhmm}:00+09:00`).toISOString();
    }

    function seed() {
      const now = new Date();
      const db = { farms: [], products: [], sessions: [], bookings: [], events: [], reports: [], suggestions: [], recLogs: [] };
      const farm = (o) => { const f = { id: uid(), created_at: now.toISOString(), region: '', farm_type: '전통 농가', host_name: '', intro: '', facilities: '', safety_notes: '', address: '', lat: null, lng: null, host_intro: '', host_photo: '', photos: [], active: true, ...o }; db.farms.push(f); return f; };
      const product = (o) => { const p = { id: uid(), created_at: now.toISOString(), kind: '수확체험', duration_min: 90, price_adult: 0, price_child: 0, infant_free_months: 24, min_child_age: 0, harvest_amount: '', interests: [], description: '', program: [], photos: [], status: 'draft', ...o }; db.products.push(p); return p; };
      // 사진은 위키미디어 공용의 예시 사진 (출처: credits.html). schema.sql 표본과 같다.
      const ph = (src, caption) => ({ src: `images/${src}.jpg`, caption });
      const session = (product_id, starts_at, capacity, status) => { const s = { id: uid(), product_id, starts_at, capacity, status: status || 'open' }; db.sessions.push(s); return s; };

      const fGam = farm({ name: '단감 파일럿 농가', region: '지역 확인 필요', host_name: '농가 부모님',
        intro: '고령 부모님이 지켜온 단감 과수원. 손이 모자라 다 따지 못하던 감을 가족과 함께 수확합니다.',
        facilities: '주차 3대, 간이 화장실', safety_notes: '사다리 사용 금지, 장대는 성인만, 어린이는 보호자와 함께',
        host_intro: '오랫동안 단감 과수원을 지켜 온 부모님이 감 따는 법과 과수원 이야기를 들려 드려요.',
        photos: [ph('farm-persimmon-orchard', '단감 과수원'), ph('farm-persimmon-garden', '감나무 밭')] });
      const fBerry = farm({ name: '보령 딸기 스마트팜', region: '충남 보령', farm_type: '스마트팜',
        intro: '온실에서 수경재배로 키운 딸기를 따고, 스마트팜 재배 방식을 둘러봅니다.',
        facilities: '온실 내부 통로, 주차장, 화장실', safety_notes: '온실 안 뛰지 않기, 재배 설비 만지지 않기',
        address: '충청남도 보령시', lat: 36.3334, lng: 126.6127, host_name: '스마트팜 농부',
        host_intro: '온실의 온도와 물을 데이터로 관리하는 농부가 스마트팜 재배 방식을 설명해 드려요.',
        photos: [ph('farm-greenhouse-exterior', '온실 외관'), ph('berry-hanging', '온실 안 통로')] });
      const fTomato = farm({ name: '부여 방울토마토 스마트팜', region: '충남 부여', farm_type: '스마트팜', host_name: '청년 농부',
        intro: '귀농한 청년 농부가 운영하는 방울토마토 스마트팜.', facilities: '주차장, 화장실, 휴게 공간',
        safety_notes: '온실 고온 주의, 수확 가위는 성인과 함께', address: '충청남도 부여군', lat: 36.2757, lng: 126.9097,
        host_intro: '귀농해 스마트팜을 시작한 청년 농부가 방울토마토 키우는 법과 귀농 이야기를 들려 드려요.',
        photos: [ph('farm-greenhouse-aerial', '온실 단지 전경'), ph('tomato-greenhouse', '토마토 온실 내부')] });
      const fWeekend = farm({ name: '대전 주말농장', region: '대전', farm_type: '주말농장',
        intro: '도심 가까이에서 내 텃밭을 가꾸는 주말농장.', facilities: '주차장, 농기구 대여',
        address: '대전광역시 서구', lat: 36.3504, lng: 127.3845 });
      // 주소·좌표는 시·군청 부근의 표본 값 (schema.sql 표본과 같다). 단감 농가는 지역 미정이라 비워 둔다.

      const pGam = product({ farm_id: fGam.id, title: '가을 단감 수확 체험', crop: '감', season_start: '2026-10-25', season_end: '2026-11-30',
        price_adult: 25000, price_child: 20000, harvest_amount: '단감 1박스(약 5kg)', interests: ['수확', '농촌 이야기', '자연'],
        description: '가족이 직접 감을 수확하고 감나무의 생장과 농촌 생활을 배우는 90분 체험.',
        program: [{ min: 10, title: '도착·안전교육' }, { min: 15, title: '감나무와 농업 이야기' }, { min: 35, title: '가족 감 수확' }, { min: 15, title: '선별·포장' }, { min: 15, title: '사진·후기' }],
        photos: [ph('persimmon-sky', '잘 익은 단감'), ph('persimmon-tree', '감이 가득 달린 나무')],
        status: 'closed' });
      const pBerry = product({ farm_id: fBerry.id, title: '스마트팜 딸기 수확 체험', crop: '딸기', season_start: '2026-12-01', season_end: '2027-05-31',
        duration_min: 60, price_adult: 20000, price_child: 18000, harvest_amount: '딸기 500g', interests: ['수확', '스마트팜', '요리'],
        description: '온실에서 딸기를 직접 따고 스마트팜 재배 방식을 살펴보는 60분 체험.',
        program: [{ min: 10, title: '도착·안전교육', desc: '장갑과 바구니를 나눠 드려요' }, { min: 10, title: '스마트팜 둘러보기', desc: '온도·물을 자동으로 맞추는 장치를 봐요' },
          { min: 30, title: '딸기 수확', desc: '딸기 500g을 담아 가요' }, { min: 10, title: '포장·사진' }],
        photos: [ph('berry-greenhouse-field', '하우스 딸기밭'), ph('berry-hanging', '빨갛게 익은 딸기'), ph('berry-basket', '수확한 딸기')],
        status: 'open' });
      const pTomato = product({ farm_id: fTomato.id, title: '청년농부와 방울토마토 수확', crop: '방울토마토', season_start: '2026-12-01', season_end: '2027-06-30',
        duration_min: 60, price_adult: 18000, price_child: 15000, harvest_amount: '방울토마토 1kg', interests: ['수확', '스마트팜', '농촌 이야기'],
        description: '청년 농부의 귀농 이야기를 듣고 방울토마토를 수확하는 60분 체험.',
        program: [{ min: 10, title: '도착·안전교육' }, { min: 15, title: '청년 농부 이야기', desc: '귀농한 이유와 스마트팜의 하루를 들어요' },
          { min: 25, title: '방울토마토 수확', desc: '방울토마토 1kg을 담아 가요' }, { min: 10, title: '포장·사진' }],
        photos: [ph('tomato-vine', '방울토마토'), ph('tomato-greenhouse', '토마토 온실'), ph('tomato-bowl', '수확한 방울토마토')],
        status: 'open' });
      const pHelp = product({ farm_id: fTomato.id, title: '수확 후 포장·정리 일손 돕기', crop: '방울토마토', kind: '일손돕기', season_start: '2026-12-01', season_end: '2027-06-30',
        duration_min: 120, price_adult: 15000, price_child: 15000, min_child_age: 10, harvest_amount: '방울토마토 1kg + 농촌 밥상', interests: ['일손 돕기', '농촌 이야기'],
        description: '수확한 토마토 선별·포장과 온실 정리를 2시간 돕고 수확물과 밥상을 받는 체험. 만 10세 이상.',
        program: [{ min: 10, title: '안전교육' }, { min: 80, title: '선별·포장·정리' }, { min: 30, title: '농촌 밥상' }],
        photos: [ph('tomato-bowl', '수확한 방울토마토 선별'), ph('tomato-plants', '방울토마토')],
        status: 'open' });
      product({ farm_id: fWeekend.id, title: '내 텃밭 가꾸기 (봄 시즌)', crop: '채소', kind: '주말농장', season_start: '2027-03-01', season_end: '2027-06-30',
        duration_min: 120, harvest_amount: '수확한 채소', interests: ['텃밭', '자연'], description: '봄 시즌 분양 준비 중', status: 'draft' });

      // 지난 감 체험 회차 (운영 기록 예시)
      const past1 = session(pGam.id, '2026-11-14T01:00:00.000Z', 12, 'closed');
      const past2 = session(pGam.id, '2026-11-21T01:00:00.000Z', 12, 'closed');

      // 앞으로 6주 동안 토·일 회차
      const start = new Date(now); start.setDate(start.getDate() + 2);
      const upcoming = [];
      for (let i = 0; i < 42; i++) {
        const d = new Date(start); d.setDate(start.getDate() + i);
        const dow = d.getDay();
        if (dow === 6 || dow === 0) {
          upcoming.push(session(pBerry.id, kstIso(d, '10:00'), 12));
          session(pBerry.id, kstIso(d, '14:00'), 12);
          session(pTomato.id, kstIso(d, '11:00'), 10);
          if (dow === 6) session(pHelp.id, kstIso(d, '13:00'), 6);
        }
      }

      const book = (s, o, status, at) => {
        const p = db.products.find((x) => x.id === s.product_id);
        const b = { id: uid(), code: Math.random().toString(36).slice(2, 8).toUpperCase().replace(/[01IO]/g, 'K'),
          created_at: at || now.toISOString(), session_id: s.id, infants: 0, child_ages: '', heard_from: 'SNS',
          safety_agreed: true, privacy_agreed: true, status, status_changed_at: null, cancel_reason: '', ...o };
        b.amount = b.adults * p.price_adult + b.children * p.price_child;
        db.bookings.push(b);
        db.events.push({ id: db.events.length + 1, booking_id: b.id, at: b.created_at, from_status: null, to_status: 'pending', actor: 'customer', actor_email: '', note: '' });
        if (status !== 'pending') db.events.push({ id: db.events.length + 1, booking_id: b.id, at: b.created_at, from_status: 'pending', to_status: status, actor: status === 'cancel_requested' ? 'customer' : 'operator', actor_email: status === 'cancel_requested' ? '' : 'demo@farmcare.test', note: '' });
        return b;
      };
      book(past1, { name: '김가족', phone: '01012340001', adults: 2, children: 2, child_ages: '6, 9' }, 'attended', '2026-11-01T03:00:00Z');
      book(past1, { name: '이가족', phone: '01012340002', adults: 2, children: 1, infants: 1, child_ages: '5' }, 'attended', '2026-11-02T03:00:00Z');
      book(past1, { name: '박가족', phone: '01012340003', adults: 1, children: 1, child_ages: '7' }, 'no_show', '2026-11-03T03:00:00Z');
      book(past2, { name: '최가족', phone: '01012340004', adults: 2, children: 2, child_ages: '8, 10' }, 'attended', '2026-11-10T03:00:00Z');
      db.reports.push({ session_id: past1.id, revenue: 0, cost: 45000, burden: 3, notes: '아이들이 장대 사용을 원해 보조 인력 1명 더 필요. 포장 상자 부족.', updated_at: '2026-11-14T06:00:00Z', updated_by: 'demo@farmcare.test' });
      db.reports[0].revenue = db.bookings.filter((b) => b.session_id === past1.id && b.status === 'attended').reduce((a, b) => a + b.amount, 0);
      if (upcoming[0]) {
        book(upcoming[0], { name: '정가족', phone: '01012340005', adults: 2, children: 2, child_ages: '4, 7' }, 'pending');
        book(upcoming[0], { name: '한가족', phone: '01012340006', adults: 2, children: 1, infants: 1, child_ages: '6' }, 'confirmed');
        book(upcoming[0], { name: '윤가족', phone: '01012340007', adults: 1, children: 1, child_ages: '8' }, 'cancel_requested');
      }
      return db;
    }

    // 예전 버전에서 만든 데모 데이터에 새 칸(위치·사진·호스트)이 없으면 표본 값으로 채운다. 예약·기록은 그대로 둔다.
    function upgrade(db) {
      const fresh = seed();
      let changed = false;
      db.farms.forEach((f) => {
        const s = fresh.farms.find((x) => x.name === f.name);
        ['address', 'lat', 'lng', 'host_intro', 'host_photo', 'photos'].forEach((k) => {
          if (!(k in f)) { f[k] = s ? s[k] : (k === 'photos' ? [] : k === 'lat' || k === 'lng' ? null : ''); changed = true; }
        });
        if (s && !f.host_name && s.host_name) { f.host_name = s.host_name; changed = true; }
      });
      db.products.forEach((p) => {
        if ('photos' in p) return;
        const s = fresh.products.find((x) => x.title === p.title);
        p.photos = s ? s.photos : [];
        const sameSteps = s && (p.program || []).map((x) => x.title).join('|') === s.program.map((x) => x.title).join('|');
        if (sameSteps) p.program = s.program;   // 단계가 표본 그대로면 한 줄 설명까지 받는다
        changed = true;
      });
      return changed;
    }

    function load() {
      if (memory) return memory;
      try { memory = JSON.parse(localStorage.getItem(KEY)); } catch (e) { memory = null; }
      if (!memory) { memory = seed(); save(); }
      else if (upgrade(memory)) save();
      return memory;
    }
    function save() { try { localStorage.setItem(KEY, JSON.stringify(memory)); } catch (e) { /* 저장 불가 환경: 메모리에만 */ } }
    window.addEventListener('storage', (e) => { if (e.key === KEY) memory = null; });

    const taken = (db, sessionId) => db.bookings
      .filter((b) => b.session_id === sessionId && b.status !== 'cancelled')
      .reduce((a, b) => a + headcount(b), 0);
    const bookable = (s) => s.status === 'open' && new Date(s.starts_at).getTime() - 86400000 > Date.now();
    const addEvent = (db, booking, from, to, actor, email, note) => db.events.push({
      id: db.events.length + 1, booking_id: booking.id, at: new Date().toISOString(),
      from_status: from, to_status: to, actor, actor_email: email || '', note: note || '' });
    function newCode(db) {
      const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let c;
      do { c = Array.from({ length: 6 }, () => A[Math.floor(Math.random() * A.length)]).join(''); }
      while (db.bookings.some((b) => b.code === c));
      return c;
    }
    function upsertRow(list, row, key) {
      key = key || 'id';
      const i = list.findIndex((x) => x[key] === row[key]);
      if (i >= 0) { list[i] = { ...list[i], ...row }; return list[i]; }
      const r = { ...row }; if (key === 'id' && !r.id) r.id = uid();
      list.push(r); return r;
    }

    return {
      isDemo: true,

      listCatalog() {
        const db = load();
        const out = db.products.filter((p) => p.status !== 'draft').map((p) => {
          const f = db.farms.find((x) => x.id === p.farm_id);
          if (!f || !f.active) return null;
          return { ...p, farm: f, sessions: db.sessions
            .filter((s) => s.product_id === p.id && bookable(s))
            .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
            .map((s) => ({ id: s.id, starts_at: s.starts_at, capacity: s.capacity, remaining: Math.max(s.capacity - taken(db, s.id), 0) })) };
        }).filter(Boolean);
        return delay(out);
      },

      createBooking(b) {
        const db = load();
        const phone = normalizePhone(b.phone);
        if (!/^01[0-9]{8,9}$/.test(phone)) return delay({ ok: false, code: 'invalid_phone' });
        if (!(b.adults >= 1) || !(b.children >= 0) || b.adults + b.children > 10 || !(b.infants >= 0 && b.infants <= 4) || !String(b.name || '').trim())
          return delay({ ok: false, code: 'invalid' });
        if (!b.safetyAgreed || !b.privacyAgreed) return delay({ ok: false, code: 'not_agreed' });
        const s = db.sessions.find((x) => x.id === b.sessionId);
        if (!s) return delay({ ok: false, code: 'bad_session' });
        const p = db.products.find((x) => x.id === s.product_id);
        if (!bookable(s) || p.status !== 'open') return delay({ ok: false, code: 'closed' });
        if (db.bookings.some((x) => x.phone === phone && x.session_id === s.id && x.status !== 'cancelled')) return delay({ ok: false, code: 'duplicate' });
        if (db.bookings.filter((x) => x.phone === phone && ACTIVE_FOR_LIMIT.includes(x.status)).length >= 3) return delay({ ok: false, code: 'phone_limit' });
        const t = taken(db, s.id);
        if (t + b.adults + b.children > s.capacity) return delay({ ok: false, code: 'full', remaining: Math.max(s.capacity - t, 0) });
        if (new URLSearchParams(location.search).get('simulate') === 'save-fail') return Promise.reject(new Error('simulated'));
        const booking = { id: uid(), code: newCode(db), created_at: new Date().toISOString(), session_id: s.id,
          name: b.name.trim(), phone, adults: b.adults, children: b.children, infants: b.infants || 0,
          child_ages: String(b.childAges || '').slice(0, 60), heard_from: b.heardFrom || '기타',
          safety_agreed: true, privacy_agreed: true, amount: b.adults * p.price_adult + b.children * p.price_child,
          status: 'pending', status_changed_at: null, cancel_reason: '' };
        db.bookings.push(booking);
        addEvent(db, booking, null, 'pending', 'customer');
        save();
        return delay({ ok: true, code: booking.code, amount: booking.amount, starts_at: s.starts_at, title: p.title });
      },

      lookupBooking(phone, code) {
        const db = load();
        const b = db.bookings.find((x) => x.phone === normalizePhone(phone) && x.code === String(code || '').trim().toUpperCase());
        if (!b) return delay(null);
        const s = db.sessions.find((x) => x.id === b.session_id);
        const p = db.products.find((x) => x.id === s.product_id);
        const f = db.farms.find((x) => x.id === p.farm_id);
        const notice = db.suggestions.filter((a) => a.product_id === p.id && a.kind === 'notice' && a.status === 'approved')
          .sort((x, y) => String(y.decided_at).localeCompare(String(x.decided_at)))[0];
        return delay({ ok: true, code: b.code, name: b.name, status: b.status, adults: b.adults, children: b.children,
          infants: b.infants, amount: b.amount, created_at: b.created_at, starts_at: s.starts_at, title: p.title,
          duration_min: p.duration_min, farm: { name: f.name, region: f.region, facilities: f.facilities, safety_notes: f.safety_notes },
          notice: notice ? notice.final_text : null });
      },

      requestCancel(phone, code, reason) {
        const db = load();
        const b = db.bookings.find((x) => x.phone === normalizePhone(phone) && x.code === String(code || '').trim().toUpperCase());
        if (!b) return delay({ ok: false, code: 'not_found' });
        if (!['pending', 'confirmed'].includes(b.status)) return delay({ ok: false, code: 'not_cancellable' });
        const from = b.status;
        b.status = 'cancel_requested'; b.status_changed_at = new Date().toISOString(); b.cancel_reason = String(reason || '').slice(0, 200);
        addEvent(db, b, from, 'cancel_requested', 'customer', '', b.cancel_reason);
        save();
        return delay({ ok: true });
      },

      logRecommendation(input, result) {
        const db = load();
        db.recLogs.push({ id: db.recLogs.length + 1, at: new Date().toISOString(), input, result, chosen_product: null });
        save();
        return delay(null);
      },

      async signIn(email, password) {
        const op = cfg.DEMO_OPERATOR;
        if (email !== op.email || password !== op.password) throw new Error('Invalid login credentials');
        memorySession = { email };
        try { sessionStorage.setItem(SESSION_KEY, email); } catch (e) { /* 메모리에만 */ }
      },
      async signOut() { memorySession = null; try { sessionStorage.removeItem(SESSION_KEY); } catch (e) { /* 무시 */ } },
      async getSession() {
        try { const email = sessionStorage.getItem(SESSION_KEY); if (email) return { email }; } catch (e) { /* 무시 */ }
        return memorySession;
      },
      isOperator: async () => true,

      loadAll: () => { memory = null; return delay(load()); },
      saveFarm(f) { const db = load(); const r = upsertRow(db.farms, { created_at: new Date().toISOString(), active: true, ...f }); save(); return delay(r); },
      saveProduct(p) { const db = load(); const r = upsertRow(db.products, { created_at: new Date().toISOString(), ...p }); save(); return delay(r); },
      saveSession(s) { const db = load(); const r = upsertRow(db.sessions, s); save(); return delay(r); },
      saveReport(r) { const db = load(); const x = upsertRow(db.reports, { ...r, updated_at: new Date().toISOString() }, 'session_id'); save(); return delay(x); },

      async setStatus(id, status, note) {
        const db = load();
        const b = db.bookings.find((x) => x.id === id);
        if (!b) return delay({ ok: false, code: 'not_found' });
        if (b.status === status) return delay({ ok: true });
        if (b.status === 'cancelled') {
          const s = db.sessions.find((x) => x.id === b.session_id);
          if (taken(db, s.id) + headcount(b) > s.capacity) return delay({ ok: false, code: 'full' });
        }
        const from = b.status;
        b.status = status; b.status_changed_at = new Date().toISOString();
        const sess = await this.getSession();
        addEvent(db, b, from, status, 'operator', sess && sess.email, note);
        save();
        return delay({ ok: true });
      },

      createSuggestion(s) { const db = load(); const r = { id: uid(), created_at: new Date().toISOString(), final_text: '', edited: false, status: 'draft', decided_at: null, decided_by: '', ...s }; db.suggestions.push(r); save(); return delay(r); },
      decideSuggestion(id, status, finalText, by) {
        const db = load();
        const a = db.suggestions.find((x) => x.id === id);
        a.status = status; a.final_text = status === 'approved' ? finalText : '';
        a.edited = status === 'approved' && finalText.trim() !== a.draft.trim();
        a.decided_at = new Date().toISOString(); a.decided_by = by || '';
        save();
        return delay(a);
      },

      resetDemo() { memory = seed(); save(); },
    };
  }

  window.FarmApi = isDemo ? createDemoApi() : createSupabaseApi();
})();
