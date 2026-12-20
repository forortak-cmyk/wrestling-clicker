alter table public.users
  add column if not exists notification_bonus_claimed boolean not null default false;

create or replace function public.claim_notification_bonus(p_telegram_id bigint)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_enabled boolean;
  v_user public.users%rowtype;
begin
  select enabled into v_enabled
    from public.news_notification_preferences
    where telegram_id = p_telegram_id
    for update;
  if v_enabled is distinct from true then
    return jsonb_build_object('ok', false, 'error', 'Notifications disabled');
  end if;

  update public.users
    set balance = coalesce(balance, 0) + 200000,
        total_earned = coalesce(total_earned, 0) + 200000,
        notification_bonus_claimed = true
    where telegram_id = p_telegram_id and not notification_bonus_claimed
    returning * into v_user;
  if found then
    return jsonb_build_object('ok', true, 'user', to_jsonb(v_user), 'reward', 200000);
  end if;

  select * into v_user from public.users where telegram_id = p_telegram_id;
  if found and v_user.notification_bonus_claimed then
    return jsonb_build_object('ok', true, 'user', to_jsonb(v_user), 'reward', 0);
  end if;
  return jsonb_build_object('ok', false, 'error', 'Player not found');
end;
$$;

revoke all on function public.claim_notification_bonus(bigint) from public, anon, authenticated;
grant execute on function public.claim_notification_bonus(bigint) to service_role;
