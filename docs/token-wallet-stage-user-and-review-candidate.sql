-- Isolated staging only. Do not apply to the live database.
-- Allows a fresh synthetic user to load the real Armenian game's API.
alter table public.users
  add column if not exists username text,
  add column if not exists created_at timestamptz default now(),
  add column if not exists referrer_id bigint,
  add column if not exists ref_claimed bigint default 0,
  add column if not exists businesses jsonb default '{}'::jsonb,
  add column if not exists last_claim timestamptz default now(),
  add column if not exists last_spin bigint default 0,
  add column if not exists vouchers jsonb default '[]'::jsonb,
  add column if not exists last_daily_claim bigint not null default 0,
  add column if not exists daily_streak integer not null default 0,
  add column if not exists last_ad_reward_claim bigint not null default 0,
  add column if not exists channel_bonus_claimed boolean not null default false,
  add column if not exists share_bonus_claimed boolean not null default false,
  add column if not exists last_business_collect bigint default 0,
  add column if not exists last_popup_reward_claim bigint not null default 0,
  add column if not exists cap_notified boolean not null default false,
  add column if not exists bp_premium boolean not null default false,
  add column if not exists bp_claimed_free integer[] not null default '{}',
  add column if not exists bp_claimed_premium integer[] not null default '{}',
  add column if not exists stars_balance_spent integer not null default 0,
  add column if not exists bp_season integer not null default 0,
  add column if not exists acquisition_source text;
alter table public.users enable row level security;
revoke all on public.users from public, anon, authenticated;
grant select,insert,update on public.users to service_role;

-- The preview tap RPC records server-derived power at the moment of acceptance.
-- Old audit rows without an original power observation cannot be reviewed.
alter table public.wc_wallet_v1_tap_batches add column if not exists observed_power integer
  check (observed_power between 1 and 750);
create table public.wc_wallet_v1_reviewed_batches (
  player_id bigint not null,
  batch_id text not null,
  reviewer_ref text not null check (reviewer_ref ~ '^[a-zA-Z0-9_-]{8,100}$'),
  evidence_ref text not null unique check (evidence_ref ~ '^fixture-[a-zA-Z0-9_-]{8,90}$'),
  accepted_taps integer not null check (accepted_taps>0),
  transferred_coins bigint not null check (transferred_coins>0),
  reviewed_at timestamptz not null default now(),
  primary key(player_id,batch_id),
  foreign key(player_id,batch_id) references public.wc_wallet_v1_tap_batches(player_id,batch_id)
);
alter table public.wc_wallet_v1_reviewed_batches enable row level security;
revoke all on public.wc_wallet_v1_reviewed_batches from public,anon,authenticated;
grant select,insert on public.wc_wallet_v1_reviewed_batches to service_role;

