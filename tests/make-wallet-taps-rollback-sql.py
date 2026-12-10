"""Render a Postgres test with only temporary objects and fictional player IDs."""
from pathlib import Path
import re
a=Path(__file__).resolve().parents[1]/'docs/token-wallet-tap-audit-candidate.sql'
s=a.read_text().replace('public.wc_wallet_v1','pg_temp.wc_wallet_v1').replace('public.users','pg_temp.users').replace('create table pg_temp.','create temporary table ')
s=re.sub(r'(?im)^(alter table .* enable row level security;|revoke all .*;|grant .*;)\s*$', '',s)
assert not re.search(r'\bpublic\.',s)
print("""begin; set local lock_timeout='2s'; set local statement_timeout='8s';
create temp table users(telegram_id bigint primary key,balance bigint,total_earned bigint,xp bigint,last_sync bigint,click_power integer,bp_points bigint,state_version bigint);
create temp table wc_wallet_v1(player_id text primary key,eligible_coins bigint default 0,manual_taps bigint default 0);
insert into wc_wallet_v1(player_id) values('10001');
insert into users values(10001,0,0,0,floor(extract(epoch from now())*1000)-65000,2,0,1);
""")
print(s)
print("""
do $qa$
declare j jsonb;
begin
  j := pg_temp.wc_wallet_v1_preview_sync(10001,'preview-mixed-001',10,6,1);
  if (j->>'acceptedClicks')::integer is distinct from 10 or (j->>'acceptedManualCandidates')::integer is distinct from 6 then raise exception 'mixed split failed %',j; end if;
  j := pg_temp.wc_wallet_v1_preview_sync(10001,'preview-mixed-001',10,10,1);
  if (j->>'replayed')::boolean is distinct from true or (j->>'acceptedManualCandidates')::integer is distinct from 6 or (j->'user'->>'balance')::integer is distinct from 20 then raise exception 'duplicate changed credit %',j; end if;
  update pg_temp.users set last_sync=floor(extract(epoch from clock_timestamp())*1000)-60000;
  j := pg_temp.wc_wallet_v1_preview_sync(10001,'preview-auto-0001',3,0,1);
  if (j->>'acceptedManualCandidates')::integer is distinct from 0 then raise exception 'autoclick leaked %',j; end if;
  update pg_temp.users set last_sync=floor(extract(epoch from clock_timestamp())*1000)+1000;
  j := pg_temp.wc_wallet_v1_preview_sync(10001,'preview-too-fast1',20,20,1);
  if (j->>'acceptedManualCandidates')::integer is distinct from 0 then raise exception 'timing cap failed %',j; end if;
  if exists(select 1 from pg_temp.wc_wallet_v1 where manual_taps<>0 or eligible_coins<>0) then raise exception 'candidate taps credited to wallet'; end if;
end $qa$;
select 'wallet tap synthetic scenarios passed' result;
rollback;
""")
