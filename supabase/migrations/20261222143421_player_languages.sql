-- Old accounts have no explicit preference. Do not infer one from Telegram or a campaign.
set local lock_timeout='3s';
alter table public.users add column ui_language text
  constraint users_ui_language_check check (ui_language in ('hy','ru','en','kk'));

-- Only the signed admin API calls this report. Cohorts have 30 local calendar days.
-- A return counts after the entire D1 or D7 has elapsed, even if outside the cohort.
create function public.kazakhstan_campaign_metrics(p_from date default null)
returns jsonb language sql stable security invoker set search_path='' as $$
with clock as (
  select (now() at time zone 'Asia/Almaty')::date as today
), period as (
  select today, coalesce(p_from, today - 29) as since from clock
), cohort as (
  select u.telegram_id, u.first_campaign as campaign,
         (u.created_at at time zone 'Asia/Almaty')::date as joined, p.today
  from public.users u cross join period p
  where (u.first_campaign ~ '^(tt|ig|tg|club|blog|snap|yt)_kz_[a-z0-9_-]+$'
         or u.first_campaign = 'club_qa01')
    and u.created_at >= (p.since::timestamp at time zone 'Asia/Almaty')
    and u.created_at < ((p.since + 30)::timestamp at time zone 'Asia/Almaty')
), participants as (
  select c.*, first_visit.trained, first_visit.won, visits.d1, visits.d7
  from cohort c
  left join lateral (
    select s.trained, s.won from public.player_sessions s
    where s.telegram_id = c.telegram_id
    order by s.opened_at, s.session_id limit 1
  ) first_visit on true
  left join lateral (
    select bool_or((s.opened_at at time zone 'Asia/Almaty')::date = c.joined + 1) as d1,
           bool_or((s.opened_at at time zone 'Asia/Almaty')::date = c.joined + 7) as d7
    from public.player_sessions s
    where s.telegram_id = c.telegram_id
      and s.opened_at >= ((c.joined + 1)::timestamp at time zone 'Asia/Almaty')
      and s.opened_at < ((c.joined + 8)::timestamp at time zone 'Asia/Almaty')
  ) visits on true
), reports as (
  select campaign, count(*) players, count(*) filter (where trained) starts,
    count(*) filter (where won) wins,
    count(*) filter (where today > joined + 1) mature1,
    count(*) filter (where d1 and today > joined + 1) returns1,
    count(*) filter (where today > joined + 7) mature7,
    count(*) filter (where d7 and today > joined + 7) returns7
  from participants group by campaign
)
select jsonb_build_object('since',since,'until',since+29,'today',today,
  'sources',coalesce((select jsonb_agg(r order by r.campaign) from reports r),'[]'::jsonb))
from period
$$;
revoke all on function public.kazakhstan_campaign_metrics(date) from public, anon, authenticated;
grant execute on function public.kazakhstan_campaign_metrics(date) to service_role;