-- This is NOT a human-verification algorithm. It is an internal synthetic review
-- fixture. No HTTP route calls it. Only independently prepared fixture evidence
-- can exercise the transfer; no real-user payout is authorized by this function.
create function public.wc_wallet_v1_fixture_review(
  p_player bigint,p_batch text,p_taps integer,p_reviewer text,p_evidence text
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  u public.users%rowtype;
  b public.wc_wallet_v1_tap_batches%rowtype;
  w public.wc_wallet_v1%rowtype;
  old_review public.wc_wallet_v1_reviewed_batches%rowtype;
  v_coins bigint;
begin
  if p_player is null or p_player not between 899999999999000000 and 899999999999999999
     or p_batch is null or p_batch !~ '^[a-zA-Z0-9_-]{16,100}$'
     or p_reviewer is null or p_reviewer !~ '^[a-zA-Z0-9_-]{8,100}$'
     or p_evidence is null or p_evidence !~ '^fixture-[a-zA-Z0-9_-]{8,90}$'
     or p_taps is null or p_taps<1 then
    raise exception 'synthetic_review_only';
  end if;
  select * into u from public.users where telegram_id=p_player for update;
  if not found then return jsonb_build_object('ok',false,'reason','missing_user'); end if;
  select * into w from public.wc_wallet_v1 where player_id=p_player::text for update;
  if not found then return jsonb_build_object('ok',false,'reason','missing_wallet'); end if;
  select * into old_review from public.wc_wallet_v1_reviewed_batches where player_id=p_player and batch_id=p_batch;
  if found then
    if old_review.evidence_ref<>p_evidence or old_review.accepted_taps<>p_taps or old_review.reviewer_ref<>p_reviewer then
      return jsonb_build_object('ok',false,'reason','review_conflict');
    end if;
    return jsonb_build_object('ok',true,'replayed',true,'transferredCoins',old_review.transferred_coins);
  end if;
  select * into b from public.wc_wallet_v1_tap_batches where player_id=p_player and batch_id=p_batch;
  if not found or b.observed_power is null or p_taps>b.manual_candidate then
    return jsonb_build_object('ok',false,'reason','unverified_candidate');
  end if;
  v_coins:=p_taps::bigint*b.observed_power;
  if coalesce(u.balance,0)<v_coins then
    return jsonb_build_object('ok',false,'reason','insufficient_unspent_balance');
  end if;
  -- Both debits/credits and the unique review record commit or roll back together.
  update public.users set balance=balance-v_coins,state_version=state_version+1 where telegram_id=p_player;
  update public.wc_wallet_v1 set eligible_coins=eligible_coins+v_coins,manual_taps=manual_taps+p_taps where player_id=p_player::text;
  insert into public.wc_wallet_v1_reviewed_batches(player_id,batch_id,reviewer_ref,evidence_ref,accepted_taps,transferred_coins)
    values(p_player,p_batch,p_reviewer,p_evidence,p_taps,v_coins);
  return jsonb_build_object('ok',true,'replayed',false,'transferredCoins',v_coins);
end $$;
revoke all on function public.wc_wallet_v1_fixture_review(bigint,text,integer,text,text) from public,anon,authenticated;
grant execute on function public.wc_wallet_v1_fixture_review(bigint,text,integer,text,text) to service_role;

create or replace function public.wc_wallet_v1_preview_sync(p_player bigint,p_batch text,p_clicks integer,p_manual integer,p_bp_per_tap integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  u public.users%rowtype;
  b public.wc_wallet_v1_tap_batches%rowtype;
  v_now bigint;
  v_accepted int;
  v_manual int;
  v_earned bigint;
  v_power integer;
begin
  if p_batch is null or p_batch !~ '^[a-zA-Z0-9_-]{16,100}$' or p_clicks is null or p_clicks not between 1 and 4096 or
     p_manual is null or p_manual not between 0 and p_clicks or p_bp_per_tap is null or p_bp_per_tap not between 0 and 1000 then
    raise exception 'invalid_tap_batch';
  end if;
  if not exists(select 1 from public.wc_wallet_v1 where player_id=p_player::text) then
    return jsonb_build_object('ok',false,'definitive',true,'error','not_enrolled');
  end if;
  select * into u from public.users where telegram_id=p_player for update;
  if not found then return jsonb_build_object('ok',false,'definitive',true,'error','missing_user'); end if;
  select * into b from public.wc_wallet_v1_tap_batches where player_id=p_player and batch_id=p_batch;
  if found then
    return jsonb_build_object('ok',true,'user',to_jsonb(u),'acceptedClicks',b.accepted,'acceptedManualCandidates',b.manual_candidate,'replayed',true);
  end if;
  v_now := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_accepted := least(p_clicks, greatest(0,least(v_now-coalesce(u.last_sync,v_now),60000))/150);
  -- If the timing cap clips a mixed batch, conservatively credit auto before manual.
  v_manual := greatest(0,v_accepted-(p_clicks-p_manual));
  v_power := greatest(1,least(750,coalesce(u.click_power,1)));
  v_earned := v_accepted::bigint * v_power;
  update public.users set balance=coalesce(balance,0)+v_earned,total_earned=coalesce(total_earned,0)+v_earned,
    xp=coalesce(xp,0)+v_accepted,last_sync=greatest(coalesce(last_sync,0),v_now),bp_points=coalesce(bp_points,0)+v_accepted*p_bp_per_tap,state_version=state_version+1
    where telegram_id=p_player returning * into u;
  insert into public.wc_wallet_v1_tap_batches(player_id,batch_id,accepted,manual_candidate,observed_power)
    values(p_player,p_batch,v_accepted,v_manual,v_power);
  return jsonb_build_object('ok',true,'user',to_jsonb(u),'acceptedClicks',v_accepted,'acceptedManualCandidates',v_manual,'replayed',false);
end $$;
revoke all on function public.wc_wallet_v1_preview_sync(bigint,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.wc_wallet_v1_preview_sync(bigint,text,integer,integer,integer) to service_role;
