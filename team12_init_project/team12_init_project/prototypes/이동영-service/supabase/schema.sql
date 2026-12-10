-- FarmCare 체험농장 운영 서비스: Supabase 데이터베이스 설정
-- Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여넣고 Run 을 누른다.
-- 여러 번 실행해도 안전하다. 표본 데이터는 farms 가 비어 있을 때만 들어간다.
--
-- 바탕: prototypes/정상섭 의 P0 (정원 잠금, 같은 번호 제한, 운영자 RLS)를
--       여러 농장·여러 상품·여러 회차로 넓히고, 예약 상태 기록과 AI 제안 승인을 더했다.
--
-- AI 기능
--   고객 맞춤 추천 : 고객이 조건을 입력하면 추천을 만든다 (recommendation_logs 에 기록)
--   운영 지원 초안 : AI가 안내문·체크리스트 초안을 만들고 운영자가 승인한다 (ai_suggestions 에 기록)

-- gen_random_uuid() 는 Postgres 13+ 기본 함수라 확장이 필요 없다.

-- 안전장치: 정상섭 님 프로토타입(slots·bookings 표)과 같은 Supabase 프로젝트에 실행하면 표가 섞이므로 멈춘다.
-- 이 서비스는 반드시 새 Supabase 프로젝트에 설치한다.
do $$
begin
  if to_regclass('public.slots') is not null
     or (to_regclass('public.bookings') is not null and not exists (
           select 1 from information_schema.columns
           where table_schema = 'public' and table_name = 'bookings' and column_name = 'session_id')) then
    raise exception '이 Supabase 프로젝트에는 다른 예약 프로토타입의 표가 있습니다. FarmCare 서비스는 새 Supabase 프로젝트에 설치해 주세요.';
  end if;
end $$;

-- ─────────────────────────────────────────────
-- 1. 테이블
-- ─────────────────────────────────────────────

-- 농장
create table if not exists public.farms (
  id            uuid primary key default gen_random_uuid(),
  created_at    timestamptz not null default now(),
  name          text not null check (char_length(name) between 1 and 60),
  region        text not null default '',
  farm_type     text not null default '전통 농가' check (farm_type in ('스마트팜', '전통 농가', '주말농장')),
  host_name     text not null default '',
  intro         text not null default '',
  facilities    text not null default '',
  safety_notes  text not null default '',
  active        boolean not null default true
);

-- 체험상품. status: draft(준비 중, 고객에게 안 보임) / open(판매 중) / closed(시즌 종료)
create table if not exists public.products (
  id                 uuid primary key default gen_random_uuid(),
  created_at         timestamptz not null default now(),
  farm_id            uuid not null references public.farms (id) on delete cascade,
  title              text not null check (char_length(title) between 1 and 80),
  crop               text not null default '',
  kind               text not null default '수확체험' check (kind in ('수확체험', '일손돕기', '주말농장')),
  season_start       date,
  season_end         date,
  duration_min       int  not null default 90 check (duration_min between 10 and 600),
  price_adult        int  not null default 0 check (price_adult >= 0),
  price_child        int  not null default 0 check (price_child >= 0),
  infant_free_months int  not null default 24 check (infant_free_months between 0 and 60),
  min_child_age      int  not null default 0 check (min_child_age between 0 and 18),
  harvest_amount     text not null default '',
  interests          text[] not null default '{}',
  description        text not null default '',
  program            jsonb not null default '[]'::jsonb,   -- [{ "min": 10, "title": "도착·안전교육", "desc": "한 줄 설명(선택)" }, ...]
  status             text not null default 'draft' check (status in ('draft', 'open', 'closed'))
);

-- 상세 화면용 칸 (위치 지도·사진). 이미 만든 프로젝트에 다시 실행해도 칸만 더해진다.
--   farms.address  : 네이버지도 검색에 그대로 넘기는 주소
--   farms.lat/lng  : 지도 핀과 카카오맵 길찾기 좌표 (비우면 지도 없이 주소와 버튼만 보임)
--   products.photos: [{ "src": "images/berry-basket.jpg", "caption": "수확한 딸기" }, ...] 첫 장이 대표 사진
alter table public.farms    add column if not exists address text not null default '';
alter table public.farms    add column if not exists lat double precision check (lat between -90 and 90);
alter table public.farms    add column if not exists lng double precision check (lng between -180 and 180);
alter table public.products add column if not exists photos jsonb not null default '[]'::jsonb
  check (jsonb_typeof(photos) = 'array');
