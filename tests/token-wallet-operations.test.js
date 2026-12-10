const {test}=require('node:test');
const a=require('node:assert/strict');
const {walletOperations,isWalletOperator}=require('../api/token-wallet-operations');
const env={VERCEL_ENV:'preview',WC_TOKEN_WALLET_PREVIEW:'1',WC_TOKEN_WALLET_ADMIN_PREVIEW:'1',WC_TOKEN_WALLET_STAGING_PROJECT:'abcdefghijklmnopqrst',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',ADMIN_TELEGRAM_ID:'7'};
const poison={from(){a.fail('must not reach database')},rpc(){a.fail('must not reach database')}};
test('queue/admin settlement are restricted to the authenticated configured owner and preview',async()=>{
  for(const [e,actor]of [[env,8],[{...env,VERCEL_ENV:'production'},7],[{...env,WC_TOKEN_WALLET_ADMIN_PREVIEW:'0'},7]]){
    a.equal(isWalletOperator(e,actor),false);
    a.equal((await walletOperations(poison,e,actor,'tokenAdminQueue')).status,404);
    a.equal((await walletOperations(poison,e,actor,'tokenAdminResolve',{actorId:'7'})).status,404);
  }
});
test('player history returns only the signed player and excludes routing references',async()=>{
  const calls=[];
  const db={from:table=>{calls.push(['table',table]);return chain;}};
  const chain={select:f=>{calls.push(['fields',f]);return chain;},eq:(k,v)=>{calls.push(['eq',k,v]);return chain;},order:()=>chain,
    limit:async()=>({data:[{request_id:'fixture-request-009',amd:2500,status:'pending'}]})};
  const r=await walletOperations(db,env,9,'tokenPayoutHistory',{playerId:'3'});
  a.equal(r.body.requests[0].amd,2500);
  a.deepEqual(calls,[['table','wc_wallet_v1_payouts'],['fields','request_id,amd,status,created_at'],['eq','player_id','9']]);
});
test('owner can resolve a test request only with explicit simulation confirmation',async()=>{
  const id='fixture-request-009';
  const req={playerId:'9',requestId:id,decision:'rejected'};
  a.equal((await walletOperations(poison,env,7,'tokenAdminResolve',req)).status,400);
  let calls=0;
  const db={async rpc(name,p){calls++;a.equal(name,'wc_wallet_v1_settle');a.deepEqual(p,{p_player:'9',p_request:id,p_status:'rejected'});return {data:true};}};
  const r=await walletOperations(db,env,7,'tokenAdminResolve',{...req,simulationConfirmed:true});
  a.equal(r.body.simulation,true);a.equal(calls,1);
});
test('owner queue is limited to pending and no bank data is read',async()=>{
  const chain={select(f){a.equal(f,'player_id,request_id,amd,status,created_at');return this;},eq(k,v){a.equal(k,'status');a.equal(v,'pending');return this;},
  order(){return this;},limit(){return {data:[{player_id:'9',amd:2500,status:'pending'}]};}};
  const r=await walletOperations({from:()=>chain},env,7,'tokenAdminQueue');
  a.equal(r.body.requests[0].player_id,'9');a.equal(r.body.simulation,true);
});
