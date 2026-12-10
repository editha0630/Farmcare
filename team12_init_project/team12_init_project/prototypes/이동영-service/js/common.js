// 화면에서 함께 쓰는 도구. 사용자 입력은 항상 textContent 로 넣는다 (innerHTML 금지).
(function () {
  const $ = (id) => document.getElementById(id);

  function el(tag, props, children) {
    const node = document.createElement(tag);
    Object.entries(props || {}).forEach(([k, v]) => {
      if (v === undefined || v === null || v === false) return;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else if (k === 'dataset') Object.assign(node.dataset, v);
      else if (v === true) node.setAttribute(k, '');
      else node.setAttribute(k, v);
    });
    [].concat(children || []).forEach((c) => {
      if (c === null || c === undefined || c === false) return;
      node.append(c instanceof Node ? c : document.createTextNode(String(c)));
    });
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); return node; }

  function kstParts(iso) {
    const parts = {};
    new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(iso)).forEach((p) => { parts[p.type] = p.value; });
    return parts;
  }

  const fmt = {
    won: (n) => (Number(n) || 0).toLocaleString('ko-KR') + '원',
    when(iso) { const p = kstParts(iso); return `${p.month}월 ${p.day}일(${p.weekday}) ${p.hour}:${p.minute}`; },
    day(iso) { const p = kstParts(iso); return `${p.month}/${p.day}(${p.weekday})`; },
    time(iso) { const p = kstParts(iso); return `${p.hour}:${p.minute}`; },
    date(iso) { const p = kstParts(iso); return `${p.year}. ${p.month}. ${p.day}.`; },
    phone(p) {
      const d = String(p || '');
      return d.length === 11 ? `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}` : d;
    },
    season(s, e) {
      if (!s && !e) return '';
      const f = (d) => { const [y, m] = String(d).split('-'); return `${y}년 ${Number(m)}월`; };
      return `${s ? f(s) : ''} ~ ${e ? f(e) : ''}`;
    },
  };

  const STATUS = {
    pending:          { label: '승인 대기', tone: 'warn' },
    confirmed:        { label: '예약 확정', tone: 'ok' },
    cancel_requested: { label: '취소 요청', tone: 'warn' },
    cancelled:        { label: '취소', tone: 'muted' },
    attended:         { label: '참석', tone: 'ok' },
    no_show:          { label: '불참', tone: 'bad' },
  };

  const ERRORS = {
    closed: '이 회차는 신청이 마감되었습니다. 다른 회차를 골라 주세요. (체험 하루 전 마감)',
    full: '방금 이 회차의 자리가 부족해졌습니다. 다른 회차를 골라 주세요.',
    duplicate: '이 전화번호로 같은 회차에 이미 신청하셨습니다. 예약 조회에서 확인해 주세요.',
    phone_limit: '이 전화번호로 진행 중인 예약이 3건 있습니다. 변경은 문의 번호로 연락해 주세요.',
    invalid_phone: '휴대폰 번호를 다시 확인해 주세요. (예: 010-1234-5678)',
    not_agreed: '안전 수칙과 개인정보 수집에 모두 동의해야 신청할 수 있습니다.',
    invalid: '입력한 내용을 다시 확인해 주세요.',
    bad_session: '회차를 다시 골라 주세요.',
    not_found: '예약을 찾을 수 없습니다. 전화번호와 예약번호를 확인해 주세요.',
    not_cancellable: '이미 취소되었거나 체험이 끝난 예약은 취소 요청을 할 수 없습니다.',
    forbidden: '운영자로 등록된 계정만 할 수 있습니다.',
    network: '저장하지 못했습니다. 인터넷 연결을 확인하고 다시 시도해 주세요.',
  };

  function toast(msg) {
    let t = $('toast');
    if (!t) { t = el('div', { id: 'toast', class: 'toast', role: 'status' }); document.body.append(t); }
    t.textContent = msg; t.hidden = false;
    clearTimeout(toast._t); toast._t = setTimeout(() => { t.hidden = true; }, 2600);
  }

  function statusBadge(status) {
    const s = STATUS[status] || { label: status, tone: 'muted' };
    return el('span', { class: `badge badge-${s.tone}`, text: s.label });
  }

  const normalizePhone = (raw) => String(raw || '').replace(/[^0-9]/g, '');
  const headcount = (b) => (Number(b.adults) || 0) + (Number(b.children) || 0);

  // 사진 주소: 이 폴더의 images/ 아래 파일이나 https 주소만 쓴다. 그 밖의 값은 빈 문자열.
  const safeImage = (src) => {
    const s = String(src || '').trim();
    return /^(images\/[\w./-]+|https:\/\/[^\s"'<>]+)$/i.test(s) && !s.includes('..') ? s : '';
  };

  // 농장 위치: 지도(OpenStreetMap)와 길찾기 링크. 좌표가 없으면 map 은 null.
  function place(farm) {
    const f = farm || {};
    const lat = Number(f.lat), lng = Number(f.lng);
    const hasPos = f.lat !== null && f.lat !== undefined && f.lat !== '' && f.lng !== null && f.lng !== undefined && f.lng !== ''
      && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const address = String(f.address || '').trim();
    const name = String(f.name || '농장').replace(/[,/]/g, ' ').trim();
    const q = encodeURIComponent;
    return {
      address,
      map: hasPos ? `https://www.openstreetmap.org/export/embed.html?bbox=${lng - 0.012},${lat - 0.007},${lng + 0.012},${lat + 0.007}&layer=mapnik&marker=${lat},${lng}` : null,
      osm: hasPos ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}` : null,
      // 카카오맵: 좌표가 있으면 그 위치로 길찾기, 없으면 주소 검색
      kakao: hasPos ? `https://map.kakao.com/link/to/${q(name)},${lat},${lng}` : (address ? `https://map.kakao.com/link/search/${q(address)}` : null),
      // 네이버지도: 입력한 주소를 그대로 검색
      naver: address ? `https://map.naver.com/p/search/${q(address)}` : null,
    };
  }

  window.FC = { $, el, clear, fmt, STATUS, ERRORS, toast, statusBadge, normalizePhone, headcount, safeImage, place };
})();
