const {test} = require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const crypto=require('node:crypto');
const src=fs.readFileSync(require.resolve('../api/withdrawal-contact.js'),'utf8');
function make(failure,bodyStatus) {
  const rows=new Map();
  const deliveries=[];
  const token='synthetic-token';
  let dbTouched=0;
  const sign=(id)=>{
    const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id})});
    const key=crypto.createHmac('sha256','WebAppData').update(token).digest();
    p.set('hash',crypto.createHmac('sha256',key).update([...p].map(([k,v])=>k+'='+v).sort().join('\n')).digest('hex'));
    return p.toString();
  };
  const scope='synthetic-once';
  const api={exports:{}};
  const client={from(table) {
    dbTouched++;
    let payload, operation='select', fields;
    const filter={};
    const x={
      select(s){fields=s;return x},eq(k,v){filter[k]=v;return x},is(k,v){filter[k]=v;return x},
      order(){return x},limit(){return x},
      single(){return x},maybeSingle(){return x},
      insert(p){operation='insert';payload=p;return x},
      update(p){operation='update';payload=p;return x},
      then(resolve){
        let data=null,error=null;
        if(table==='withdrawals') {
          if (fields.includes('!inner')) data=[...rows].filter(([id,e])=>id==='2'&&filter.telegram_id===20&&e.status==='fallback'&&!e.dismissed_at).map(([id])=>({id}));
          else if (filter.id==='2') data={id:2,telegram_id:20,status:bodyStatus || 'pending'};
        }
        else if(operation==='insert'){
          if(rows.has(payload.withdrawal_id)) error={code:'23505'};
          else rows.set(payload.withdrawal_id,payload);
        }
        else if(operation==='update')Object.assign(rows.get(filter.withdrawal_id),payload);
        else data=rows.get(filter.withdrawal_id);
        resolve({data,error});
      }
    };
    return x;
  }};
  vm.runInNewContext(src,{module:api,require:n=>n==='@supabase/supabase-js'?{createClient:()=>client}:require(n),
    process:{env:{BOT_TOKEN:token,SUPABASE_SERVICE_ROLE_KEY:'fake',ADMIN_TELEGRAM_ID:'1',
      WITHDRAWAL_CONTACT_ONCE:[scope,2,20,Date.now()+1e5].join(':')}},URLSearchParams,Buffer,AbortSignal,
    fetch:async(_,opts)=>{
      deliveries.push(JSON.parse(opts.body));
      if(failure==='timeout') throw new Error('timeout');
      if(failure) return {ok:false,json:async()=>({ok:false,error_code:403})};
      return {ok:true,json:async()=>({ok:true,result:{message_id:123,chat:{id:20}}})};
    }});
  const call=async(body,headers={})=>{
    const res={setHeader(){},status(s){this.code=s;return this},json(data){this.data=data;return this}};
    await api.exports({method:'POST',headers,body},res);
    return res;
  };
  return {call,sign,scope,rows,deliveries,touched:()=>dbTouched};
}
test('only admin or scoped credential can send; scoped credential cannot choose another request',async()=>{
  const t=make();
  for(const b of [{action:'send',withdrawalId:'2',initData:t.sign(20)},{action:'list'}, {action:'send',withdrawalId:'3'}])
    assert.equal((await t.call(b,{authorization:'Bearer '+t.scope})).code,b.withdrawalId==='2'?200:403);
  assert.equal(t.deliveries.length,1);
  assert.equal((await t.call({action:'send',withdrawalId:'2',initData:t.sign(20)})).code,403);
  assert.equal(t.deliveries[0].chat_id,20);
  assert.match(t.deliveries[0].text,/wrestlingclicker@gmail\.com/);
  const duplicate=await t.call({action:'send',withdrawalId:'2',initData:t.sign(1)});
  assert.equal(duplicate.data.status,'accepted');assert.equal(duplicate.data.duplicate,true);
  assert.equal(t.deliveries.length,1);
});
test('definitive refusal gives an in-game notice only to the requesting player',async()=>{
  const t=make('refused'), query=(action,who)=>t.call({action,initData:t.sign(who),withdrawalId:'2'});
  assert.equal((await query('send',1)).data.status,'fallback');
  assert.equal((await query('notice',21)).data.notice,null);
  assert.equal((await query('notice',20)).data.notice.id,'2');
  await query('dismiss',21);
  assert.equal((await query('notice',20)).data.notice.id,'2');
  await query('dismiss',20);
  assert.equal((await query('notice',20)).data.notice,null);
});
test('unknown delivery is not resent; no send for resolved withdrawals',async()=>{
  const t=make('timeout'), closed=make(null,'paid');
  const call=t=>t.call({action:'send',withdrawalId:'2',initData:t.sign(1)});
  assert.equal((await call(t)).data.status,'unknown');
  assert.equal((await call(t)).data.duplicate,true);
  assert.equal(t.deliveries.length,1);
  assert.equal((await call(closed)).code,404);
  assert.equal(closed.deliveries.length,0);
});
