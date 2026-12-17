set local lock_timeout='4s';
alter table public.users
  add column diamonds bigint not null default 0 check(diamonds>=0),
  add column diamond_debt bigint not null default 0 check(diamond_debt>=0),
  add column diamond_items text[] not null default '{}',
  add column diamond_equipped text[] not null default '{}',
  add column diamond_vip_until bigint not null default 0,
  add column diamond_pass_season integer,
  add column diamond_receipt_count bigint not null default 0;
-- No grant to pre-existing accounts. Only inserts after this release receive a gift.
alter table public.users alter column diamonds set default 100;

create table public.diamond_receipts (
 charge_id text primary key,
 telegram_id bigint not null references public.users(telegram_id),
 stars integer not null,
 amount integer not null,
 credited_at timestamptz,
 refunded_at timestamptz,
 check(credited_at is not null or refunded_at is not null)
);
create index diamond_receipts_owner on public.diamond_receipts(telegram_id,credited_at);
alter table public.diamond_receipts enable row level security;
revoke all on public.diamond_receipts from public,anon,authenticated;
grant select, insert, update on public.diamond_receipts to service_role;

create function public.record_diamond_payment(p_charge text,p_user bigint,p_stars integer,p_refund boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare
 qty integer; wallet bigint; debt bigint; net bigint;
 receipt public.diamond_receipts%rowtype;
begin
 qty:=case p_stars when 10 then 100 when 50 then 550 when 100 then 1200
  when 250 then 3250 when 500 then 7000 when 1000 then 15000 end;
 if qty is null or length(coalesce(p_charge,'')) not between 5 and 256 or p_refund is null
 then raise exception 'invalid diamond order'; end if;
 select diamonds,diamond_debt into strict wallet,debt from public.users where telegram_id=p_user for update;
 select * into receipt from public.diamond_receipts where charge_id=p_charge for update;
 if found then
   if receipt.telegram_id<>p_user or receipt.stars<>p_stars then raise exception 'order mismatch'; end if;
   if not p_refund or receipt.refunded_at is not null then return false; end if;
   update public.diamond_receipts set refunded_at=now() where charge_id=p_charge;
   net:=wallet-debt-qty;
 else
   insert into public.diamond_receipts(charge_id,telegram_id,stars,amount,credited_at,refunded_at)
    values(p_charge,p_user,p_stars,qty,case when not p_refund then now() end,case when p_refund then now() end);
   if p_refund then return false; end if;
   net:=wallet-debt+qty;
 end if;
 update public.users set diamonds=greatest(0,net),diamond_debt=greatest(0,-net),
   diamond_receipt_count=diamond_receipt_count+1 where telegram_id=p_user;
 return true;
end $$;
revoke all on function public.record_diamond_payment(text,bigint,integer,boolean) from public,anon,authenticated;
grant execute on function public.record_diamond_payment(text,bigint,integer,boolean) to service_role;
