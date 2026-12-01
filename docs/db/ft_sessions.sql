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

-- 訓練会の「部」（午前の部・午後の部など。2026-12-02）。1つの開催日に0〜3個。
-- 部がある開催日は、申込のときに参加する部を選ぶ（両方に出てもチケットは1人1枚）
create table if not exists ft_session_parts (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references ft_sessions(id) on delete cascade,
  sort integer not null default 0,
  name text not null,        -- 例: 午前の部
  start_time text,
  end_time text,
  target text,               -- 対象・内容（例: 運搬訓練（経験者向け・機体を持ち込める方））
  capacity integer not null check (capacity >= 1),
  created_at timestamptz not null default now()
);
alter table ft_session_parts enable row level security;
grant all on table ft_session_parts to service_role;
-- 申込が参加する部（部のない開催日・ほかの区分は空）
alter table ft_requests add column if not exists part_ids uuid[] not null default '{}';
