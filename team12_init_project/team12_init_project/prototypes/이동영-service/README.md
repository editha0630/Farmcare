# FarmCare 체험농장 운영 서비스 — 팀 공유 초안

정상섭 님 P0 예약 프로토타입(`prototypes/정상섭`)을 바탕으로, 팀 PPT 9쪽의 MVP를 한 서비스로 넓힌 초안입니다.
고객 화면과 운영자 화면 **모두 웹 페이지**이고, Supabase를 연결하면 하나의 예약 DB를 같이 씁니다.
Supabase를 연결하기 전에는 데모 모드로 돌아가며, 이때는 데이터가 각자 브라우저에만 저장됩니다 (다른 사람·다른 브라우저와 공유되지 않음).
크롬 익스텐션 포장은 다음 단계에서 따로 검증합니다.

> 팀 논의용 초안입니다. 농장 이름·가격·회차는 표본 값이니 확정되면 운영자 화면에서 고치면 됩니다.

## 들어 있는 것

| PPT 9쪽 MVP | 어디서 | 상태 |
|---|---|---|
| 고객: 홈 (서비스 소개·지금 예약할 수 있는 체험·진행 순서) | `index.html#/` | 초안 |
| 고객: 체험 목록·상세 | `index.html#/list` | 완료 |
| 고객: 상세의 사진·프로그램 표·농장과 호스트·오시는 길 | 사진 3칸, 시간대별 프로그램 표, 호스트 소개·시설 사진, OpenStreetMap 지도 + 카카오맵 길찾기·네이버지도 검색 | 완료 (위키미디어 공용 예시 사진 — 출처 `credits.html`, 시군청 부근 표본 좌표) |
| 고객: AI 체험 추천·이유 | `index.html` 상단, `js/ai.js` `recommend()` | 규칙 기반 완료 |
| 고객: 회차·인원 선택, 예약 접수 | `index.html` 예약 신청 | 완료 |
| 고객: 예약 조회·취소 요청 | `index.html#/my` (휴대폰 번호 + 6자리 예약번호) | 완료 |
| 고객: 방문 전 안내 | 예약 조회 화면 (운영자가 승인한 안내문만 보임) | 완료 |
| 운영자: 농장·상품·일정 등록 | `admin.html` 농장·상품·일정 탭 (주말 일괄 회차 추가 포함) | 완료 |
| 운영자: 정원·잔여석 관리 | 회차별 예약 인원/정원 막대 | 완료 |
| 운영자: 예약 확인·승인·취소 | 예약 관리 탭 (처리 필요 목록, 상태 기록) | 완료 |
| 운영자: 참가자 명단·현장 체크 | 현장 명단 탭 (참석/불참, 인쇄) | 완료 |
| 운영자: 운영 실적 기록 | 운영 기록 탭 (매출·비용·농가 부담·메모) | 완료 |
| 시스템: DB·권한 관리 | `supabase/schema.sql` (RLS, 운영자 명단) | 완료 |
| 시스템: 중복·초과 예약 방지 | `create_booking` (회차 잠금, 같은 회차 중복 금지, 번호당 3건) | 완료 |
| 시스템: 예약 확정·상태 기록 | `booking_events` 표 | 완료 |
| 시스템: 개인정보 보호·접근 제어 | 고객은 함수로만 접근, 조회는 번호+예약번호 둘 다 필요 | 완료 |
| 시스템: AI API 서버 연계 | `config.js` 의 `AI_ENDPOINT` | 자리만 마련 |
| 결제 | 확정 문자로 계좌 안내 (스펙대로) | 다음 단계 |
| 문자 자동 발송 | 운영자가 직접 발송 | 다음 단계 |

정책: 24개월 미만은 무료이고 정원에서도 빠집니다. 고객 신청은 체험 하루 전에 자동 마감됩니다. 정원은 어른+어린이 인원 기준입니다.

## AI 기능

