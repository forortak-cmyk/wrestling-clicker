const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {createRequire}=require('node:module');
const {createHmac}=require('node:crypto');
const vm=require('node:vm');
const {list,valid,count}=require('../arena/languages');
const {copy,forUser}=require('../lib/player-copy');
const {parseRates}=require('../lib/display-rates');
const read=path=>readFileSync(require.resolve('../'+path),'utf8');

test('language counts include unselected accounts, never guessed from name or source',()=>{
  assert.deepEqual(Object.fromEntries(Object.entries(list).map(([k,v])=>[k,v.currency])),
    {hy:'AMD',ru:'RUB',kk:'KZT',en:'USD'});
  const users=[{username:'Հայ',first_campaign:'tt_kz_bio'},...['kk','ru','ru','hy','en',null,'constructor'].map(ui_language=>({ui_language}))];
  assert.deepEqual(count(users),{kk:1,hy:1,en:1,ru:2,unset:3});
  users[1].ui_language='en';
  assert.deepEqual(count(users),{kk:0,hy:1,en:2,ru:2,unset:3});
  assert.equal(valid(['hy']),false);
});

test('display rates reject wrong base, obsolete, future or invalid quotes',()=>{
  const now=Date.parse('2026-12-22T15:05Z');
  const sample={base:'AMD',quote:'KZT',date:'2026-12-21',rate:1.2951};
  const values=[{base:'GBP'},{quote:'EUR'},{rate:0},{rate:-1},{rate:Infinity},{rate:'4'},
    {date:'2026-02-31'},{date:'2026-12-14'},{date:'2026-12-23'},{date:'yesterday'}];
  assert.deepEqual(parseRates([null,...values.map(item=>({...sample,...item}))],now),{});
  assert.deepEqual(parseRates([sample],now),{KZT:{date:sample.date,rate:sample.rate}});
  assert.deepEqual(parseRates(null,now),{});
});

test('public FX route needs neither a Telegram session nor service credentials',async()=>{
  const filename=require.resolve('../api/game.js');
  const local=createRequire(filename),api={exports:{}};
  const fake={getRates:res=>res.status(200).json({base:'AMD'})};
  vm.runInNewContext(readFileSync(filename,'utf8'),{
    module:api,require:s=>s==='@supabase/supabase-js'?{createClient(){assert.fail('unexpected DB access')}}:
      s==='../lib/display-rates'?fake:local(s),process:{env:{}},console
  });
  const res={status(n){this.code=n;return this},json(data){this.data=data}};
  await api.exports({method:'GET',query:{public:'rates'}},res);
  assert.equal(res.code,200);
  assert.equal(res.data.base,'AMD');
});

test('translated labels cover authored game strings, accessible names and the catalog',()=>{
  const html=read('index.html');
  const {window}=vm.createContext({window:{}});
  vm.runInNewContext(read('arena/translations.js'),{window});
  const words=window.WCTranslations;
  const all=[];
  const text=html.split('<script>')[0].replace(/<!--[\s\S]*?-->/g,'');
  for (const m of text.matchAll(/(?:aria-label|placeholder|title)="([^"]+)"/g)) all.push(m[1]);
  for (const phrase of text.split(/<[^>]+>/g)) all.push(phrase.trim());
  for (const m of html.matchAll(/\b(?:tr\(|name:\s*)(['"])([^\n'"]+)\1/g)) all.push(m[2].replace(/\\n/g,'\n'));
  for (const item of require('../lib/diamonds').items) all.push(item.title);
  for (const key of all.filter(t=>/[Ա-և]/.test(t))) {
    assert.equal(words[key]?.length,3,key);
    assert.ok(words[key].every(s=>s.trim() && !/[Ա-և֏]/.test(s)),key);
  }
});

test('bot uses explicit preference and falls back to Telegram only for copy',async()=>{
  const db={from:()=>({select(){return this},eq(){return this},maybeSingle:async()=>({data:{ui_language:'kk'}})})};
  assert.equal((await forUser(db,22,'ru-RU')).play,copy('kk').play);
  assert.equal((await forUser(null,22,'en-US')).play,copy('en').play);
  assert.equal((await forUser(null,22,'bad')).play,copy('hy').play);
  for (const code of Object.keys(list)) {
    assert.match(copy(code).contact,/wrestlingclicker@gmail\.com/);
    assert.ok(copy(code).auto.length<=32);
    assert.ok(copy(code).diamondInfo.length<=255);
  }
});

function signed(id) {
  const p=new URLSearchParams({user:JSON.stringify({id}),auth_date:String(Math.floor(Date.now()/1000))});
  const key=createHmac('sha256','WebAppData').update('fixture').digest();
  const check=[...p].map(([k,v])=>k+'='+v).sort().join('\n');
  p.set('hash',createHmac('sha256',key).update(check).digest('hex'));
  return p.toString();
}

test('admin only, all pages counted, KZ window strictly parsed and isolated',async()=>{
  const filename=require.resolve('../api/admin-data.js');
  const local=createRequire(filename),calls=[];
  const users=Array.from({length:502},(_,i)=>({telegram_id:i+1,ui_language:i<500?'hy':i===500?'kk':null}));
  const db={
    rpc:async(name,args)=>{calls.push([name,args]);return {data:{sources:[]}}},
    from(table) {
      assert.equal(table,'users');
      return { select(keys){assert.ok(keys.includes('ui_language'));return this},order(){return this},
        range(start,end){return {data:users.slice(start,end+1)}}};
    }
  };
  const api={exports:{}};
  vm.runInNewContext(readFileSync(filename,'utf8'),{
    module:api,require:s=>s==='@supabase/supabase-js'?{createClient:()=>db}:local(s),
    process:{env:{BOT_TOKEN:'fixture',ADMIN_TELEGRAM_ID:'9',SUPABASE_SERVICE_ROLE_KEY:'offline'}},
    fetch:async()=>({json:async()=>({ok:true,result:{transactions:[]}})}),URLSearchParams,console
  });
  async function run(id,extra={}) {
    const res={status(n){this.code=n;return this},json(body){this.body=body}};
    await api.exports({method:'POST',body:{initData:signed(id),...extra}},res);
    return res;
  }
  assert.equal((await run(3)).code,403);
  assert.equal((await run(3,{action:'kzReport'})).code,403);
  for(const from of ['2026-02-29','not a date',42,{}]) assert.equal((await run(9,{action:'kzReport',from})).code,400);
  assert.equal(calls.length,0);
  const r=await run(9,{action:'kzReport',from:'2026-12-01'});
  assert.equal(r.code,200);
  assert.equal(calls[0][0],'kazakhstan_campaign_metrics');
  assert.equal(calls[0][1].p_from,'2026-12-01');
  const all=await run(9);
  assert.equal(all.body.stats.totalUsers,502);
  assert.deepEqual(all.body.stats.languages,{hy:500,ru:0,en:0,kk:1,unset:1});
});
