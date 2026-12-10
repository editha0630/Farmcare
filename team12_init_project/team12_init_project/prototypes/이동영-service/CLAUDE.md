# FarmCare 체험농장 운영 서비스 — 작업 규칙

이 폴더에서 Claude Code가 작업할 때 지키는 규칙입니다.

## 무엇인가
- 고객 화면 `index.html`(체험 찾기·예약·조회)과 운영자 화면 `admin.html`(예약 승인·현장 명단·상품/회차·운영 기록·AI 운영지원)을 **둘 다 웹 페이지**로 제공한다.
- 두 화면은 같은 저장소를 쓴다. `js/config.js`에 Supabase 주소·키가 있으면 Supabase, 없으면 브라우저 저장소(데모 모드).
- 농장 호스트용 **크롬 익스텐션**은 `extension/` 폴더에 있다 (웹 화면은 그대로 두고 따로 만든 것).
  - 팝업(`popup.html/js/css`): 처리할 예약(승인 대기·취소 요청) 확정·취소, 다가오는 체험 명단, 당일 참석·불참 체크, 농장 고르기.
  - `background.js`: 1분마다 처리할 예약 수를 툴바 아이콘 숫자로 보여 준다.
  - `extension/app/` 은 `extension/sync.ps1` 이 원본(`admin.html`, `css/`, `js/`, `vendor/`)에서 복사한 것이다. **app/ 안은 직접 고치지 않는다.** 원본을 고친 뒤 `sync.ps1` 을 실행해 같이 커밋한다.
  - 상태 전환은 운영자 화면(`admin.js`의 ACTIONS)과 같게 유지한다. 바꾸면 `popup.js` 의 ACTIONS 도 바꾼다.
  - 익스텐션 규칙(Manifest V3): 외부 코드·CDN 금지, HTML 안 스크립트 금지, 팝업에서 `prompt`/`confirm` 금지. `host_permissions` 는 이 서비스의 Supabase 주소 하나만.
  - Supabase 주소를 바꾸면 `manifest.json` 의 `host_permissions` 도 바꾼다.

## 기술 규칙
- 빌드 도구 없이 HTML·CSS·JS 파일만 쓴다. npm 패키지·프레임워크를 새로 들이지 않는다.
- 외부 CDN을 쓰지 않는다. Supabase 라이브러리는 `vendor/supabase.js`(+`vendor/591.supabase.js`)를 쓴다.
- 사용자 입력은 `textContent`로만 넣는다. `innerHTML`에 사용자 데이터를 넣지 않는다. 인라인 `onclick` 속성을 쓰지 않는다(`addEventListener` 사용).
- 화면 문구는 한국어, 짧고 쉬운 말로 쓴다.

## 규칙을 바꿀 때 (중요)
예약 규칙(정원, 마감, 중복, 번호당 건수, 상태 전환, 24개월 미만 무료)은 **세 군데에 똑같이** 있다. 하나를 바꾸면 셋 다 바꾼다.
1. `supabase/schema.sql` — 실제 운영 규칙 (함수 `create_booking`, `set_booking_status` 등)
2. `js/api.js` 의 데모 모드 — 같은 규칙을 브라우저에서 흉내 냄
3. `js/common.js` 의 `ERRORS` — 고객에게 보이는 안내 문구

`schema.sql`은 여러 번 실행해도 안전해야 한다 (`create ... if not exists`, `create or replace`, `drop policy if exists`).

화면에 보일 칸(농장 주소·좌표, 체험 사진, 프로그램 설명 등)을 더할 때는 두 군데를 같이 바꾼다.
1. `supabase/schema.sql` — `alter table ... add column if not exists`, `list_catalog`가 그 칸을 돌려주게, 표본 데이터
2. `js/api.js` 의 데모 표본(`seed`) — 같은 값

지도는 OpenStreetMap iframe(키 없음)이고, 길찾기는 카카오맵(좌표)·네이버지도(주소 검색) 링크다. 지도 SDK 스크립트는 넣지 않는다.
사진은 `images/` 폴더 파일이나 https 주소만 쓴다 (`FC.safeImage`).
남이 찍은 사진은 이용 허가(CC0·퍼블릭 도메인·CC BY·CC BY-SA)가 확인된 것만 넣고, `credits.html`에 원본·저작자·라이선스를 적는다. 얼굴이 알아보이는 사람 사진은 피한다.

## 보안
- `service_role` 키는 절대 파일에 넣지 않는다. `anon` 키만 `config.js`에 넣는다.
- 고객(anon)은 표를 직접 읽지 못하고 `list_catalog`, `create_booking`, `lookup_booking`, `request_cancel`, `log_recommendation` 함수로만 접근한다. 이 원칙을 깨는 변경은 하지 않는다.

## 손으로 하는 점검 (변경 후 매번)
데모 모드에서 `python -m http.server 8010` 후:
1. 고객: 홈에 지금 예약할 수 있는 체험 3개가 보인다. "체험 찾기" 목록에 판매 중 3개 + 시즌 종료 1개가 보이고, 준비 중 상품은 안 보인다.
2. 고객: 추천 받기(아이 나이 5, 관심 스마트팜) → 추천 이유가 보이고, 만 10세 이상 체험은 제외 안내가 나온다.
3. 고객: 회차를 고르지 않거나 동의를 안 하면 신청이 막힌다.
4. 고객: 신청 완료 → 6자리 예약번호가 나온다.
5. 운영자(`demo@farmcare.test` / `demo1234`): 예약 관리에 방금 신청이 보이고, 확정하면 상태 기록이 남는다.
6. 운영자: AI 운영지원에서 방문 전 안내문 초안 → 내용 수정 → 승인.
7. 고객: 예약 조회(번호+예약번호)에 "예약 확정"과 승인한 안내문이 보인다. 취소 요청이 된다.
8. 운영자: 현장 명단에서 참석 체크, 운영 기록 저장이 된다.

## 팀 저장소 규칙 (다른 팀원 작업과 꼬이지 않게)
- 이 폴더의 저장소 경로는 `team12_init_project/team12_init_project/prototypes/이동영-service` 이다. 이 폴더 밖(다른 팀원 폴더, `docs/`, 저장소 루트 파일)은 읽기만 하고 고치지 않는다.
- `git add .` / `git add -A` 금지. 항상 이 폴더 경로만 지정해서 add 한다.
- 커밋 전에 `git diff --cached --name-only` 결과가 모두 이 폴더 경로로 시작하는지 확인한다. 아니면 멈춘다.
- 올리기 전에 `git pull --rebase origin main`. 충돌이 나면 멈추고 사람에게 알린다. `push --force`, `reset --hard`, 남의 파일 삭제 금지.
- 로컬 서버는 8010 포트를 쓴다 (정상섭 님 프로토타입은 8000).
- 데모 저장 키는 `farmcare-service-demo-v1` 로 다른 프로토타입과 다르다. 바꾸지 않는다.
- Supabase는 이 서비스 전용 새 프로젝트를 쓴다. schema.sql 은 다른 프로토타입 표가 있으면 실행을 멈춘다.
- 커밋 메시지는 "이동영: " 으로 시작하고, 무엇을 바꿨는지 한국어 한 줄로 쓴다.