| 기능 | 하는 일 | 결정은 누가 | 남는 기록 |
|---|---|---|---|
| 고객 맞춤 추천 | 고객이 시기·인원·아이 나이·관심·예산을 넣으면 **지금 열린 회차만** 걸러 추천과 이유를 보여 준다 | 고객이 직접 고른다 | `recommendation_logs` (개인정보 없이 조건과 결과만) |
| 운영 지원 초안 | 프로그램안·방문 전 안내문·준비 체크리스트 초안을 만든다 | 운영자가 고치거나 승인·반려한다. **승인 전에는 고객에게 안 보인다** | `ai_suggestions` (AI 원문, 최종본, 수정 여부, 승인자) |

운영자 대시보드의 "AI 사용 현황"에 추천 요청 수, AI 초안 검토 대기·승인·반려 수, **승인한 초안 중 운영자가 고쳐서 쓴 비율**이 나옵니다.
고쳐서 쓴 비율이 높으면 AI 초안이 현장과 맞지 않는다는 뜻이고, 낮으면 검토를 줄여도 되는지 이야기해 볼 근거가 됩니다.

지금 AI는 **규칙 기반 엔진(rules-v1)** 입니다. 등록된 데이터만 쓰고 날씨·작황은 예측하지 않습니다 (PPT 8쪽 원칙). LLM을 붙이려면 `AI_ENDPOINT`에 서버 주소를 넣으면 되고, 서버가 실패하면 규칙 엔진으로 돌아옵니다.

## 폴더

```
farmcare-service/
├── index.html          고객 화면 (체험 찾기·예약·조회)
├── admin.html          운영자 화면
├── css/style.css
├── CLAUDE.md           Claude Code 작업 규칙
├── images/             체험 사진 (지금은 위키미디어 공용 예시 사진. 실제 농장 사진을 넣고 운영자 화면에서 경로 지정)
├── credits.html        사진 출처·라이선스 (CC BY·CC BY-SA 사진은 저작자 표시가 필요하니 사진을 바꾸면 여기도 고친다)
├── vendor/             Supabase 라이브러리 (CDN 대신 폴더에 포함)
├── js/config.js        ★ 직접 고치는 파일 (Supabase 주소·키, 고객 화면 주소, 문의 번호, AI 서버)
├── js/common.js        화면 공통 도구
├── js/api.js           저장소 (Supabase 모드 / 데모 모드, 같은 규칙)
├── js/ai.js            AI 엔진 (고객 맞춤 추천, 운영 지원 초안)
├── js/customer.js      고객 화면 동작
├── js/admin.js         운영자 화면 동작
└── supabase/schema.sql Supabase에 한 번 붙여넣을 DB 설정 (표본 농장·상품·회차 포함)
```

## 1. 내 컴퓨터에서 데모 모드로 보기

1. VS Code로 이 폴더를 엽니다.
2. 터미널에서 `python -m http.server 8010` (또는 Live Server).
3. 고객 화면 http://localhost:8010/index.html · 운영자 화면 http://localhost:8010/admin.html
4. 데모 운영자 계정 `demo@farmcare.test` / `demo1234`
5. 데모 데이터는 이 브라우저에만 저장됩니다. 운영자 화면 맨 위 **표본 데이터로 초기화** 버튼으로 되돌릴 수 있습니다.

## 2. Supabase 연결 (실제 운영용)

정상섭 님 README의 2단계와 같습니다. 다른 점만 적습니다.

1. supabase.com 에서 New project (Region: Northeast Asia (Seoul)).
2. **SQL Editor → New query** 에 `supabase/schema.sql` 전체를 붙여넣고 Run. 농장 4곳, 체험 5개, 12/19부터 주말 회차가 표본으로 들어갑니다. **반드시 새 프로젝트**에 설치합니다. 상섭 님 프로토타입과 표 이름(bookings)이 겹쳐서, 같은 프로젝트에 실행하면 schema.sql 이 스스로 멈춥니다.
3. **Authentication → Allow new users to sign up 끄기.**
4. **Authentication → Users → Add user** 로 운영자 계정을 만들고 (Auto Confirm 체크), SQL Editor에서
   ```sql
   insert into public.operators (email) values ('운영자@이메일') on conflict do nothing;
   ```
