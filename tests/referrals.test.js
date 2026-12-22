const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { createRequire } = require('node:module');
const path = require('node:path');
const vm = require('node:vm');

const fixtureKey = 'offline-only';
function launch(id, startParam) {
  const params = new URLSearchParams({
    auth_date: String(Math.floor(Date.now()/1000)),
    user: JSON.stringify({ id, first_name: 'Fixture' }),
  });
  if (startParam) params.set('start_param', startParam);
  const message = [...params].map(([k,v]) => k+'='+v).sort().join('\n');
  const secret = createHmac('sha256','WebAppData').update(fixtureKey).digest();
  params.set('hash',createHmac('sha256',secret).update(message).digest('hex'));
  return params.toString();
}

function setup() {
  const users = new Map();
  let inserts = 0;
  const db = { from(table) {
    assert.equal(table,'users');
    const filters = [];
    let operation = 'select', values, head = false;
    const q = {
      select(columns, opts) { head = opts?.head; return q; },
      eq(col, val) { filters.push([col,val]); return q; },
      insert(rows) { operation = 'insert'; values = rows[0]; return q; },
      update(row) { operation = 'update'; values = row; return q; },
      maybeSingle() { return Promise.resolve().then(() => run(true)); },
      single() { return Promise.resolve().then(() => run(true)); },
      then(resolve,reject) { return Promise.resolve().then(() => run(false)).then(resolve,reject); }
    };
    function run(single) {
      if (operation === 'insert') {
        if (users.has(values.telegram_id)) return { error:{code:'23505'} };
        inserts++;
        const row = {...values,state_version:0};
        users.set(row.telegram_id,row);
        return {data:{...row}};
      }
      const rows = [...users.values()].filter(row => filters.every(([k,v]) => row[k]===v));
      if (operation === 'update') rows.forEach(row => {Object.assign(row, values); row.state_version++;});
      if (head) return {count:rows.length};
      return {data:single ? (rows[0] ? {...rows[0]} : null) : rows.map(r=>({...r}))};
    }
    return q;
  } };
  const filename = path.resolve(__dirname,'../api/game.js');
  const realRequire = createRequire(filename);
  const context = {module:{exports:{}},require:n=>n==='@supabase/supabase-js'?{createClient:()=>db}:realRequire(n),
    process:{env:{BOT_TOKEN:fixtureKey,SUPABASE_SERVICE_ROLE_KEY:'offline-only',SUPABASE_URL:'http://offline.invalid'}},
    URLSearchParams, console};
  vm.runInNewContext(readFileSync(filename,'utf8'),context,{filename});
  async function run(initData, action='load', payload) {
    let status, data;
    await context.module.exports({method:'POST',body:{initData,action,payload}},
      {status(code){status=code;return this;},json(v){data=v;}});
    return {status,...data};
  }
  return {run,users,inserts:()=>inserts};
}

test('language requires signed identity and an existing player, never edits another account or balance',async()=>{
  const {users,run,inserts}=setup();
  const auth=launch(61,'tt_kz_bio');
  assert.equal((await run('bad','setLanguage',{language:'ru'})).status,401);
  assert.equal((await run(auth,'setLanguage',{language:'ru'})).status,404);
  assert.equal(inserts(),0);
  await run(auth);
  await run(launch(62));
  const initial={...users.get(61)};
  for (const language of ['RU','kz','ru-RU','constructor','__proto__',['ru'],{},0,null]) {
    assert.equal((await run(auth,'setLanguage',{language})).status,400);
  }
  assert.deepEqual(users.get(61),initial);
  for (const language of ['ru','kk','en','hy']) {
    const r=await run(auth,'setLanguage',{language,telegram_id:62,balance:10});
    assert.equal(r.status,200);
    assert.equal(r.language,language);
    assert.equal((await run(launch(61,'ig_kz_bio'))).user.ui_language,language);
    assert.equal(users.get(61).balance,initial.balance);
    assert.equal(users.get(61).first_campaign,'tt_kz_bio');
    assert.equal(users.get(62).ui_language,undefined);
  }
});

