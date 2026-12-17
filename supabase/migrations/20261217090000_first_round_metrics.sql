-- Additive release. Existing players retain their balances and historical source.
set local lock_timeout='3s';
alter table public.users add column first_campaign text,
 add column recent_sync_ids text[];
create table public.player_sessions (
 telegram_id bigint not null references public.users(telegram_id) on delete cascade,
 session_id uuid not null,
 opened_at timestamptz not null default now(),
 trained boolean not null default false,
 won boolean not null default false,
 primary key(telegram_id,session_id)
);
alter table public.player_sessions enable row level security;
revoke all on public.player_sessions from public,anon,authenticated;
grant select,insert,update,delete on public.player_sessions to service_role;
create index player_sessions_history on public.player_sessions(telegram_id,opened_at);
create index player_sessions_started on public.player_sessions(opened_at);
create function public.first_round_metrics() returns jsonb
language sql stable security invoker set search_path='' as $$
with cohorts as (
 select u.telegram_id,u.first_campaign campaign,u.created_at,
 bool_or(s.trained) trained,bool_or(s.won) won,
 bool_or(s.opened_at>=u.created_at+interval '24 hours' and s.opened_at<u.created_at+interval '48 hours') d1,
 bool_or(s.opened_at>=u.created_at+interval '168 hours' and s.opened_at<u.created_at+interval '192 hours') d7
 from public.users u left join public.player_sessions s using(telegram_id)
 where u.first_campaign is not null and u.created_at>=now()-interval '30 days'
 group by u.telegram_id,u.first_campaign,u.created_at
), reports as (
 select campaign,count(*) players,count(*) filter(where trained) starts,count(*) filter(where won) wins,
 count(*) filter(where created_at<=now()-interval '48 hours') mature1,
 count(*) filter(where d1 and created_at<=now()-interval '48 hours') returns1,
 count(*) filter(where created_at<=now()-interval '192 hours') mature7,
 count(*) filter(where d7 and created_at<=now()-interval '192 hours') returns7
 from cohorts group by campaign order by count(*) desc
)
select jsonb_build_object('sources',coalesce((select jsonb_agg(r) from reports r),'[]'::jsonb),
 'daily',(select count(distinct telegram_id) from public.player_sessions where opened_at>=now()-interval '24 hours'),
 'weekly',(select count(distinct telegram_id) from public.player_sessions where opened_at>=now()-interval '7 days'))
$$;
revoke all on function public.first_round_metrics() from public,anon,authenticated;
grant execute on function public.first_round_metrics() to service_role;