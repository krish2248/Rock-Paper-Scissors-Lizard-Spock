-- Anonymous per-session bot results. No user ids, no IPs.
create table if not exists public.rpsls_sessions (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  rounds int not null check (rounds between 10 and 10000),
  bot_wins int not null check (bot_wins >= 0),
  player_wins int not null check (player_wins >= 0),
  draws int not null check (draws >= 0),
  bot_hit_rate real not null check (bot_hit_rate between 0 and 1)
);
alter table public.rpsls_sessions enable row level security;
create policy "anyone can insert a session" on public.rpsls_sessions for insert to anon with check (true);
-- no select policy: raw rows are not readable from the client

create or replace view public.rpsls_global with (security_invoker = false) as
select count(*)::int as sessions,
       sum(bot_wins)::real / nullif(sum(bot_wins + player_wins), 0) as bot_win_rate,
       avg(bot_hit_rate)::real as hit_rate
from public.rpsls_sessions;
grant select on public.rpsls_global to anon;
