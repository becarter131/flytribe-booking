-- 2026-12-27: 貸切のオプションと、請求書・領収書

-- 貸切の申込時に選んだオプション（数量）と、別途見積りの相談
alter table ft_requests add column if not exists options jsonb;

-- 請求書・領収書（1件を請求書としても領収書としても表示する）
create table if not exists ft_billing_docs (
  id uuid primary key default gen_random_uuid(),
  request_id uuid references ft_requests(id) on delete set null, -- 予約から作ったとき
  meta jsonb not null default '{}',   -- 宛名・件名・番号・日付・備考など
  rows jsonb not null default '[]',   -- 行: name / quantity / unitJpy（マイナスは控除）
  total_jpy integer not null default 0,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists ft_billing_docs_request on ft_billing_docs(request_id) where request_id is not null;
alter table ft_billing_docs enable row level security;
revoke all on ft_billing_docs from anon, authenticated;
grant all on ft_billing_docs to service_role;
