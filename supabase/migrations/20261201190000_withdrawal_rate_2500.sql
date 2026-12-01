CREATE OR REPLACE FUNCTION public.secure_request_withdrawal(p_user_id bigint, p_coins bigint, p_full_name text, p_card_last4 text, p_username text, p_claimed_clicks bigint, p_request_id text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  u public.users%rowtype;
  v_now bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  v_elapsed bigint; v_clicks bigint; v_earned bigint; v_bal bigint; v_amd integer;
  v_id bigint;
begin
  if p_user_id is null or p_coins < 250000000 or p_coins > 100000000000000
    or length(trim(coalesce(p_full_name,''))) < 2 or length(p_full_name) > 120
    or p_card_last4 !~ '^[0-9]{4}$'
    or length(coalesce(p_request_id,'')) < 16 or length(p_request_id) > 100
  then raise exception 'invalid_withdrawal_request'; end if;
  select * into u from public.users where telegram_id=p_user_id for update;
  if not found then raise exception 'user_not_found'; end if;
  if exists (select 1 from public.withdrawals where request_id=p_request_id) then
    raise exception 'request_already_processed';
  end if;
  if exists (select 1 from public.withdrawals where telegram_id=p_user_id and status='pending') then
    raise exception 'pending_withdrawal_exists';
  end if;
  v_elapsed := least(greatest(v_now - coalesce(nullif(u.last_sync,0),v_now),0),60000);
  v_clicks := least(greatest(coalesce(p_claimed_clicks,0),0),floor(v_elapsed/150.0)::bigint);
  v_earned := v_clicks * least(greatest(coalesce(u.click_power,1),1),750);
  v_bal := coalesce(u.balance,0) + v_earned;
  if v_bal < p_coins then raise exception 'insufficient_coins'; end if;
  v_amd := floor((p_coins::numeric * 2500) / 250000000);
  if v_amd > 1000000000 then raise exception 'amount_too_large'; end if;
  update public.users
  set balance=v_bal-p_coins, total_earned=coalesce(total_earned,0)+v_earned,
      xp=coalesce(xp,0)+v_clicks, last_sync=v_now, bp_points=coalesce(bp_points,0)+v_clicks
  where telegram_id=p_user_id returning * into u;
  insert into public.withdrawals(telegram_id,username,full_name,card_last4,coins_amount,amd_amount,status,request_id)
  values(p_user_id,left(coalesce(p_username,''),120),trim(p_full_name),p_card_last4,p_coins,v_amd,'pending',p_request_id)
  returning id into v_id;
  return jsonb_build_object('user',to_jsonb(u),'amd',v_amd,'withdrawal_id',v_id);
end $function$;
