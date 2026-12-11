'use strict';
const crypto = require('node:crypto');
const DEMO_START_COINS=100000500, DEMO_START_TAPS=133334;
const ACTION='walletOwnerDemo';
function enabled(env,actor) {
  return env.WC_WALLET_OWNER_DEMO==='1' && env.VERCEL_ENV==='production' &&
    /^[1-9][0-9]{0,18}$/.test(env.ADMIN_TELEGRAM_ID||'') &&
    String(actor)===env.ADMIN_TELEGRAM_ID && typeof env.BOT_TOKEN==='string' && env.BOT_TOKEN.length>0;
}
function signature(env,data) {
  const key=crypto.createHmac('sha256',env.BOT_TOKEN).update('wrestling-clicker:owner-demo:v1').digest();
  return crypto.createHmac('sha256',key).update(data).digest('base64url');
}
function sign(env,state) {
  const data=Buffer.from(JSON.stringify(state)).toString('base64url');
  return data+'.'+signature(env,data);
}
function read(env,actor,token,now) {
  if(typeof token!=='string'||token.length>2048) return null;
  const [data,mac,extra]=token.split('.');
  if(extra!==undefined||!data||!mac||!/^[A-Za-z0-9_-]{43}$/.test(mac))return null;
  const expected=signature(env,data);
  if(!crypto.timingSafeEqual(Buffer.from(mac),Buffer.from(expected)))return null;
  try {
    const s=JSON.parse(Buffer.from(data,'base64url').toString('utf8'));
    return s.version===1&&s.actor===String(actor)&&s.expires>now?s:null;
  }catch{return null;}
}
function response(env,s) {
  const amd=Math.floor(s.tokens/40);
  return {ok:true,simulation:true,state:sign(env,s),coins:s.coins,tokens:s.tokens,amd,
    exchangeableTokens:Math.floor(s.coins/1000),pending:s.pending,last:s.last,
    canRequest:!s.pending&&amd>=2500&&s.taps>=100000};
}
// Stateless and deliberately disposable. No real game balances, RPCs, destination,
// Telegram notifications or money movement. A snapshot can be reset/replayed;
// this is a UI demonstration, NOT proof of production payment idempotency.
function run(env,actor,payload,now=Date.now()) {
  const failure=(status,error)=>({status,body:{ok:false,error,simulation:true}});
  if(!enabled(env,actor))return failure(404,'not_available');
  const op=payload?.op;
  if(op==='start'){
    const s={version:1,actor:String(actor),expires:now+3600000,
      coins:DEMO_START_COINS,taps:DEMO_START_TAPS,tokens:0,pending:null,last:null};
    return {status:200,body:response(env,s)};
  }
  const s=read(env,actor,payload?.state,now);
  if(!s)return failure(409,'demo_expired');
  if(op==='exchange'){
    const n=Math.floor(s.coins/1000);
    if(!n)return failure(409,'nothing_to_exchange');
    s.coins-=n*1000;s.tokens+=n;
  }else if(op==='request'){
    const amd=Math.floor(s.tokens/40);
    if(s.pending||amd<2500||s.taps<100000)return failure(409,'not_eligible');
    s.pending={amd,tokens:amd*40};s.tokens-=s.pending.tokens;s.last=null;
  }else if(op==='reject'||op==='settle'){
    if(!s.pending||payload.confirmSimulation!==true)return failure(409,'not_pending');
    if(op==='reject')s.tokens+=s.pending.tokens;else s.taps=0;
    s.last={status:op==='reject'?'rejected':'simulated',amd:s.pending.amd};s.pending=null;
  }else if(op!=='status')return failure(400,'unknown_demo_action');
  return {status:200,body:response(env,s)};
}
module.exports={ACTION,enabled,run};
