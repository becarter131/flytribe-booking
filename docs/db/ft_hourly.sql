-- 時間貸し利用（2026-12-20・試作）。
-- 1時間の枠ごとに複数人が予約する。料金は予約時に確定し、人数に応じた還元と一番乗りボーナスは
-- 利用日の翌朝にポイントで付ける。金額はすべて税込。
-- 金額の定数（2750 / 2200 / 220 / 330 / 5段階）は src/lib/hourly.ts と同じ値。変えるときは両方直す

-- 会員: 卒業生の印・試作の利用許可・利用停止・公開する項目の初期値
alter table ft_users
  add column if not exists is_graduate boolean not null default false,
  add column if not exists hourly_tester boolean not null default false,
  add column if not exists hourly_blocked boolean not null default false,
  add column if not exists show_profile boolean not null default false,
  add column if not exists nickname text,
  add column if not exists aircraft text,
  add column if not exists purpose text;

-- 営業日。start_hour 以上 end_hour 未満の各時が1枠
create table if not exists ft_hourly_days (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  start_hour integer not null default 9 check (start_hour between 0 and 23),
  end_hour integer not null default 16 check (end_hour between 1 and 24),
  capacity integer not null default 15 check (capacity >= 1),
  theme text,                                   -- その日の催し（任意）
  closed_hours integer[] not null default '{}', -- 中止にした枠
  created_at timestamptz not null default now(),
  check (end_hour > start_hour)
);

-- 予約（1回の申込）
create table if not exists ft_hourly_bookings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references ft_users(id),
  date date not null,
  status text not null default 'active' check (status in ('active', 'cancelled')),
  unit_price integer not null,                  -- 1時間の料金（予約時点・税込）
  points_used integer not null default 0,
  paid_amount integer not null default 0,       -- カードで払う額（税込）
  payment_mode text not null default 'test',    -- test = 実際の請求なし
  show_profile boolean not null default false,  -- ほかの会員に見せるか
  nickname text,
  aircraft text,
  purpose text,
  comment text,
  created_at timestamptz not null default now()
);
create index if not exists ft_hourly_bookings_user on ft_hourly_bookings (user_id, date);

-- 予約の枠ごとの明細
create table if not exists ft_hourly_slots (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references ft_hourly_bookings(id) on delete cascade,
  user_id uuid not null references ft_users(id),
  date date not null,
  hour integer not null,
  status text not null default 'active' check (status in ('active', 'cancelled', 'closed')),
  price integer not null,                       -- この枠の料金（税込）
  points_used integer not null default 0,       -- うちポイントで払った分
  fee integer not null default 0,               -- キャンセル手数料
  refund_cash integer not null default 0,
  refund_points integer not null default 0,
  booked_at timestamptz not null default now(), -- 一番乗りの判定に使う
  ended_at timestamptz,                         -- キャンセル・中止の時刻
  settled_at timestamptz,                       -- ポイントを付けた時刻
  headcount integer,                            -- 確定した人数
  rebate_points integer,
  first_bonus integer
);
create unique index if not exists ft_hourly_slots_one_active on ft_hourly_slots (user_id, date, hour) where status = 'active';
create index if not exists ft_hourly_slots_day on ft_hourly_slots (date, hour);

-- ポイントの出入り。残高は amount の合計
create table if not exists ft_point_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references ft_users(id),
  amount integer not null,
  kind text not null check (kind in ('headcount', 'first', 'use', 'refund', 'expire', 'admin')),
  slot_id uuid references ft_hourly_slots(id) on delete set null,
  booking_id uuid,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists ft_point_ledger_user on ft_point_ledger (user_id, created_at);
-- 同じ枠に同じ種類のポイントを2回付けない
create unique index if not exists ft_point_ledger_once on ft_point_ledger (slot_id, kind) where kind in ('headcount', 'first', 'refund');

-- 気になる日（その日に予約が入ったら知らせる）
create table if not exists ft_hourly_watches (
  user_id uuid not null references ft_users(id) on delete cascade,
  date date not null,
  created_at timestamptz not null default now(),
  primary key (user_id, date)
);

-- 天気の自動判定の記録（試運転中は記録だけ）
create table if not exists ft_hourly_weather (
  id uuid primary key default gen_random_uuid(),
  date date not null,
  hour integer not null,
  checked_at timestamptz not null default now(),
  pop integer,            -- 降水確率 %
  precip numeric,         -- 予想降水量 mm
  weather_code integer,   -- WMO の天気コード
  wind numeric,           -- 予想風速 m/s
  would_close boolean not null default false,
  reasons text,
  unique (date, hour)
);

