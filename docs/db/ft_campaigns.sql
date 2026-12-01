-- 無料チケットのキャンペーン（2026-12-02）。
-- 共通のリンク /booking/campaign/<slug> を開いた会員に、訓練会に1回使えるチケットを1人1枚発行する
create table if not exists ft_campaigns (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),  -- リンクの末尾
  name text not null,
  deadline date not null,              -- 受け取り期限（この日の終わりまで・日本時間）
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists ft_campaign_claims (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references ft_campaigns(id),
  user_id uuid not null references ft_users(id),
  coupon_id uuid references ft_coupons(id) on delete set null,
  phone_digits text,                   -- 受け取った時点の電話番号（数字のみ・重複受け取りの確認用）
  created_at timestamptz not null default now(),
  unique (campaign_id, user_id)
);
alter table ft_campaigns enable row level security;
alter table ft_campaign_claims enable row level security;
grant all on table ft_campaigns, ft_campaign_claims to service_role;