--   farms.host_intro/host_photo: 상세 화면 "농장과 호스트"의 호스트 소개·사진 (사진은 본인 동의를 받은 것만)
--   farms.photos: 시설 사진 [{ "src": "images/farm-greenhouse-exterior.jpg", "caption": "온실 외관" }, ...]
alter table public.farms    add column if not exists host_intro text not null default '';
alter table public.farms    add column if not exists host_photo text not null default '';
alter table public.farms    add column if not exists photos jsonb not null default '[]'::jsonb
  check (jsonb_typeof(photos) = 'array');

-- 회차. capacity 는 인원(어른+어린이) 기준, 24개월 미만은 세지 않는다.
create table if not exists public.sessions (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products (id) on delete cascade,
  starts_at   timestamptz not null,
  capacity    int  not null default 12 check (capacity between 1 and 200),
  status      text not null default 'open' check (status in ('open', 'closed', 'cancelled'))
);
create index if not exists sessions_product_idx on public.sessions (product_id, starts_at);

-- 예약
--   pending(접수·승인 대기) / confirmed(확정) / cancel_requested(고객 취소 요청)
--   cancelled(취소) / attended(현장 참석) / no_show(불참)
create table if not exists public.bookings (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,                 -- 고객이 조회할 때 쓰는 6자리 예약번호
  created_at        timestamptz not null default now(),
  session_id        uuid not null references public.sessions (id),
  name              text not null check (char_length(name) between 1 and 30),
  phone             text not null check (phone ~ '^01[0-9]{8,9}$'),     -- 숫자만 저장
  adults            int  not null check (adults >= 1),                   -- 보호자 1명 이상
  children          int  not null default 0 check (children >= 0),
  infants           int  not null default 0 check (infants between 0 and 4),  -- 무료 영유아, 정원에서 제외
  child_ages        text not null default '',
  heard_from        text not null default '기타' check (heard_from in ('지인 소개', 'SNS', '맘카페·커뮤니티', '검색', '기타')),
  safety_agreed     boolean not null check (safety_agreed),
  privacy_agreed    boolean not null check (privacy_agreed),
  amount            int  not null default 0,
  status            text not null default 'pending'
                    check (status in ('pending', 'confirmed', 'cancel_requested', 'cancelled', 'attended', 'no_show')),
  status_changed_at timestamptz,
  cancel_reason     text not null default '',
  check (adults + children <= 10)
);
create index if not exists bookings_session_idx on public.bookings (session_id) where status <> 'cancelled';
create index if not exists bookings_phone_idx   on public.bookings (phone)      where status <> 'cancelled';

-- 예약 상태 기록 (누가 언제 무엇을 바꿨는지)
create table if not exists public.booking_events (
  id          bigint generated always as identity primary key,
  booking_id  uuid not null references public.bookings (id) on delete cascade,
  at          timestamptz not null default now(),
  from_status text,
  to_status   text not null,
  actor       text not null check (actor in ('customer', 'operator', 'system')),
  actor_email text not null default '',
  note        text not null default ''
);
create index if not exists booking_events_booking_idx on public.booking_events (booking_id, at);

-- 회차별 운영 실적
create table if not exists public.session_reports (
  session_id  uuid primary key references public.sessions (id) on delete cascade,
  revenue     int  not null default 0 check (revenue >= 0),
  cost        int  not null default 0 check (cost >= 0),
  burden      int  check (burden between 1 and 5),     -- 농가 운영 부담 (1 가벼움 ~ 5 무거움)
  notes       text not null default '',
  updated_at  timestamptz not null default now(),
  updated_by  text not null default ''
);