test('new invited player is linked and credited once, and inviter can claim once', async () => {
  const {run, users, inserts} = setup();
  await run(launch(51));
  const [first,second] = await Promise.all([run(launch(61,'ref_51')),run(launch(61,'ref_51'))]);
  for(const response of [first,second]) {
    assert.equal(response.status,200);
    assert.equal(response.user.referrer_id,51);
    assert.equal(response.user.balance,5000);
  }
  assert.equal(inserts(),2);
  assert.equal(users.get(61).total_earned,5000);
  const list = await run(launch(51),'referralsList');
  assert.equal(list.refCount,1);
  assert.equal(list.availableRefBonus,10500);
  const paid = await run(launch(51),'claimReferral');
  assert.equal(paid.claimed,10500);
  assert.equal((await run(launch(51),'claimReferral')).status,400);
});

test('old accounts cannot be transferred or retroactively linked by a referral link', async () => {
  const {run} = setup();
  await run(launch(51));
  await run(launch(52));
  await run(launch(61,'ref_51'));
  assert.equal((await run(launch(61,'ref_52'))).user.referrer_id,51);
  await run(launch(62));
  const result = await run(launch(62,'ref_51'));
  assert.equal(result.user.referrer_id,null);
  assert.equal(result.user.balance,0);
});

test('self, unknown, unrelated, and malformed codes have no bonus and normal login works', async () => {
  const {run} = setup();
  await run(launch(51));
  for (const [id,code] of [[61,'ref_61'],[62,'ref_999'],[63,'tiktok_51'],[64,'ref_51x']]) {
    const result = await run(launch(id,code));
    assert.equal(result.status,200);
    assert.equal(result.user.referrer_id,null);
    assert.equal(result.user.balance,0);
  }
});

test('manual entry still works and the frontend shares the correct Mini App link', async () => {
  const {run} = setup();
  await run(launch(51));
  await run(launch(61));
  assert.equal((await run(launch(61),'setReferrer',{referrerId:51})).user.referrer_id,51);
  const html = readFileSync(path.resolve(__dirname,'../index.html'),'utf8');
  const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
    .map(m=>m[1]).find(t=>t.includes('const app = {'));
  const shared = [];
  const clipboard = [];
  const telegram = {
    initDataUnsafe:{user:{id:51}},
    openTelegramLink:url=>shared.push(url),
    showAlert:()=>{},
  };
  const app = vm.runInNewContext(script.replace(/void app\.loadNewsChannel\(\);|\bapp\.init\(\);/g,'')+'\napp',{
    window:{Telegram:{WebApp:telegram}},navigator:{clipboard:{writeText:async text=>clipboard.push(text)}},
    URL, Date, console
  });
  assert.equal(app.getReferralLink(),null);
  app.dataLoaded = true;
  app.shareReferralLink();
  await app.copyReferralLink();
  assert.equal(new URL(shared[0]).searchParams.get('url'),'https://t.me/Wrestler_clicker_bot/app?startapp=ref_51');
  assert.equal(clipboard[0],'https://t.me/Wrestler_clicker_bot/app?startapp=ref_51');
});

test('diamond spending and season rewards are independent of money and referrals',async()=>{
 const {run,users}=setup();
 await run(launch(51));
 await run(launch(61,'ref_51'));
 const u=users.get(61);
 Object.assign(u,{diamonds:600,diamond_debt:0,bp_points:363});
 const before=[u.balance,u.total_earned,u.click_power];
 const buy=(itemId,opts={})=>run(launch(61),'diamondItem',{itemId,season:u.bp_season,...opts});
 assert.equal((await buy('pass',{season:-1})).ok,false);
 assert.equal((await buy('pass',{price:0})).user.diamonds,100);
 assert.equal((await buy('pass')).ok,false);
 assert.equal((await buy('spark')).user.diamonds,70);
 assert.equal((await buy('spark')).ok,false);
 assert.equal((await buy('spark',{equip:false})).user.diamonds,70);
 assert.equal((await buy('strike')).user.diamonds,0);
 assert.equal((await buy('belt')).ok,false);
 const claim=()=>run(launch(61),'claimBattlePassReward',{level:1,track:'premium'});
 assert.equal((await claim()).user.diamonds,2);
 assert.equal((await claim()).ok,false);
 assert.deepEqual([u.balance,u.total_earned,u.click_power],before);
 assert.equal((await run(launch(51),'referralsList')).availableRefBonus,10000+Math.floor(before[1]*0.1));
});
