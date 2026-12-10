// 이 파일만 고치면 된다.
window.APP_CONFIG = {
  // Supabase 대시보드 → Project Settings → API 에서 복사한다.
  // 둘 다 비워두면 "데모 모드": 데이터가 이 브라우저에만 저장된다.
  SUPABASE_URL: 'https://rfxkeqxrnxieughhdeqc.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_2jGidFWBjat4gSc4NhgXWw_FCK0Jxi-',

  // (선택) 외부 AI 서버 주소. 비워두면 브라우저 안의 규칙 기반 엔진(rules-v1)을 쓴다.
  // 주소를 넣으면 POST { task, input, candidates } 를 보내고 { text } 또는 { items } 를 받는다.
  AI_ENDPOINT: '',

  // 고객 예약 화면의 웹 주소. 운영자 화면의 "고객 화면 열기"가 이 주소로 간다.
  // 비워두면 같은 폴더의 index.html 을 연다.
  CUSTOMER_URL: 'https://farmcare-service.vercel.app',

  SERVICE_NAME: 'FarmCare',
  CONTACT_PHONE: '010-0000-0000',   // 고객 문의 번호 (실제 번호로 바꾼다)

  // 데모 모드 운영자 계정 (Supabase 모드에서는 쓰이지 않음)
  DEMO_OPERATOR: { email: 'demo@farmcare.test', password: 'demo1234' },
};
