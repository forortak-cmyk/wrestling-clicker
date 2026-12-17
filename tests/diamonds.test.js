const {test}=require('node:test');
const assert=require('node:assert/strict');
const {packs,orderPack,items,purchase,passReward}=require('../lib/diamonds');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const {createRequire}=require('node:module');
test('prices match database, payer, currency and amount',()=>{
 const sql=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261217110500_affordable_diamonds.sql'),'utf8');
 for(const p of packs){
  const order={t:'diamonds',u:17,p:p.id};
  assert.equal(orderPack(order,17,p.stars,'XTR'),p);
  assert.equal(orderPack(order,18,p.stars,'XTR'),null);
  assert.equal(orderPack(order,17,p.stars+1,'XTR'),null);
  assert.equal(orderPack(order,17,p.stars,'AMD'),null);
  assert.ok(sql.includes('when '+p.stars+' then '+p.amount));
 }
 assert.equal(items[0].price+items[1].price,100);
 assert.equal(Array.from({length:100},(_,i)=>passReward(i+1).diamonds).reduce((a,b)=>a+b),280);
});
test('VIP expires once after 30 days and no product changes a monetary field',()=>{
 const u={diamonds:9000,bp_season:11};
 for(const {id,price} of items){
  const patch=purchase(u,id,11,1000);
  assert.equal(patch.diamonds,9000-price);
  assert.ok(Object.keys(patch).every(k=>k.startsWith('diamond')));
 }
 const v=purchase(u,'vip',11,1000);
 assert.equal(v.diamond_vip_until,1000+30*86400000);
 assert.equal(purchase({...u,...v},'vip',11,2000),null);
 assert.ok(purchase({...u,...v},'vip',11,v.diamond_vip_until));
});
test('payment callback requires matching live ledger and credits diamonds only',async()=>{
 const f=path.join(__dirname,'../api/webhook.js'),local=createRequire(f);
 const calls=[],api={exports:{}};
 let rows=[];
 const db={rpc:async(name,args)=>{calls.push([name,args]);return {data:true}}};
 const context={module:api,require:k=>k==='@supabase/supabase-js'?{createClient:()=>db}:local(k),
  process:{env:{BOT_TOKEN:'fixture',SUPABASE_SERVICE_ROLE_KEY:'test'}},console,AbortSignal,
  fetch:async()=>({json:async()=>({ok:true,result:{transactions:rows}})})};
 vm.runInNewContext(fs.readFileSync(f,'utf8'),context);
 const invoice_payload=JSON.stringify({t:'diamonds',p:'g5',u:17,n:'sample'});
 const pay={invoice_payload,currency:'XTR',telegram_payment_charge_id:'abc1234',total_amount:5};
 const run=async(refund=false)=>{let code;await api.exports({method:'POST',body:{message:{chat:{id:17},from:{id:17},[refund?'refunded_payment':'successful_payment']:pay}}},
 {status(n){code=n;return this},send(){}});return code;};
 assert.equal(await run(),503);assert.equal(calls.length,0);
 const peer={type:'user',transaction_type:'invoice_payment',user:{id:17},invoice_payload};
 rows=[{id:'abc1234',amount:5,source:peer}];
 assert.equal(await run(),200);
 assert.equal(calls[0][0],'record_diamond_payment');
 assert.equal(calls[0][1].p_refund,false);
 assert.equal(await run(true),503);
 rows=[{id:'abc1234',amount:-5,receiver:peer}];
 assert.equal(await run(true),200);assert.equal(calls[1][1].p_refund,true);
});
