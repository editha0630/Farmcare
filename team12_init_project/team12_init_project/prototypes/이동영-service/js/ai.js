// FarmCare AI 엔진.
// 기본은 브라우저 안의 규칙 기반 엔진(rules-v1)이다. 예측을 과장하지 않고, 실제 등록된 상품·회차 데이터만 쓴다.
// config.js 에 AI_ENDPOINT 를 넣으면 같은 입력으로 외부 AI 서버를 부르고, 실패하면 규칙 엔진으로 돌아온다.
//
// 사람·AI 협업 방식
//   recommend()  H→A : 고객이 조건을 입력하면 AI가 추천과 이유를 만든다. 결정은 고객이 한다.
//   draft()      A→H : AI가 프로그램·안내문·체크리스트 초안을 만들고, 운영자가 고치거나 승인한다.
//                      승인 전에는 고객에게 보이지 않는다.
(function () {
  const cfg = window.APP_CONFIG;
  const { fmt } = window.FC;
  const ENGINE = 'rules-v1';

  async function callEndpoint(task, payload) {
    if (!cfg.AI_ENDPOINT) return null;
    try {
      const res = await fetch(cfg.AI_ENDPOINT, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task, ...payload }),
      });
      if (!res.ok) return null;
      return await res.json();
    } catch (e) { return null; }
  }

  const WINDOW_DAYS = { weekend: 9, '2w': 14, month: 31, any: 3650 };
  const monthOf = (iso) => Number(new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Seoul', month: 'numeric' }).format(new Date(iso)));

  // ─── H→A 고객 맞춤 추천 ───────────────────────────
  async function recommend(catalog, input) {
    const party = (input.adults || 0) + (input.children || 0);
    const ages = (input.childAges || []).filter((n) => Number.isFinite(n));
    const youngest = ages.length ? Math.min(...ages) : null;
    const until = Date.now() + (WINDOW_DAYS[input.window] || 3650) * 86400000;
    const notes = [];
    const scored = [];

    catalog.forEach((p) => {
      if (p.status !== 'open') {
        if ((input.interests || []).some((i) => (p.interests || []).includes(i)))
          notes.push(`${p.title}은(는) 시즌이 끝났어요. 다음 시즌에 다시 열려요.`);
        return;
      }
      const sessions = (p.sessions || []).filter((s) => new Date(s.starts_at).getTime() <= until && s.remaining >= party);
      if (!sessions.length) return;
      if (youngest !== null && youngest < (p.min_child_age || 0)) {
        notes.push(`${p.title}은(는) 만 ${p.min_child_age}세 이상만 참여할 수 있어 제외했어요.`);
        return;
      }
      let score = 0;
      const reasons = [];
      const hits = (input.interests || []).filter((i) => (p.interests || []).includes(i));
      if (hits.length) { score += hits.length * 3; reasons.push(`고르신 관심사(${hits.join(', ')})와 맞아요`); }
      if (youngest !== null && youngest < 6 && p.duration_min <= 60) { score += 2; reasons.push(`${p.duration_min}분 프로그램이라 어린 아이도 지치지 않아요`); }
      if (youngest !== null && youngest < 7 && p.duration_min >= 120) { score -= 2; reasons.push(`${p.duration_min}분으로 길어서 어린 아이에게는 힘들 수 있어요`); }
      if (input.budget) {
        if (p.price_adult <= input.budget) { score += 1; reasons.push(`어른 1인 ${fmt.won(p.price_adult)}으로 예산 안이에요`); }
        else { score -= 3; reasons.push(`어른 1인 ${fmt.won(p.price_adult)}으로 예산보다 ${fmt.won(p.price_adult - input.budget)} 높아요`); }
      }
      const m = monthOf(sessions[0].starts_at);
      if (p.farm.farm_type === '스마트팜' && (m >= 11 || m <= 3)) { score += 1; reasons.push('겨울에도 온실 안이라 따뜻하게 체험해요'); }
      if (p.kind === '일손돕기') reasons.push('일손이 부족한 농가를 실제로 돕는 체험이에요');
      const first = sessions[0];
      reasons.push(`가장 빠른 회차 ${fmt.day(first.starts_at)} ${fmt.time(first.starts_at)}, 남은 자리 ${first.remaining}명`);
      if (ages.some((a) => a < 2)) reasons.push('24개월 미만 아이는 무료예요');
      scored.push({ product: p, session: first, score, reasons, sessionsInWindow: sessions.length });
    });

    scored.sort((a, b) => b.score - a.score || new Date(a.session.starts_at) - new Date(b.session.starts_at));
    let items = scored.slice(0, 3);
    let engine = ENGINE;

    const ext = await callEndpoint('recommend', {
      input, candidates: scored.map((s) => ({ id: s.product.id, title: s.product.title, crop: s.product.crop,
        kind: s.product.kind, price_adult: s.product.price_adult, duration_min: s.product.duration_min,
        farm_type: s.product.farm.farm_type, interests: s.product.interests, first_session: s.session.starts_at })),
    });
    if (ext && Array.isArray(ext.items) && ext.items.length) {
      const byId = Object.fromEntries(scored.map((s) => [s.product.id, s]));
      const mapped = ext.items.map((x) => byId[x.product_id] && { ...byId[x.product_id], reasons: [x.reason, ...byId[x.product_id].reasons.slice(-1)] }).filter(Boolean);
      if (mapped.length) { items = mapped.slice(0, 3); engine = ext.engine || 'external'; }
    }
    return { items, notes, engine };
  }

  // ─── A→H 운영 지원 초안 ───────────────────────────
  function programText(p) {
    const steps = (p.program && p.program.length) ? p.program : [
      { min: 10, title: '도착·안전교육' }, { min: Math.max(p.duration_min - 30, 20), title: `${p.crop} 체험` }, { min: 20, title: '포장·사진' },
    ];
    let t = 0;
    const lines = steps.map((s) => { const from = t; t += Number(s.min) || 0; return `· ${from}~${t}분  ${s.title}`; });
    return lines.join('\n') + `\n(총 ${t}분)`;
  }

  function prepItems(p, farm, m) {
    const items = ['편한 운동화', '물'];
    if (farm.farm_type === '스마트팜') items.push(m >= 11 || m <= 3 ? '온실 안은 따뜻하니 벗기 쉬운 겉옷' : '온실 안은 더우니 가벼운 옷');
    else items.push(m >= 11 || m <= 3 ? '두꺼운 겉옷과 장갑' : '모자와 긴소매');
    if (p.crop === '감') items.push('목장갑 (현장에서도 드려요)');
    if (p.kind === '일손돕기') items.push('더러워져도 되는 옷');
    return items;
  }

  function draftProgram(p, farm) {
    return [
      `[${p.title} · ${p.duration_min}분 프로그램 초안]`,
      programText(p),
      '',
      '운영 포인트',
      `· 진행자 1명과 안전 보조 인력을 따로 둡니다 (어린이 6명당 보조 1명).`,
      farm.safety_notes ? `· 안전: ${farm.safety_notes}` : '· 안전 수칙을 도착 직후 5분 안에 설명합니다.',
      `· 수확량 기준: ${p.harvest_amount || '1인 기준량을 정해 주세요'}`,
      '· 우천·작황 문제 시 연기를 우선하고, 어려우면 전액 환불합니다.',
    ].join('\n');
  }

  function draftNotice(p, farm) {
    const m = new Date().getMonth() + 1;
    return [
      `[방문 전 안내] ${p.title}`,
      '',
      `장소: ${farm.name} (${farm.region || '위치는 확정 문자로 안내'})`,
      `소요 시간: 약 ${p.duration_min}분, 시작 10분 전까지 도착해 주세요.`,
      `가져가는 것: ${p.harvest_amount || '수확물'}`,
      '',
      '준비물',
      ...prepItems(p, farm, m).map((x) => `· ${x}`),
      '',
      '안전 수칙',
      ...String(farm.safety_notes || '현장 진행자의 안내를 따라 주세요').split(/[,·\n]/).map((x) => x.trim()).filter(Boolean).map((x) => `· ${x}`),
      '· 어린이는 반드시 보호자와 함께해 주세요.',
      '',
      `시설: ${farm.facilities || '현장 확인'}`,
      `요금: 어른 ${fmt.won(p.price_adult)}, 어린이 ${fmt.won(p.price_child)}, 24개월 미만 무료`,
      '날씨·작황으로 진행이 어려우면 연기를 먼저 안내드리고, 어려우면 전액 환불합니다.',
      `문의: ${cfg.CONTACT_PHONE}`,
    ].join('\n');
  }

  function draftChecklist(p, farm, ctx) {
    const people = ctx.people || 0, kids = ctx.children || 0, infants = ctx.infants || 0, teams = ctx.teams || 0;
    const helpers = Math.max(1, Math.ceil(kids / 6));
    const youngKids = (ctx.ages || []).filter((a) => a < 7).length;
    const lines = [
      `[준비 체크리스트] ${p.title}${ctx.when ? ' · ' + ctx.when : ''}`,
      `예약 ${teams}팀 · 정원 계산 인원 ${people}명 (어린이 ${kids}명) · 24개월 미만 ${infants}명`,
      '',
      '인력',
      `☐ 진행자 1명`,
      `☐ 안전 보조 ${helpers}명 (어린이 6명당 1명)`,
      youngKids ? `☐ 7세 미만 ${youngKids}명: 낮은 가지·바구니 위주로 동선 따로 잡기` : null,
      '',
      '물품',
      `☐ 수확 바구니 ${teams}개 + 여분 2개`,
      `☐ 포장 상자·봉투 ${teams}개 (${p.harvest_amount || '수확량 기준'})`,
      `☐ 장갑 ${people}켤레`,
      p.crop === '감' ? `☐ 감따기 장대 ${Math.max(1, Math.ceil(teams / 2))}개 (성인 전용)` : `☐ 수확 가위 ${Math.max(1, Math.ceil(people / 3))}개 (성인 관리)`,
      '☐ 구급상자, 물티슈, 생수',
      '☐ 참가자 명단 출력 (현장 체크용)',
      '',
      '현장',
      `☐ 주차·화장실 점검 (${farm.facilities || '시설 확인'})`,
      '☐ 사다리·위험 구역 표시',
      '☐ D-1 리마인드 문자 발송, 농가 부모님께 인원 전달',
    ];
    return lines.filter((x) => x !== null).join('\n');
  }

  async function draft(kind, product, farm, ctx) {
    const ext = await callEndpoint('draft', { kind, product, farm, ctx: ctx || {} });
    if (ext && typeof ext.text === 'string' && ext.text.trim()) return { engine: ext.engine || 'external', text: ext.text };
    const text = kind === 'program' ? draftProgram(product, farm)
      : kind === 'notice' ? draftNotice(product, farm)
      : draftChecklist(product, farm, ctx || {});
    return { engine: ENGINE, text };
  }

  window.FarmAI = { recommend, draft, ENGINE };
})();