-- 会員からの報告
create table if not exists ft_hourly_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references ft_users(id) on delete set null,
  body text not null,
  handled boolean not null default false,
  created_at timestamptz not null default now()
);

alter table ft_hourly_days enable row level security;
alter table ft_hourly_bookings enable row level security;
alter table ft_hourly_slots enable row level security;
alter table ft_point_ledger enable row level security;
alter table ft_hourly_watches enable row level security;
alter table ft_hourly_weather enable row level security;
alter table ft_hourly_reports enable row level security;
grant all on table ft_hourly_days, ft_hourly_bookings, ft_hourly_slots, ft_point_ledger, ft_hourly_watches, ft_hourly_weather, ft_hourly_reports to service_role;

-- ===== 処理 =====

-- ポイント残高。最後の出入りから12か月たっていたら、期限切れとして残高を0にする
create or replace function ft_points_balance(p_user uuid) returns integer
language plpgsql as $$
declare
  v_sum integer;
  v_last timestamptz;
begin
  select coalesce(sum(amount), 0), max(created_at) into v_sum, v_last from ft_point_ledger where user_id = p_user;
  if v_sum > 0 and v_last < now() - interval '12 months' then
    insert into ft_point_ledger (user_id, amount, kind, note) values (p_user, -v_sum, 'expire', '最後のご利用から12か月');
    return 0;
  end if;
  return v_sum;
end $$;

-- 予約する。定員・重複・ポイント残高をまとめて確かめ、1回の処理で登録する
create or replace function ft_hourly_book(
  p_user uuid, p_date date, p_hours integer[], p_points integer,
  p_show boolean, p_nickname text, p_aircraft text, p_purpose text, p_comment text
) returns json
language plpgsql as $$
declare
  v_user ft_users%rowtype;
  v_day ft_hourly_days%rowtype;
  v_hours integer[];
  v_hour integer;
  v_count integer;
  v_unit integer;
  v_total integer;
  v_balance integer;
  v_booking uuid;
  v_left integer;
  v_use integer;
begin
  perform pg_advisory_xact_lock(hashtext('ft_hourly:' || p_date::text));
  perform pg_advisory_xact_lock(hashtext('ft_points:' || p_user::text));

  select * into v_user from ft_users where id = p_user;
  if not found then raise exception 'ログインし直してください'; end if;
  if v_user.hourly_blocked then raise exception '現在、ご予約を受け付けておりません。お問い合わせください'; end if;
  if not v_user.hourly_tester then raise exception '時間貸し利用は準備中です'; end if;

  select * into v_day from ft_hourly_days where date = p_date;
  if not found then raise exception 'この日は営業していません'; end if;

  select array_agg(distinct h order by h) into v_hours from unnest(p_hours) h;
  if v_hours is null then raise exception '時間帯を選んでください'; end if;

  foreach v_hour in array v_hours loop
    if v_hour < v_day.start_hour or v_hour >= v_day.end_hour then raise exception '営業時間外の時間帯が含まれています'; end if;
    if v_hour = any (v_day.closed_hours) then raise exception '%時の枠は中止になりました', v_hour; end if;
    if ((p_date + make_interval(hours => v_hour)) at time zone 'Asia/Tokyo') <= now() then
      raise exception '%時の枠はすでに始まっています', v_hour;
    end if;
    if exists (select 1 from ft_hourly_slots where user_id = p_user and date = p_date and hour = v_hour and status = 'active') then
      raise exception '%時の枠はすでに予約済みです', v_hour;
    end if;
    select count(*) into v_count from ft_hourly_slots where date = p_date and hour = v_hour and status = 'active';
    if v_count >= v_day.capacity then raise exception '%時の枠は満員です', v_hour; end if;
  end loop;

  v_unit := case when v_user.is_graduate then 2200 else 2750 end;
  v_total := v_unit * array_length(v_hours, 1);
  v_balance := ft_points_balance(p_user);
  if p_points < 0 or p_points > v_balance or p_points > v_total then raise exception 'ポイントの指定を確認してください'; end if;
  -- カードは50円未満を決済できないため、残りは0円か50円以上にする
  if v_total - p_points between 1 and 49 then raise exception 'お支払いの残りが1〜49円になるポイント数は指定できません'; end if;

  insert into ft_hourly_bookings (user_id, date, unit_price, points_used, paid_amount, show_profile, nickname, aircraft, purpose, comment)
  values (p_user, p_date, v_unit, p_points, v_total - p_points, coalesce(p_show, false),
          nullif(btrim(p_nickname), ''), nullif(btrim(p_aircraft), ''), nullif(btrim(p_purpose), ''), nullif(btrim(p_comment), ''))
  returning id into v_booking;

  v_left := p_points;
  foreach v_hour in array v_hours loop
    v_use := least(v_left, v_unit);
    v_left := v_left - v_use;
    -- 予約の順番（一番乗りの判定）は、実際の時刻で記録する
    insert into ft_hourly_slots (booking_id, user_id, date, hour, price, points_used, booked_at) values (v_booking, p_user, p_date, v_hour, v_unit, v_use, clock_timestamp());
  end loop;

  if p_points > 0 then
    insert into ft_point_ledger (user_id, amount, kind, booking_id, note) values (p_user, -p_points, 'use', v_booking, p_date::text || ' のご予約');
  end if;

  update ft_users set show_profile = coalesce(p_show, false), nickname = nullif(btrim(p_nickname), ''),
    aircraft = nullif(btrim(p_aircraft), ''), purpose = nullif(btrim(p_purpose), '') where id = p_user;

  return json_build_object('bookingId', v_booking, 'hours', v_hours, 'unit', v_unit, 'total', v_total, 'pointsUsed', p_points, 'paid', v_total - p_points);
