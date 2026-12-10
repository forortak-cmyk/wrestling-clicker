const {test}=require('node:test');
const a=require('node:assert/strict');
const {previewEnabled,walletPreviewRequest}=require('../api/token-wallet-preview');
const fixture={VERCEL_ENV:'preview',WC_TOKEN_WALLET_PREVIEW:'1',WC_TOKEN_WALLET_STAGING_PROJECT:'abcdefghijklmnopqrst',SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co'};
test('production or a preview pointing at the production database can never call the new wallet',async()=>{
  for(const env of [{...fixture,VERCEL_ENV:'production'},{...fixture,WC_TOKEN_WALLET_STAGING_PROJECT:'bgrvgzgqtryudztngkqm',SUPABASE_URL:'https://BGRVGZGQTRYUDZTNGKQM.supabase.co/'},{...fixture,WC_TOKEN_WALLET_PREVIEW:'0'}]){
    a.equal(previewEnabled(env),false);
    a.equal((await walletPreviewRequest({rpc(){a.fail('touched database')}},env,8,'tokenWalletStatus')).status,404);
  }
});
test('client claims cannot override Telegram owner, payout, clicks or provider destination',async()=>{
  const db={async rpc(name,args){
    a.equal(name,'wc_wallet_v1_command');
    a.deepEqual(args,{p_player:'8',p_action:'request',p_request:'request-00000088'});
    return {data:{ok:true,enabled:true,pending:true}};
  }};
  const r=await walletPreviewRequest(db,fixture,8,'tokenRequestWithdrawal',{requestId:'request-00000088',telegramId:9,manualTaps:1e9,amount:1e9,destinationRef:'fake'});
  a.equal(r.status,200);a.equal(r.body.pending,true);
});
test('bad or non-string IDs are rejected before a write call',async()=>{
  const r=await walletPreviewRequest({rpc(){a.fail('unexpected write');}},fixture,8,'tokenExchange',{requestId:['request-00000088']});
  a.equal(r.body.definitive,true);
});
test('an unavailable database returns a non-definitive retryable outcome',async()=>{
  const r=await walletPreviewRequest({async rpc(){return {error:{code:'missing_rpc'}}}},fixture,8,'tokenExchange',{requestId:'request-00000088'});
  a.equal(r.status,503); a.equal(r.body.definitive,undefined);
});
test('preview tap telemetry is default off and can only record the authenticated player',async()=>{
  const {previewTapSync}=require('../api/token-wallet-preview');
  const payload={batchId:'valid-tap-batch-77',clicks:4,manual:2,playerId:7};
  a.equal((await previewTapSync({rpc(){a.fail('default off');}},fixture,8,payload,1)).status,404);
  const enabled={...fixture,WC_TOKEN_WALLET_TAP_AUDIT_PREVIEW:'1'};
  const db={async rpc(name,p){
    a.equal(name,'wc_wallet_v1_preview_sync');
    a.deepEqual(p,{p_player:'8',p_batch:payload.batchId,p_clicks:4,p_manual:2,p_bp_per_tap:1});
    return {data:{ok:true,acceptedManualCandidates:2}};
  }};
  a.equal((await previewTapSync(db,enabled,8,payload,1)).status,200);
  a.equal((await previewTapSync({rpc(){a.fail('invalid count');}},enabled,8,{...payload,manual:5},1)).status,400);
});
