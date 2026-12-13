begin;
create table public.news_notification_preferences (
 telegram_id bigint primary key references public.users(telegram_id) on delete cascade,
 enabled boolean not null,
 updated_at timestamptz not null default now()
);
create index news_notification_enabled_idx on public.news_notification_preferences(telegram_id) where enabled;
create table public.news_notification_campaigns (
 id uuid primary key,
 fingerprint text not null,
 message text not null check(char_length(message) between 1 and 3600),
 created_at timestamptz not null default now()
);
create index news_notification_campaign_fingerprint_idx on public.news_notification_campaigns(fingerprint,created_at desc);
create table public.news_notification_deliveries (
 campaign_id uuid not null references public.news_notification_campaigns(id) on delete cascade,
 telegram_id bigint not null references public.users(telegram_id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','sending','sent','failed','skipped','unknown')),
 changed_at timestamptz not null default now(),
 primary key(campaign_id,telegram_id)
);
create index news_notification_pending_idx on public.news_notification_deliveries(campaign_id,telegram_id) where status='pending';
alter table public.news_notification_preferences enable row level security;
alter table public.news_notification_campaigns enable row level security;
alter table public.news_notification_deliveries enable row level security;
revoke all on public.news_notification_preferences, public.news_notification_campaigns, public.news_notification_deliveries from public, anon, authenticated;
grant select,insert,update on public.news_notification_preferences, public.news_notification_campaigns, public.news_notification_deliveries to service_role;

create function public.start_news_notification(p_id uuid,p_fingerprint text,p_message text,p_ids bigint[])
returns uuid
language plpgsql set search_path = ''
as $$
declare existing uuid;
begin
 if coalesce(cardinality(p_ids),0) not between 1 and 5000 then raise exception 'invalid_recipients'; end if;
 perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('wrestling-news-start',0));
 select id into existing from public.news_notification_campaigns where id=p_id
   or (fingerprint=p_fingerprint and created_at > now()-interval '2 hours')
 order by (id=p_id) desc,created_at desc limit 1;
 if existing is not null then return existing; end if;
 if not exists (select 1 from public.news_notification_preferences p where p.enabled and p.telegram_id=any(p_ids))
 then raise exception 'no_subscribed_recipients'; end if;
 insert into public.news_notification_campaigns(id,fingerprint,message) values(p_id,p_fingerprint,p_message);
 insert into public.news_notification_deliveries(campaign_id,telegram_id)
 select p_id,p.telegram_id from public.news_notification_preferences p where p.enabled and p.telegram_id=any(p_ids);
 return p_id;
end;
$$;
create function public.claim_news_notifications(p_id uuid)
returns table(recipient bigint)
language sql set search_path = ''
as $$
 with batch as (
   select d.telegram_id from public.news_notification_deliveries d
   join public.news_notification_campaigns c on c.id=d.campaign_id
   where d.campaign_id=p_id and d.status='pending'
   and c.created_at > now()-interval '2 hours'
   order by d.telegram_id limit 4 for update of d skip locked
 )
 update public.news_notification_deliveries d set status='sending',changed_at=now()
 from batch where d.campaign_id=p_id and d.telegram_id=batch.telegram_id returning d.telegram_id
$$;
revoke all on function public.start_news_notification(uuid,text,text,bigint[]), public.claim_news_notifications(uuid) from public, anon, authenticated;
grant execute on function public.start_news_notification(uuid,text,text,bigint[]), public.claim_news_notifications(uuid) to service_role;
commit;