5. **Project Settings → API** 의 Project URL 과 anon public 키를 `js/config.js` 에 붙여넣습니다. service_role 키는 절대 넣지 않습니다.
6. 새로고침해서 맨 위 "데모 모드" 띠가 사라지면 연결된 것입니다. 띠가 남아 있으면 브라우저가 예전 `config.js`를 기억하는 것이니 **Ctrl + Shift + R** 로 새로고침합니다.
   - 운영자 계정이 Users 에 있는데 "운영자로 등록되지 않은 계정"이 나오면, 이메일을 손으로 치지 말고 SQL Editor에서
     `insert into public.operators (email) select email from auth.users on conflict do nothing;` 로 넣습니다.

## 3. 웹에 올리기 (Vercel)

지금 공개 주소: **https://farmcare-service.vercel.app** · 운영자는 **https://farmcare-service.vercel.app/admin.html**

빌드 없는 정적 사이트라 이 폴더를 그대로 올립니다. `.vercelignore` 에 적힌 `CLAUDE.md`, `README.md`, `supabase/`, `.vercel`, `.env*` 는 올라가지 않습니다.

화면을 고친 뒤 다시 올릴 때 (이 폴더에서):
```
npx vercel login          # 처음 한 번 (브라우저 승인 후 터미널에 Success 가 뜰 때까지 기다린다)
npx vercel --prod         # 배포. farmcare-service.vercel.app 이 새 버전을 가리킨다
```
`vercel` 이 만드는 `.vercel/`, `.env.local` 은 계정 연결 정보라 `.gitignore` 로 저장소에 올리지 않습니다.

## 4. 이미 해 본 점검

- **DB (schema.sql)**: Postgres에서 Supabase 권한 구조(anon/authenticated, auth.jwt)를 흉내 내고 28가지를 확인. 두 번 실행해도 안전, 고객은 예약 표를 직접 못 읽음, 같은 회차 중복·정원 초과·잘못된 번호·동의 누락 차단, 정원에 딱 맞는 예약은 통과, 취소된 자리 재사용, 되살릴 때 정원 재확인, 상태 기록 4건 누적, 승인한 안내문만 고객에게 보임, 운영자 아닌 계정은 읽기·쓰기 불가.
- **화면 (데모 모드)**: 브라우저 자동 점검 22가지. 추천 → 상세 → 신청(회차·동의 누락 차단) → 예약번호 → 운영자 확정 → AI 안내문 수정·승인 → 고객 조회에 안내문 노출 → 고객 취소 요청 → 운영자 목록 → 현장 참석 체크 → 새 체험·주말 회차 추가 → 고객 화면 노출 → 운영 기록 저장. 스크립트 오류 없음.
- **실제 Postgres + PostgREST(Supabase가 쓰는 API 계층)**: 고객 권한으로 체험 목록은 보이고 예약 표는 막히는 것 확인.
- **아직 못 한 것**: 실제 Supabase 클라우드 프로젝트에 연결해 고객 화면과 운영자 화면을 함께 돌리는 점검(로그인, 동시 신청 포함). 연결 후 상섭 님 README의 3단계 테스트를 그대로 해 주세요.

## 다음에 정할 것

- 농장 이름·지역·가격 확정 (감농장 지역, 25,000원 가정 유지 여부)
- 결제 방식과 확정 문자 자동 발송 (P1)
- AI: 어떤 AI 초안을 운영자 승인 없이 내보내도 될지, 추천에 LLM을 붙일지
- 개인정보 보유 기간 문구 확정 (지금은 "체험 후 3개월 뒤 파기")
