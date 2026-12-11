const {test}=require('node:test');
const a=require('node:assert/strict');
const {enabled,run}=require('../lib/token-wallet-owner-demo');
const env={WC_WALLET_OWNER_DEMO:'1',VERCEL_ENV:'production',ADMIN_TELEGRAM_ID:'123',BOT_TOKEN:'synthetic-test-secret'};
const actor=123;
const call=(op,state,extra={})=>run(env,actor,{op,state,confirmSimulation:true,...extra},1000);
test('only configured owner and production flag; no client privilege override',()=>{
 for(const [e,id] of [[{...env,WC_WALLET_OWNER_DEMO:'0'},actor],[{...env,VERCEL_ENV:'preview'},actor],[env,999]]) {
   a.equal(enabled(e,id),false);
   a.equal(run(e,id,{op:'start',actor},1000).status,404);
 }
});
test('demo exchange, reserve, reject, simulate and reset without real payments',()=>{
 const s=call('start').body;a.equal(s.simulation,true);
 const e=call('exchange',s.state).body;a.equal(e.tokens,100000);a.equal(e.coins,500);a.equal(e.amd,2500);
 const q=call('request',e.state).body;a.equal(q.pending.amd,2500);a.equal(q.tokens,0);
 a.equal(call('request',q.state).status,409);
 const r=call('reject',q.state).body;a.equal(r.tokens,100000);a.equal(r.canRequest,true);
 const q2=call('request',r.state).body;
 a.equal(call('settle',q2.state,{confirmSimulation:false}).status,409);
 const p=call('settle',q2.state).body;a.equal(p.last.status,'simulated');a.equal(p.canRequest,false);a.equal(p.tokens,0);
});
test('tampered, expired or unrelated signed state rejected',()=>{
 const s=call('start').body.state;
 a.equal(call('exchange','X'+s).status,409);
 a.equal(run(env,actor,{op:'exchange',state:s},3601001).status,409);
 a.equal(run({...env,ADMIN_TELEGRAM_ID:'124'},124,{op:'exchange',state:s},1000).status,409);
});