end $$;

-- 利用者のキャンセル。利用日の3日前の23:59まで。1時間あたり220円の手数料を引いて返す
create or replace function ft_hourly_cancel(p_user uuid, p_slot_ids uuid[]) returns json
language plpgsql as $$
declare
  v_slot ft_hourly_slots%rowtype;
  v_cash integer;
  v_fee_cash integer;
  v_fee_points integer;
  v_refund_cash integer := 0;
  v_refund_points integer := 0;
  v_fee integer := 0;
  v_hours integer[] := '{}';
  v_date date;
begin
  perform pg_advisory_xact_lock(hashtext('ft_points:' || p_user::text));
  for v_slot in select * from ft_hourly_slots where id = any (p_slot_ids) and user_id = p_user order by date, hour for update loop
    if v_slot.status <> 'active' then raise exception 'すでに取り消し済みの枠が含まれています'; end if;
    -- 3日前の23:59まで = 2日前の0:00より前
    if now() >= ((v_slot.date - 2)::timestamp at time zone 'Asia/Tokyo') then
      raise exception 'キャンセルできるのは、ご利用日の3日前の23:59までです';
    end if;
    v_cash := v_slot.price - v_slot.points_used;
    v_fee_cash := least(220, v_cash);
    v_fee_points := least(220 - v_fee_cash, v_slot.points_used);
    update ft_hourly_slots set status = 'cancelled', ended_at = now(), fee = v_fee_cash + v_fee_points,
      refund_cash = v_cash - v_fee_cash, refund_points = v_slot.points_used - v_fee_points where id = v_slot.id;
    if v_slot.points_used - v_fee_points > 0 then
      insert into ft_point_ledger (user_id, amount, kind, slot_id, booking_id, note)
      values (p_user, v_slot.points_used - v_fee_points, 'refund', v_slot.id, v_slot.booking_id, v_slot.date::text || ' ' || v_slot.hour || '時 キャンセル');
    end if;
    update ft_hourly_bookings b set status = 'cancelled'
      where b.id = v_slot.booking_id and not exists (select 1 from ft_hourly_slots s where s.booking_id = b.id and s.status = 'active');
    v_refund_cash := v_refund_cash + v_cash - v_fee_cash;
    v_refund_points := v_refund_points + v_slot.points_used - v_fee_points;
    v_fee := v_fee + v_fee_cash + v_fee_points;
    v_hours := v_hours || v_slot.hour;
    v_date := v_slot.date;
  end loop;
  if array_length(v_hours, 1) is null then raise exception '予約が見つかりません'; end if;
  return json_build_object('date', v_date, 'hours', v_hours, 'refundCash', v_refund_cash, 'refundPoints', v_refund_points, 'fee', v_fee);
end $$;

-- 営業の中止（管理者）。対象の枠を閉じ、予約していた人に全額を返す
create or replace function ft_hourly_close(p_date date, p_hours integer[]) returns json
language plpgsql as $$
declare
  v_slot ft_hourly_slots%rowtype;
  v_out json[] := '{}';