-- AI 제안 (AI가 초안, 운영자가 승인)
create table if not exists public.ai_suggestions (
  id          uuid primary key default gen_random_uuid(),
  created_at  timestamptz not null default now(),
  created_by  text not null default '',
  kind        text not null check (kind in ('program', 'notice', 'checklist')),
  product_id  uuid not null references public.products (id) on delete cascade,
  engine      text not null default 'rules-v1',         -- 규칙 기반 초안 또는 사용한 AI 모델 이름
  input       jsonb not null default '{}'::jsonb,
  draft       text not null,                           -- AI가 만든 원문 (수정하지 않고 남긴다)
  final_text  text not null default '',                -- 운영자가 승인한 최종본
  edited      boolean not null default false,          -- 운영자가 고쳤는지
  status      text not null default 'draft' check (status in ('draft', 'approved', 'rejected')),
  decided_at  timestamptz,
  decided_by  text not null default ''
);
create index if not exists ai_suggestions_product_idx on public.ai_suggestions (product_id, kind, status);

-- 고객 추천 기록 (고객 입력 → AI 추천)
create table if not exists public.recommendation_logs (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  input       jsonb not null default '{}'::jsonb,
  result      jsonb not null default '[]'::jsonb,
  chosen_product uuid
);

-- 운영자 명단
create table if not exists public.operators (
  email text primary key
);

-- ─────────────────────────────────────────────
-- 2. 권한 (RLS)
-- ─────────────────────────────────────────────

alter table public.farms               enable row level security;
alter table public.products            enable row level security;
alter table public.sessions            enable row level security;
alter table public.bookings            enable row level security;
alter table public.booking_events      enable row level security;
alter table public.session_reports     enable row level security;
alter table public.ai_suggestions      enable row level security;
alter table public.recommendation_logs enable row level security;
alter table public.operators           enable row level security;

-- 고객(anon)은 테이블을 직접 읽거나 쓰지 못한다. 아래 고객용 함수로만 다룬다.
revoke all on public.farms, public.products, public.sessions, public.bookings, public.booking_events,
              public.session_reports, public.ai_suggestions, public.recommendation_logs, public.operators
  from anon;

create or replace function public.is_operator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.operators
    where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;

create or replace function public.operator_email()
returns text
language sql
stable
as $$
  select coalesce(auth.jwt() ->> 'email', '');
$$;

