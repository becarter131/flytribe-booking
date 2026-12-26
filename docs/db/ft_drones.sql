-- 機体販売ショップ（銀行振込のみ・購入金額の1%をポイントで付与）

-- 商品（DJI 公式ストアの定価をもとに登録。価格は管理画面で直せる）
create table if not exists ft_drone_products (
  id uuid primary key default gen_random_uuid(),
  dji_id integer unique,            -- DJI 公式ストアの商品ID
  ean text,                         -- バーコード番号（セット品は空）
  name text not null,
  series text not null,             -- 画面の見出し（Mavic / Air など）
  list_price_jpy integer not null,  -- 取り込み時点の公式ストアの定価（税込）
  price_jpy integer not null,       -- 当社の販売価格（税込）
  source_url text,
  sort integer not null default 0,
  is_active boolean not null default true
);

-- 注文（1注文＝1商品×数量）
create table if not exists ft_drone_orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references ft_users(id),
  product_id uuid references ft_drone_products(id) on delete set null,
  product_name text not null,       -- 注文時点の商品名
  unit_price_jpy integer not null,  -- 注文時点の単価
  quantity integer not null check (quantity between 1 and 5),
  total_jpy integer not null,
  status text not null default 'pending' check (status in ('pending', 'paid', 'shipped', 'cancelled')),
  points integer not null default 0, -- 付与したポイント
  transfer_deadline timestamptz not null,
  paid_at timestamptz,
  shipped_at timestamptz,
  ship_name text not null,
  ship_zip text not null,
  ship_address text not null,
  ship_phone text not null,
  note text,
  created_at timestamptz not null default now()
);
create index if not exists ft_drone_orders_user on ft_drone_orders (user_id, created_at);
create index if not exists ft_drone_orders_status on ft_drone_orders (status, created_at);

-- ショップの設定（1行だけ）。is_open が false の間は、試作を見られる会員にだけ商品を出す
create table if not exists ft_drone_shop (
  id integer primary key check (id = 1),
  is_open boolean not null default false
);
insert into ft_drone_shop (id) values (1) on conflict do nothing;

alter table ft_drone_products enable row level security;
alter table ft_drone_orders enable row level security;
alter table ft_drone_shop enable row level security;
revoke all on table ft_drone_products, ft_drone_orders, ft_drone_shop from anon, authenticated;
grant all on table ft_drone_products, ft_drone_orders, ft_drone_shop to service_role;

-- ポイント台帳に「購入」を足す。同じ注文に2回付けない
alter table ft_point_ledger drop constraint if exists ft_point_ledger_kind_check;
alter table ft_point_ledger add constraint ft_point_ledger_kind_check
  check (kind in ('headcount', 'first', 'use', 'refund', 'expire', 'admin', 'purchase'));
alter table ft_point_ledger add column if not exists drone_order_id uuid references ft_drone_orders(id) on delete set null;
create unique index if not exists ft_point_ledger_purchase_once on ft_point_ledger (drone_order_id) where kind = 'purchase';

-- 入金確認: 振込待ちの注文を入金済みにし、購入金額の1%（1円未満切り捨て）をポイントで付ける。
-- 1つの処理にまとめ、途中で失敗したら全部が元に戻るようにする
create or replace function ft_drone_confirm(p_order uuid) returns json
language plpgsql as $$
declare
  v ft_drone_orders;
  v_points integer;
begin
  update ft_drone_orders set status = 'paid', paid_at = now()
    where id = p_order and status = 'pending' returning * into v;
  if not found then raise exception 'この注文はすでに処理されています'; end if;
  perform pg_advisory_xact_lock(hashtext('ft_points:' || v.user_id::text));
  perform ft_points_balance(v.user_id); -- 期限切れがあれば先に精算する
  v_points := floor(v.total_jpy * 0.01);
  if v_points > 0 then
    insert into ft_point_ledger (user_id, amount, kind, drone_order_id, note)
    values (v.user_id, v_points, 'purchase', v.id, v.product_name || ' のご購入');
  end if;
  update ft_drone_orders set points = v_points where id = v.id;
  return json_build_object('points', v_points);
end $$;
revoke all on function ft_drone_confirm(uuid) from public, anon, authenticated;
grant execute on function ft_drone_confirm(uuid) to service_role;

notify pgrst, 'reload schema';