begin
  perform pg_advisory_xact_lock(hashtext('ft_hourly:' || p_date::text));
  update ft_hourly_days set closed_hours = (select array_agg(distinct h order by h) from unnest(closed_hours || p_hours) h) where date = p_date;
  if not found then raise exception 'この日は営業日として登録されていません'; end if;
  for v_slot in select * from ft_hourly_slots where date = p_date and hour = any (p_hours) and status = 'active' and settled_at is null order by hour for update loop
    update ft_hourly_slots set status = 'closed', ended_at = now(),
      refund_cash = v_slot.price - v_slot.points_used, refund_points = v_slot.points_used where id = v_slot.id;
    if v_slot.points_used > 0 then
      insert into ft_point_ledger (user_id, amount, kind, slot_id, booking_id, note)
      values (v_slot.user_id, v_slot.points_used, 'refund', v_slot.id, v_slot.booking_id, p_date::text || ' ' || v_slot.hour || '時 営業中止');
    end if;
    update ft_hourly_bookings b set status = 'cancelled'
      where b.id = v_slot.booking_id and not exists (select 1 from ft_hourly_slots s where s.booking_id = b.id and s.status = 'active');
    v_out := v_out || json_build_object('userId', v_slot.user_id, 'hour', v_slot.hour,
      'refundCash', v_slot.price - v_slot.points_used, 'refundPoints', v_slot.points_used);
  end loop;
  return array_to_json(v_out);
end $$;

-- ポイントの付与（毎朝）。p_today より前の日の、まだ付けていない枠が対象。
-- 人数は「取り消されていない予約の数」。一番乗りは、残っている予約のうち最も早く予約した人
create or replace function ft_hourly_settle(p_today date) returns json
language plpgsql as $$
declare
  r record;
  v_out json[] := '{}';
  v_rebate integer;
  v_first integer;
begin
  for r in
    select s.id, s.user_id, s.booking_id, s.date, s.hour,
      count(*) over (partition by s.date, s.hour) as n,
      row_number() over (partition by s.date, s.hour order by s.booked_at, s.id) as rn
    from ft_hourly_slots s
    where s.status = 'active' and s.date < p_today
      and (s.date, s.hour) in (select date, hour from ft_hourly_slots where status = 'active' and settled_at is null and date < p_today)
    order by s.date, s.hour
  loop
    if exists (select 1 from ft_hourly_slots where id = r.id and settled_at is not null) then continue; end if;
    v_rebate := 220 * least(r.n - 1, 5);
    v_first := case when r.rn = 1 then 330 else 0 end;
    if v_rebate > 0 then
      insert into ft_point_ledger (user_id, amount, kind, slot_id, booking_id, note)
      values (r.user_id, v_rebate, 'headcount', r.id, r.booking_id, r.date::text || ' ' || r.hour || '時（' || r.n || '人）')
      on conflict do nothing;
    end if;
    if v_first > 0 then
      insert into ft_point_ledger (user_id, amount, kind, slot_id, booking_id, note)
      values (r.user_id, v_first, 'first', r.id, r.booking_id, r.date::text || ' ' || r.hour || '時 一番乗り')
      on conflict do nothing;
    end if;
    update ft_hourly_slots set settled_at = now(), headcount = r.n, rebate_points = v_rebate, first_bonus = v_first where id = r.id;
    v_out := v_out || json_build_object('userId', r.user_id, 'date', r.date, 'hour', r.hour, 'headcount', r.n, 'rebate', v_rebate, 'first', v_first);
  end loop;
  return array_to_json(v_out);
end $$;

-- 処理はサーバー（service_role）からだけ呼べるようにする
revoke all on function ft_points_balance(uuid) from public, anon, authenticated;
revoke all on function ft_hourly_book(uuid, date, integer[], integer, boolean, text, text, text, text) from public, anon, authenticated;
revoke all on function ft_hourly_cancel(uuid, uuid[]) from public, anon, authenticated;
revoke all on function ft_hourly_close(date, integer[]) from public, anon, authenticated;
revoke all on function ft_hourly_settle(date) from public, anon, authenticated;
grant execute on function ft_points_balance(uuid) to service_role;
grant execute on function ft_hourly_book(uuid, date, integer[], integer, boolean, text, text, text, text) to service_role;
grant execute on function ft_hourly_cancel(uuid, uuid[]) to service_role;
grant execute on function ft_hourly_close(date, integer[]) to service_role;
grant execute on function ft_hourly_settle(date) to service_role;