-- 운영자가 직접 관리하는 표: 농장·상품·회차·실적·AI 제안
do $$
declare t text;
begin
  foreach t in array array['farms', 'products', 'sessions', 'session_reports', 'ai_suggestions'] loop
    execute format('drop policy if exists "operators manage %1$s" on public.%1$I', t);
    execute format('create policy "operators manage %1$s" on public.%1$I for all to authenticated
                    using (public.is_operator()) with check (public.is_operator())', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
  -- 운영자는 읽기만: 예약·상태 기록·추천 기록 (예약 상태는 set_booking_status 로만 바꾼다)
  foreach t in array array['bookings', 'booking_events', 'recommendation_logs'] loop
    execute format('drop policy if exists "operators read %1$s" on public.%1$I', t);
    execute format('create policy "operators read %1$s" on public.%1$I for select to authenticated
                    using (public.is_operator())', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;

-- ─────────────────────────────────────────────
-- 3. 공통 계산
-- ─────────────────────────────────────────────

-- 회차에 이미 잡힌 인원 (취소 제외, 24개월 미만 제외)
create or replace function public.session_taken(p_session_id uuid)
returns int
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(sum(adults + children), 0)::int
  from public.bookings
  where session_id = p_session_id and status <> 'cancelled';
$$;

-- ─────────────────────────────────────────────
-- 4. 고객용 함수
-- ─────────────────────────────────────────────

-- 판매 중·시즌 종료 상품과, 앞으로 열릴 회차의 남은 자리
create or replace function public.list_catalog()
returns json
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(json_agg(row_to_json(x) order by x.status, x.title), '[]'::json)
  from (
    select p.id, p.title, p.crop, p.kind, p.season_start, p.season_end, p.duration_min,
           p.price_adult, p.price_child, p.infant_free_months, p.min_child_age,
           p.harvest_amount, p.interests, p.description, p.program, p.photos, p.status,
           json_build_object('id', f.id, 'name', f.name, 'region', f.region, 'farm_type', f.farm_type,
                             'intro', f.intro, 'facilities', f.facilities, 'safety_notes', f.safety_notes,
                             'address', f.address, 'lat', f.lat, 'lng', f.lng,
                             'host_name', f.host_name, 'host_intro', f.host_intro, 'host_photo', f.host_photo,
                             'photos', f.photos) as farm,
           coalesce((
             select json_agg(json_build_object(
                      'id', s.id, 'starts_at', s.starts_at, 'capacity', s.capacity,
                      'remaining', greatest(s.capacity - public.session_taken(s.id), 0))
                    order by s.starts_at)
             from public.sessions s
             where s.product_id = p.id and s.status = 'open'
               and s.starts_at - interval '1 day' > now()
           ), '[]'::json) as sessions
    from public.products p
    join public.farms f on f.id = p.farm_id and f.active
    where p.status in ('open', 'closed')
  ) x;
$$;

-- 예약 접수. 마감·번호·중복·정원 확인과 저장을 한 번에 처리한다.
-- 두 사람이 동시에 마지막 자리를 신청해도 회차 잠금 때문에 한 명만 통과한다.
create or replace function public.create_booking(
  p_session_id     uuid,
  p_name           text,
  p_phone          text,
  p_adults         int,
  p_children       int,
  p_infants        int,
  p_child_ages     text,
  p_heard_from     text,
  p_safety_agreed  boolean,
  p_privacy_agreed boolean
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_phone   text := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');
  v_session public.sessions%rowtype;
  v_product public.products%rowtype;
  v_taken   int;
  v_active  int;
  v_code    text;
  v_amount  int;
  v_booking public.bookings%rowtype;
begin
  if v_phone !~ '^01[0-9]{8,9}$' then
    return json_build_object('ok', false, 'code', 'invalid_phone');
  end if;
  if coalesce(p_adults, 0) < 1 or coalesce(p_children, 0) < 0 then
    return json_build_object('ok', false, 'code', 'invalid');
  end if;
  if not coalesce(p_safety_agreed, false) or not coalesce(p_privacy_agreed, false) then
    return json_build_object('ok', false, 'code', 'not_agreed');
  end if;

  perform pg_advisory_xact_lock(hashtext('phone:' || v_phone));

  select * into v_session from public.sessions where id = p_session_id for update;
  if not found then
    return json_build_object('ok', false, 'code', 'bad_session');
  end if;
  select * into v_product from public.products where id = v_session.product_id;

  if v_session.status <> 'open' or v_product.status <> 'open'
     or now() > v_session.starts_at - interval '1 day' then
    return json_build_object('ok', false, 'code', 'closed');
  end if;

  if exists (select 1 from public.bookings
             where phone = v_phone and session_id = p_session_id and status <> 'cancelled') then
    return json_build_object('ok', false, 'code', 'duplicate');
  end if;

  select count(*) into v_active from public.bookings where phone = v_phone and status in ('pending', 'confirmed', 'cancel_requested');
  if v_active >= 3 then
    return json_build_object('ok', false, 'code', 'phone_limit');
  end if;

  v_taken := public.session_taken(p_session_id);
  if v_taken + p_adults + p_children > v_session.capacity then
    return json_build_object('ok', false, 'code', 'full',
                             'remaining', greatest(v_session.capacity - v_taken, 0));
  end if;

  loop
    v_code := (select string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
               from generate_series(1, 6));
    exit when not exists (select 1 from public.bookings where code = v_code);
  end loop;

  v_amount := p_adults * v_product.price_adult + p_children * v_product.price_child;

  insert into public.bookings
    (code, session_id, name, phone, adults, children, infants, child_ages, heard_from,
     safety_agreed, privacy_agreed, amount)
  values
    (v_code, p_session_id, trim(p_name), v_phone, p_adults, p_children, coalesce(p_infants, 0),
     left(coalesce(p_child_ages, ''), 60), coalesce(p_heard_from, '기타'),
     coalesce(p_safety_agreed, false), coalesce(p_privacy_agreed, false), v_amount)
  returning * into v_booking;

  insert into public.booking_events (booking_id, from_status, to_status, actor)
  values (v_booking.id, null, 'pending', 'customer');

  return json_build_object('ok', true, 'code', v_booking.code, 'amount', v_amount,
                           'starts_at', v_session.starts_at, 'title', v_product.title);
exception
  when check_violation or not_null_violation then
    return json_build_object('ok', false, 'code', 'invalid');
end;
$$;

-- 예약 조회 (전화번호 + 예약번호가 모두 맞아야 보인다)
create or replace function public.lookup_booking(p_phone text, p_code text)
returns json
language sql
stable
security definer
set search_path = public
as $$
  select json_build_object(
    'ok', true,
    'code', b.code, 'name', b.name, 'status', b.status, 'adults', b.adults, 'children', b.children,
    'infants', b.infants, 'amount', b.amount, 'created_at', b.created_at,
    'starts_at', s.starts_at, 'title', p.title, 'duration_min', p.duration_min,
    'farm', json_build_object('name', f.name, 'region', f.region, 'facilities', f.facilities,
                              'safety_notes', f.safety_notes),
    -- 운영자가 승인한 방문 안내만 고객에게 보인다
    'notice', (select a.final_text from public.ai_suggestions a
               where a.product_id = p.id and a.kind = 'notice' and a.status = 'approved'
               order by a.decided_at desc limit 1)
  )
  from public.bookings b
  join public.sessions s on s.id = b.session_id
  join public.products p on p.id = s.product_id
  join public.farms f on f.id = p.farm_id
  where b.phone = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
    and b.code = upper(trim(coalesce(p_code, '')))
  limit 1;
$$;

-- 고객 취소 요청 (바로 취소하지 않고 운영자가 확인한다)
create or replace function public.request_cancel(p_phone text, p_code text, p_reason text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
begin
  select * into v_booking from public.bookings
  where phone = regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g')
    and code = upper(trim(coalesce(p_code, '')))
  for update;
  if not found then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_booking.status not in ('pending', 'confirmed') then
    return json_build_object('ok', false, 'code', 'not_cancellable');
  end if;

  update public.bookings
  set status = 'cancel_requested', status_changed_at = now(), cancel_reason = left(coalesce(p_reason, ''), 200)
  where id = v_booking.id;

  insert into public.booking_events (booking_id, from_status, to_status, actor, note)
  values (v_booking.id, v_booking.status, 'cancel_requested', 'customer', left(coalesce(p_reason, ''), 200));

  return json_build_object('ok', true);
end;
$$;

-- 추천 기록 남기기 (개인정보 없이 조건과 결과만)
create or replace function public.log_recommendation(p_input jsonb, p_result jsonb)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.recommendation_logs (input, result)
  values (coalesce(p_input, '{}'::jsonb), coalesce(p_result, '[]'::jsonb));
$$;

-- ─────────────────────────────────────────────
-- 5. 운영자용 함수
-- ─────────────────────────────────────────────

-- 예약 상태 변경. 취소를 되살릴 때는 정원을 다시 확인한다. 모든 변경은 기록에 남긴다.
create or replace function public.set_booking_status(p_id uuid, p_status text, p_note text default '')
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_booking public.bookings%rowtype;
  v_session public.sessions%rowtype;
  v_taken   int;
begin
  if not public.is_operator() then
    return json_build_object('ok', false, 'code', 'forbidden');
  end if;
  if p_status not in ('pending', 'confirmed', 'cancel_requested', 'cancelled', 'attended', 'no_show') then
    return json_build_object('ok', false, 'code', 'invalid');
  end if;

  select * into v_booking from public.bookings where id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'code', 'not_found');
  end if;
  if v_booking.status = p_status then
    return json_build_object('ok', true);
  end if;

  if v_booking.status = 'cancelled' then
    select * into v_session from public.sessions where id = v_booking.session_id for update;
    v_taken := public.session_taken(v_booking.session_id);
    if v_taken + v_booking.adults + v_booking.children > v_session.capacity then
      return json_build_object('ok', false, 'code', 'full');
    end if;
  end if;

  update public.bookings set status = p_status, status_changed_at = now() where id = p_id;

  insert into public.booking_events (booking_id, from_status, to_status, actor, actor_email, note)
  values (p_id, v_booking.status, p_status, 'operator', public.operator_email(), left(coalesce(p_note, ''), 200));

  return json_build_object('ok', true);
end;
$$;

-- ─────────────────────────────────────────────
-- 6. 함수 실행 권한
-- ─────────────────────────────────────────────

revoke all on function public.is_operator()                 from public, anon;
revoke all on function public.operator_email()              from public, anon;
revoke all on function public.session_taken(uuid)           from public, anon;
revoke all on function public.set_booking_status(uuid, text, text) from public, anon;
revoke all on function public.list_catalog()                from public;
revoke all on function public.create_booking(uuid, text, text, int, int, int, text, text, boolean, boolean) from public;
revoke all on function public.lookup_booking(text, text)    from public;
revoke all on function public.request_cancel(text, text, text) from public;
revoke all on function public.log_recommendation(jsonb, jsonb) from public;

grant execute on function public.list_catalog()             to anon, authenticated;
grant execute on function public.create_booking(uuid, text, text, int, int, int, text, text, boolean, boolean) to anon, authenticated;
grant execute on function public.lookup_booking(text, text) to anon, authenticated;
grant execute on function public.request_cancel(text, text, text) to anon, authenticated;
grant execute on function public.log_recommendation(jsonb, jsonb) to anon, authenticated;
grant execute on function public.is_operator()              to authenticated;
grant execute on function public.operator_email()           to authenticated;
grant execute on function public.session_taken(uuid)        to authenticated;
grant execute on function public.set_booking_status(uuid, text, text) to authenticated;

-- ─────────────────────────────────────────────
-- 7. 표본 데이터 (farms 가 비어 있을 때만). 섭외한 농장 이름·가격은 확정 후 운영자 화면에서 고친다.
-- ─────────────────────────────────────────────

do $$
declare
  f_gam uuid; f_berry uuid; f_tomato uuid; f_weekend uuid;
  p_gam uuid; p_berry uuid; p_tomato uuid; p_help uuid;
  d date;
begin
  if exists (select 1 from public.farms) then
    return;
  end if;

  insert into public.farms (name, region, farm_type, host_name, intro, facilities, safety_notes)
  values ('단감 파일럿 농가', '지역 확인 필요', '전통 농가', '농가 부모님',
          '고령 부모님이 지켜온 단감 과수원. 손이 모자라 다 따지 못하던 감을 가족과 함께 수확합니다.',
          '주차 3대, 간이 화장실', '사다리 사용 금지, 장대는 성인만, 어린이는 보호자와 함께')
  returning id into f_gam;
  insert into public.farms (name, region, farm_type, intro, facilities, safety_notes)
  values ('보령 딸기 스마트팜', '충남 보령', '스마트팜',
          '온실에서 수경재배로 키운 딸기를 따고, 스마트팜 재배 방식을 둘러봅니다.',
          '온실 내부 통로, 주차장, 화장실', '온실 안 뛰지 않기, 재배 설비 만지지 않기')
  returning id into f_berry;
  insert into public.farms (name, region, farm_type, host_name, intro, facilities, safety_notes)
  values ('부여 방울토마토 스마트팜', '충남 부여', '스마트팜', '청년 농부',
          '귀농한 청년 농부가 운영하는 방울토마토 스마트팜.',
          '주차장, 화장실, 휴게 공간', '온실 고온 주의, 수확 가위는 성인과 함께')
  returning id into f_tomato;
  insert into public.farms (name, region, farm_type, intro, facilities)
  values ('대전 주말농장', '대전', '주말농장', '도심 가까이에서 내 텃밭을 가꾸는 주말농장.', '주차장, 농기구 대여')
  returning id into f_weekend;

  insert into public.products (farm_id, title, crop, kind, season_start, season_end, duration_min,
                               price_adult, price_child, harvest_amount, interests, description, program, status)
  values (f_gam, '가을 단감 수확 체험', '감', '수확체험', '2026-10-25', '2026-11-30', 90, 25000, 20000,
          '단감 1박스(약 5kg)', '{수확,농촌 이야기,자연}',
          '가족이 직접 감을 수확하고 감나무의 생장과 농촌 생활을 배우는 90분 체험.',
          '[{"min":10,"title":"도착·안전교육"},{"min":15,"title":"감나무와 농업 이야기"},{"min":35,"title":"가족 감 수확"},{"min":15,"title":"선별·포장"},{"min":15,"title":"사진·후기"}]',
          'closed')
  returning id into p_gam;
  insert into public.products (farm_id, title, crop, kind, season_start, season_end, duration_min,
                               price_adult, price_child, harvest_amount, interests, description, program, status)
  values (f_berry, '스마트팜 딸기 수확 체험', '딸기', '수확체험', '2026-12-01', '2027-05-31', 60, 20000, 18000,
          '딸기 500g', '{수확,스마트팜,요리}',
          '온실에서 딸기를 직접 따고 스마트팜 재배 방식을 살펴보는 60분 체험.',
          '[{"min":10,"title":"도착·안전교육","desc":"장갑과 바구니를 나눠 드려요"},{"min":10,"title":"스마트팜 둘러보기","desc":"온도·물을 자동으로 맞추는 장치를 봐요"},{"min":30,"title":"딸기 수확","desc":"딸기 500g을 담아 가요"},{"min":10,"title":"포장·사진"}]',
          'open')
  returning id into p_berry;
  insert into public.products (farm_id, title, crop, kind, season_start, season_end, duration_min,
                               price_adult, price_child, harvest_amount, interests, description, program, status)
  values (f_tomato, '청년농부와 방울토마토 수확', '방울토마토', '수확체험', '2026-12-01', '2027-06-30', 60, 18000, 15000,
          '방울토마토 1kg', '{수확,스마트팜,농촌 이야기}',
          '청년 농부의 귀농 이야기를 듣고 방울토마토를 수확하는 60분 체험.',
          '[{"min":10,"title":"도착·안전교육"},{"min":15,"title":"청년 농부 이야기","desc":"귀농한 이유와 스마트팜의 하루를 들어요"},{"min":25,"title":"방울토마토 수확","desc":"방울토마토 1kg을 담아 가요"},{"min":10,"title":"포장·사진"}]',
          'open')
  returning id into p_tomato;
  insert into public.products (farm_id, title, crop, kind, season_start, season_end, duration_min,
                               price_adult, price_child, harvest_amount, interests, description, program, status)
  values (f_tomato, '수확 후 포장·정리 일손 돕기', '방울토마토', '일손돕기', '2026-12-01', '2027-06-30', 120, 15000, 15000,
          '방울토마토 1kg + 농촌 밥상', '{일손 돕기,농촌 이야기}',
          '수확한 토마토 선별·포장과 온실 정리를 2시간 돕고 수확물과 밥상을 받는 체험. 만 10세 이상.',
          '[{"min":10,"title":"안전교육"},{"min":80,"title":"선별·포장·정리"},{"min":30,"title":"농촌 밥상"}]',
          'open')
  returning id into p_help;
  update public.products set min_child_age = 10 where id = p_help;
  insert into public.products (farm_id, title, crop, kind, season_start, season_end, duration_min,
                               price_adult, price_child, harvest_amount, interests, description, status)
  values (f_weekend, '내 텃밭 가꾸기 (봄 시즌)', '채소', '주말농장', '2027-03-01', '2027-06-30', 120, 0, 0,
          '수확한 채소', '{텃밭,자연}', '봄 시즌 분양 준비 중', 'draft');

  -- 위치·사진 표본. 주소·좌표는 시·군청 부근의 표본 값이니 섭외한 농장 주소로 바꾼다. 단감 농가는 지역 미정이라 비워 둔다.
  update public.farms set address = '충청남도 보령시', lat = 36.3334, lng = 126.6127 where id = f_berry;
  update public.farms set address = '충청남도 부여군', lat = 36.2757, lng = 126.9097 where id = f_tomato;
  update public.farms set address = '대전광역시 서구', lat = 36.3504, lng = 127.3845 where id = f_weekend;
  -- 사진은 위키미디어 공용의 예시 사진 (출처: credits.html). 실제 농장 사진을 받으면 운영자 화면에서 바꾼다.
  update public.products set photos = '[{"src":"images/persimmon-sky.jpg","caption":"잘 익은 단감"},{"src":"images/persimmon-tree.jpg","caption":"감이 가득 달린 나무"}]' where id = p_gam;
  update public.products set photos = '[{"src":"images/berry-greenhouse-field.jpg","caption":"하우스 딸기밭"},{"src":"images/berry-hanging.jpg","caption":"빨갛게 익은 딸기"},{"src":"images/berry-basket.jpg","caption":"수확한 딸기"}]' where id = p_berry;
  update public.products set photos = '[{"src":"images/tomato-vine.jpg","caption":"방울토마토"},{"src":"images/tomato-greenhouse.jpg","caption":"토마토 온실"},{"src":"images/tomato-bowl.jpg","caption":"수확한 방울토마토"}]' where id = p_tomato;
  update public.products set photos = '[{"src":"images/tomato-bowl.jpg","caption":"수확한 방울토마토 선별"},{"src":"images/tomato-plants.jpg","caption":"방울토마토"}]' where id = p_help;

  -- 호스트·시설 표본. 호스트 사진은 비워 두고(이름 첫 글자로 표시), 실제 호스트 동의를 받은 사진으로 채운다.
  update public.farms set host_intro = '오랫동안 단감 과수원을 지켜 온 부모님이 감 따는 법과 과수원 이야기를 들려 드려요.',
    photos = '[{"src":"images/farm-persimmon-orchard.jpg","caption":"단감 과수원"},{"src":"images/farm-persimmon-garden.jpg","caption":"감나무 밭"}]' where id = f_gam;
  update public.farms set host_name = '스마트팜 농부', host_intro = '온실의 온도와 물을 데이터로 관리하는 농부가 스마트팜 재배 방식을 설명해 드려요.',
    photos = '[{"src":"images/farm-greenhouse-exterior.jpg","caption":"온실 외관"},{"src":"images/berry-hanging.jpg","caption":"온실 안 통로"}]' where id = f_berry;
  update public.farms set host_intro = '귀농해 스마트팜을 시작한 청년 농부가 방울토마토 키우는 법과 귀농 이야기를 들려 드려요.',
    photos = '[{"src":"images/farm-greenhouse-aerial.jpg","caption":"온실 단지 전경"},{"src":"images/tomato-greenhouse.jpg","caption":"토마토 온실 내부"}]' where id = f_tomato;

  -- 딸기·토마토: 12/19부터 매주 토·일 회차
  for d in select generate_series(date '2026-12-19', date '2027-01-31', interval '1 day')::date loop
    if extract(isodow from d) in (6, 7) then
      insert into public.sessions (product_id, starts_at, capacity) values
        (p_berry,  (d + time '10:00') at time zone 'Asia/Seoul', 12),
        (p_berry,  (d + time '14:00') at time zone 'Asia/Seoul', 12),
        (p_tomato, (d + time '11:00') at time zone 'Asia/Seoul', 10);
      if extract(isodow from d) = 6 then
        insert into public.sessions (product_id, starts_at, capacity)
        values (p_help, (d + time '13:00') at time zone 'Asia/Seoul', 6);
      end if;
    end if;
  end loop;
end $$;

-- ─────────────────────────────────────────────
-- 8. 운영자 이메일 등록 (실제 운영자 이메일로 바꾼 뒤 실행)
-- ─────────────────────────────────────────────
-- insert into public.operators (email) values
--   ('operator1@example.com'),
--   ('operator2@example.com')
-- on conflict do nothing;
