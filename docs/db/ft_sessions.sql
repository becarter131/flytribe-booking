-- 訓練会の開催日（2026-12-01）。登録した日だけ訓練会の参加申込を受け付ける。1日1回
create table if not exists ft_sessions (
  id uuid primary key default gen_random_uuid(),
  date date not null unique,
  theme text not null,                -- テーマ（例: 測量訓練）
  start_time text,                    -- 開始時刻 "10:00"
  end_time text,                      -- 終了時刻 "15:00"
  description text,                   -- 内容の説明（カレンダーのポップアップに出す）
  min_participants integer not null default 1 check (min_participants >= 1),
  max_participants integer not null default 30 check (max_participants >= min_participants),
  created_at timestamptz not null default now()
);
alter table ft_sessions enable row level security;

-- 銀行振込の直接振込化（2026-12-01）
-- alter table ft_ticket_orders add column transfer_deadline timestamptz, add column paid_at timestamptz;
-- status の check に 'cancelled' を追加
grant all on table ft_sessions to service_role;
