"""Create a query that exercises the candidate on session-private synthetic data only."""
from pathlib import Path
import re
a=Path(__file__).resolve().parents[1]/'docs/token-wallet-db-candidate.sql'
sql=a.read_text().replace('public.wc_wallet_v1','pg_temp.wc_wallet_v1')
sql=sql.replace('create table pg_temp.','create temporary table ')
sql=re.sub(r'(?im)^(alter table .* enable row level security;|revoke all .*;|grant .*;)\s*$', '',sql)
checks="""
insert into pg_temp.wc_wallet_v1(player_id, eligible_coins,manual_taps,destination_ref)
values ('fixture-a',100001000,99999,'11111111-1111-1111-1111-111111111111');
do $check$
declare j jsonb;
begin
  j := pg_temp.wc_wallet_v1_command('not-enrolled','status');
  if (j->>'enabled')::boolean is distinct from false then raise exception 'unknown player was enrolled'; end if;
  j := pg_temp.wc_wallet_v1_command('fixture-a','exchange','exchange-00000001');
  if (j->>'tokenBalance')::int is distinct from 100001 then raise exception 'bad exchange %',j; end if;
  j := pg_temp.wc_wallet_v1_command('fixture-a','exchange','exchange-00000001');
  if (j->>'replayed')::boolean is distinct from true or (j->>'tokenBalance')::int is distinct from 100001 then raise exception 'bad replay %',j; end if;
  j := pg_temp.wc_wallet_v1_command('fixture-a','request','withdraw-00000001');
  if (j->>'ok')::boolean is distinct from false then raise exception 'under threshold accepted %',j; end if;
  update pg_temp.wc_wallet_v1 set manual_taps=100000 where player_id='fixture-a';
  j := pg_temp.wc_wallet_v1_command('fixture-a','request','withdraw-00000001');
  if (j->>'tokenBalance')::int is distinct from 1 or (j->>'pending')::boolean is distinct from true then raise exception 'bad reserve %',j; end if;
  j := pg_temp.wc_wallet_v1_command('fixture-a','request','withdraw-00000002');
  if (j->>'ok')::boolean is distinct from false then raise exception 'double request accepted %',j; end if;
  if not pg_temp.wc_wallet_v1_settle('fixture-a','withdraw-00000001','rejected') then raise exception 'failed reject'; end if;
  if not pg_temp.wc_wallet_v1_settle('fixture-a','withdraw-00000001','rejected') then raise exception 'failed reject retry'; end if;
  j := pg_temp.wc_wallet_v1_command('fixture-a','status');
  if (j->>'tokenBalance')::int is distinct from 100001 or (j->>'canRequest')::boolean is distinct from true then raise exception 'bad restoration %',j; end if;
  perform pg_temp.wc_wallet_v1_command('fixture-a','request','withdraw-00000003');
  if not pg_temp.wc_wallet_v1_settle('fixture-a','withdraw-00000003','paid') then raise exception 'failed settle'; end if;
  if (select manual_taps from pg_temp.wc_wallet_v1 where player_id='fixture-a')<>0 then raise exception 'cycle was not reset'; end if;
end $check$;
"""
assert not re.search(r'\bpublic\.',sql+checks)
print("begin; set local lock_timeout='2s'; set local statement_timeout='8s';")
print(sql)
print(checks)
print("select 'wallet synthetic scenarios passed' as result; rollback;")
