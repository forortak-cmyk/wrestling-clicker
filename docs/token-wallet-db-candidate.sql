-- Rollout candidate only. Keeping this outside the migrations directory prevents
-- accidental deployment. The wallet is not enabled and no live tables are read here.
create table public.wc_wallet_v1 (
  player_id text primary key,
  eligible_coins bigint not null default 0 check (eligible_coins between 0 and 9000000000000000),
  tokens bigint not null default 0 check (tokens between 0 and 9000000000000),
  manual_taps bigint not null default 0 check (manual_taps >= 0),
  destination_ref uuid
);
create table public.wc_wallet_v1_operations (
  player_id text not null references public.wc_wallet_v1,
  action text not null,
  request_id text not null,
  primary key(player_id, action, request_id)
);
create table public.wc_wallet_v1_payouts (
  player_id text not null references public.wc_wallet_v1,
  request_id text not null,
  tokens bigint not null check (tokens > 0),
  amd bigint not null check (amd >= 2500),
  destination_ref uuid not null,
  status text not null default 'pending' check (status in ('pending','rejected','paid')),
  created_at timestamptz not null default now(),
  primary key(player_id, request_id),
  check (tokens = amd * 40)
);
create unique index wc_wallet_v1_one_pending on public.wc_wallet_v1_payouts(player_id) where status='pending';

alter table public.wc_wallet_v1 enable row level security;
alter table public.wc_wallet_v1_operations enable row level security;
alter table public.wc_wallet_v1_payouts enable row level security;
revoke all on public.wc_wallet_v1,public.wc_wallet_v1_operations,public.wc_wallet_v1_payouts from public, anon, authenticated;
grant select,update on public.wc_wallet_v1 to service_role;
grant select,insert on public.wc_wallet_v1_operations to service_role;
grant select,insert,update on public.wc_wallet_v1_payouts to service_role;

create function public.wc_wallet_v1_command(p_player text, p_action text, p_request text default null)
returns jsonb
language plpgsql
security invoker
set search_path=''
as $$
declare
  w public.wc_wallet_v1%rowtype;
  v_exchange bigint;
  v_amd bigint;
  v_pending boolean;
  v_replay boolean := false;
begin
  if p_action is null or p_action not in ('status','exchange','request') then
    raise exception 'unknown_wallet_action';
  end if;
  if p_action <> 'status' and (p_request is null or p_request !~ '^[a-zA-Z0-9_-]{16,100}$') then
    raise exception 'invalid_wallet_request';
  end if;
  select * into w from public.wc_wallet_v1 where player_id=p_player for update;
  if not found then return jsonb_build_object('ok',false,'enabled',false); end if;
  if p_action <> 'status' then
    select exists(select 1 from public.wc_wallet_v1_operations where player_id=p_player and action=p_action and request_id=p_request) into v_replay;
    if not v_replay then
      if p_action='exchange' then
        v_exchange := w.eligible_coins / 1000;
        if v_exchange=0 then return jsonb_build_object('ok',false,'definitive',true,'reason','zero_exchange'); end if;
        update public.wc_wallet_v1 set eligible_coins=eligible_coins-v_exchange*1000,tokens=tokens+v_exchange where player_id=p_player returning * into w;
      else
        v_amd := w.tokens / 40;
        if v_amd < 2500 or w.manual_taps < 100000 or w.destination_ref is null or
          exists(select 1 from public.wc_wallet_v1_payouts where player_id=p_player and status='pending') then
          return jsonb_build_object('ok',false,'definitive',true,'reason','not_eligible');
        end if;
        update public.wc_wallet_v1 set tokens=tokens-v_amd*40 where player_id=p_player returning * into w;
        insert into public.wc_wallet_v1_payouts(player_id,request_id,tokens,amd,destination_ref)
          values(p_player,p_request,v_amd*40,v_amd,w.destination_ref);
      end if;
      insert into public.wc_wallet_v1_operations(player_id,action,request_id) values(p_player,p_action,p_request);
    end if;
  end if;
  select exists(select 1 from public.wc_wallet_v1_payouts where player_id=p_player and status='pending') into v_pending;
  v_amd := w.tokens / 40;
  return jsonb_build_object('ok',true,'enabled',true,'exchangeableTokens',w.eligible_coins/1000,
    'tokenBalance',w.tokens,'milliDram',v_amd*1000,'pending',v_pending,'replayed',v_replay,
    'blockedReason',case when v_pending then 'pending' when v_amd<2500 then 'minimum' when w.manual_taps<100000 then 'manual_taps' when w.destination_ref is null then 'destination' else null end,
    'canRequest',not v_pending and w.destination_ref is not null and w.manual_taps>=100000 and v_amd>=2500);
end
$$;
revoke all on function public.wc_wallet_v1_command(text,text,text) from public, anon, authenticated;
grant execute on function public.wc_wallet_v1_command(text,text,text) to service_role;

create function public.wc_wallet_v1_settle(p_player text,p_request text,p_status text)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
  v public.wc_wallet_v1_payouts%rowtype;
begin
  if p_status is null or p_status not in ('rejected','paid') then raise exception 'bad_payout_status'; end if;
  perform 1 from public.wc_wallet_v1 where player_id=p_player for update;
  if not found then return false; end if;
  select * into v from public.wc_wallet_v1_payouts where player_id=p_player and request_id=p_request;
  if not found then return false; end if;
  if v.status <> 'pending' then return v.status=p_status; end if;
  if p_status='paid' then
    update public.wc_wallet_v1 set manual_taps=0 where player_id=p_player;
  else
    update public.wc_wallet_v1 set tokens=tokens+v.tokens where player_id=p_player;
  end if;
  update public.wc_wallet_v1_payouts set status=p_status where player_id=p_player and request_id=p_request;
  return true;
end $$;
revoke all on function public.wc_wallet_v1_settle(text,text,text) from public, anon, authenticated;
grant execute on function public.wc_wallet_v1_settle(text,text,text) to service_role;
