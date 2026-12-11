-- Staging only. Depends on the wallet candidate but cannot write payable totals.
create table public.wc_wallet_v1_tap_batches (
  player_id bigint not null,
  batch_id text not null,
  accepted integer not null check (accepted>=0),
  manual_candidate integer not null check (manual_candidate between 0 and accepted),
  created_at timestamptz not null default now(),
  primary key(player_id,batch_id)
);
alter table public.wc_wallet_v1_tap_batches enable row level security;
revoke all on public.wc_wallet_v1_tap_batches from public, anon, authenticated;
grant select,insert on public.wc_wallet_v1_tap_batches to service_role;

create function public.wc_wallet_v1_preview_sync(p_player bigint,p_batch text,p_clicks integer,p_manual integer,p_bp_per_tap integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  u public.users%rowtype;
  b public.wc_wallet_v1_tap_batches%rowtype;
  v_now bigint;
  v_accepted int;
  v_manual int;
  v_earned bigint;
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
  v_earned := v_accepted * coalesce(nullif(u.click_power,0),1);
  update public.users set balance=coalesce(balance,0)+v_earned,total_earned=coalesce(total_earned,0)+v_earned,
    xp=coalesce(xp,0)+v_accepted,last_sync=greatest(coalesce(last_sync,0),v_now),bp_points=coalesce(bp_points,0)+v_accepted*p_bp_per_tap
    where telegram_id=p_player returning * into u;
  insert into public.wc_wallet_v1_tap_batches(player_id,batch_id,accepted,manual_candidate)
    values(p_player,p_batch,v_accepted,v_manual);
  return jsonb_build_object('ok',true,'user',to_jsonb(u),'acceptedClicks',v_accepted,'acceptedManualCandidates',v_manual,'replayed',false);
end $$;
revoke all on function public.wc_wallet_v1_preview_sync(bigint,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.wc_wallet_v1_preview_sync(bigint,text,integer,integer,integer) to service_role;
