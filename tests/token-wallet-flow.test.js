const {test}=require('node:test');
const a=require('node:assert/strict');
const {walletPreviewRequest}=require('../api/token-wallet-preview');
const {walletOperations}=require('../api/token-wallet-operations');
const ledger=require('../lib/token-wallet-ledger');
const env={VERCEL_ENV:'preview',WC_TOKEN_WALLET_PREVIEW:'1',WC_TOKEN_WALLET_ADMIN_PREVIEW:'1',WC_TOKEN_WALLET_STAGING_PROJECT:'abcdefghijklmnopqrst',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co',ADMIN_TELEGRAM_ID:'7'};
test('one synthetic player through server adapters, admin queue, paid mark and history',async()=>{
  const player='9', owner='7', requestId='fixture-request-009';
  let s=ledger.countVerified({...ledger.empty(),destinationReady:true},{source:'verified_manual',eligibleCoins:100000000,taps:100000});
  const records=new Map();
  const db={
    async rpc(name,p){
      if(name==='wc_wallet_v1_settle'){
        const row=records.get(p.p_request);
        a.equal(p.p_player,player);
        if(!row)return {data:false};
        if(row.status===p.p_status)return {data:true};
        if(row.status!=='pending')return {data:false};
        s=ledger.settle(s,p.p_request,p.p_status);
        row.status=p.p_status;
        return {data:true};
      }
      a.equal(name,'wc_wallet_v1_command');a.equal(p.p_player,player);
      if(p.p_action==='exchange' && s.eligibleCoins>0)s=ledger.exchange(s);
      if(p.p_action==='request' && !records.has(p.p_request)){
        s=ledger.request(s,p.p_request);
        records.set(p.p_request,{player_id:player,request_id:p.p_request,amd:s.pending.amd,status:'pending'});
      }
      return {data:{ok:true,enabled:true,...ledger.quote(s)}};
    },
    from(){
      let rows=Array.from(records.values()),fields=[];
      return {select(f){fields=f.split(',');return this;},eq(k,v){rows=rows.filter(row=>row[k]===v);return this;},order(){return this;},limit(){return {data:rows.map(r=>Object.fromEntries(fields.map(f=>[f,r[f]])))}}};
    }
  };
  const request=(action,payload)=>walletPreviewRequest(db,env,player,action,payload);
  const control=(actor,action,payload)=>walletOperations(db,env,actor,action,payload);
  a.equal((await request('tokenWalletStatus')).body.exchangeableTokens,100000);
  a.equal((await request('tokenExchange',{requestId:'fixture-exchange-009'})).body.milliDram,2500000);
  await request('tokenRequestWithdrawal',{requestId});await request('tokenRequestWithdrawal',{requestId});
  a.equal((await control(player,'tokenAdminQueue')).status,404);
  const before=(await control(owner,'tokenAdminQueue')).body.requests;
  a.equal(before.length,1);a.equal(before[0].amd,2500);a.equal(before[0].destination_ref,undefined);
  a.equal((await control('10','tokenPayoutHistory',{playerId:player})).body.requests.length,0);
  const decision={playerId:player,requestId,decision:'paid',simulationConfirmed:true};
  a.equal((await control(owner,'tokenAdminResolve',decision)).body.simulation,true);
  a.equal((await control(owner,'tokenAdminResolve',decision)).body.simulation,true);
  a.equal((await control(player,'tokenPayoutHistory')).body.requests[0].status,'paid');
  a.equal((await request('tokenWalletStatus')).body.canRequest,false);
  a.equal((await control(owner,'tokenAdminQueue')).body.requests.length,0);
});