-- 公開前に、機体販売ショップを見て注文できる会員の印（時間貸しの試作の印とは別）
alter table ft_users add column if not exists drone_buyer boolean not null default false;
notify pgrst, 'reload schema';

-- 公開前の案内用リンクの鍵（/booking/drones?k=<鍵>）。このリンクを開いた人は商品を見て注文できる。
-- 管理画面で作り直すと、前のリンクは使えなくなる
alter table ft_drone_shop add column if not exists invite_key text;

-- お届け先を会員情報に覚えておく（2回目からの入力を省く）
alter table ft_users add column if not exists ship_zip text;
alter table ft_users add column if not exists ship_address text;

-- 商品の種類（機体 / Care Refresh / アクセサリー）
alter table ft_drone_products add column if not exists category text not null default 'drone' check (category in ('drone','care','accessory'));

-- かご（1注文に複数の商品）。明細は items に [{productId, name, unitPriceJpy, quantity}] で入れる
alter table ft_drone_orders drop constraint if exists ft_drone_orders_quantity_check;
alter table ft_drone_orders add constraint ft_drone_orders_quantity_check check (quantity >= 1);
alter table ft_drone_orders alter column unit_price_jpy drop not null;
alter table ft_drone_orders add column if not exists items jsonb not null default '[]'::jsonb;

-- 送料。設定は ft_drone_shop、注文ごとの金額は shipping_jpy（total_jpy は送料込みの振込金額）。ポイントは送料を除いた金額の1%
alter table ft_drone_shop add column if not exists shipping_fee_jpy integer not null default 800 check (shipping_fee_jpy >= 0);
alter table ft_drone_shop add column if not exists free_shipping_min_jpy integer not null default 11000 check (free_shipping_min_jpy >= 0);
alter table ft_drone_orders add column if not exists shipping_jpy integer not null default 0 check (shipping_jpy >= 0);
-- ft_drone_confirm の計算を v_points := floor((v.total_jpy - v.shipping_jpy) * 0.01) に変更
alter table ft_drone_orders add column if not exists delivery text not null default 'ship' check (delivery in ('ship', 'pickup'));
alter table ft_drone_orders add column if not exists pass_count integer not null default 0 check (pass_count >= 0);
alter table ft_drone_orders alter column ship_zip drop not null;
alter table ft_drone_orders alter column ship_address drop not null;

create table if not exists ft_hourly_passes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references ft_users(id),
  drone_order_id uuid references ft_drone_orders(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'used', 'cancelled')),
  expires_at timestamptz not null,
  slot_id uuid references ft_hourly_slots(id) on delete set null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists ft_hourly_passes_user on ft_hourly_passes (user_id, status, expires_at);
alter table ft_hourly_passes enable row level security;
revoke all on table ft_hourly_passes from anon, authenticated;
grant all on table ft_hourly_passes to service_role;

create or replace function ft_drone_confirm(p_order uuid) returns json
language plpgsql as $$
declare
  v ft_drone_orders;
  v_points integer;
begin
  update ft_drone_orders set status = 'paid', paid_at = now()
    where id = p_order and status = 'pending' returning * into v;
  if not found then raise exception 'この注文はすでに処理されています'; end if;
  perform pg_advisory_xact_lock(hashtext('ft_points:' || v.user_id::text));
  perform ft_points_balance(v.user_id); -- 期限切れがあれば先に精算する
  v_points := floor((v.total_jpy - v.shipping_jpy) * 0.01);
  if v_points > 0 then
    insert into ft_point_ledger (user_id, amount, kind, drone_order_id, note)
    values (v.user_id, v_points, 'purchase', v.id, v.product_name || ' のご購入');
  end if;
  update ft_drone_orders set points = v_points where id = v.id;
  -- 飛行場受け取りの特典: 時間貸し1時間の無料チケット（機体1台につき1枚・6か月）
  if v.pass_count > 0 then
    insert into ft_hourly_passes (user_id, drone_order_id, expires_at)
    select v.user_id, v.id, now() + interval '6 months' from generate_series(1, v.pass_count);
  end if;
  return json_build_object('points', v_points, 'passes', v.pass_count);
end $$;
revoke all on function ft_drone_confirm(uuid) from public, anon, authenticated;
grant execute on function ft_drone_confirm(uuid) to service_role;

-- 2026-12-26: 領収書・発注書に載せる発行者の情報と社印（値はデータベースにだけ置く）
alter table ft_drone_shop add column if not exists doc_issuer jsonb, add column if not exists doc_seal text;
