const crypto=require('node:crypto');
const offer={id:'auto24v1',stars:5,hours:24};
function sign(token,...fields){
  return crypto.createHmac('sha256',token).update(['auto',...fields].join('|')).digest('hex').slice(0,32);
}
function orderFor(id,token){
  const n=crypto.randomBytes(8).toString('hex');
  return {t:'auto',u:id,p:offer.id,n,s:sign(token,offer.id,id,n)};
}
function validOrder(o,id,total,currency,token){
  return o?.t==='auto' && o.u===id && Number.isSafeInteger(id) &&
    o.p===offer.id && currency==='XTR' && total===offer.stars &&
    typeof o.n==='string' && /^[0-9a-f]{16}$/.test(o.n) && !!token && o.s===sign(token,offer.id,id,o.n);
}
// Telegram is the receipt store. Rebuild from unique charges, ignoring refunded ones.
function expiry(rows,id,token){
  const paid=new Map(), refunds=new Set();
  for(const tx of rows){
    if(tx.receiver && !tx.source) refunds.add(tx.id);
    const source=tx.source;
    if(!tx.id || !Number.isSafeInteger(tx.date) || source?.type!=='user' ||
       source.user?.id!==id || source.transaction_type!=='invoice_payment') continue;
    let order;
    try { order=JSON.parse(source.invoice_payload); } catch { continue; }
    if(validOrder(order,id,tx.amount,'XTR',token)) paid.set(tx.id,tx.date*1000);
  }
  for(const key of refunds) paid.delete(key);
  return [...paid.values()].sort((a,b)=>a-b).reduce((until,date)=>Math.max(until,date)+offer.hours*3600000,0);
}
async function lookup(id,token){
  const rows=[], signal=AbortSignal.timeout(6500);
  for(let offset=0;offset<10000;offset+=100){
    const r=await fetch('https://api.telegram.org/bot'+token+'/getStarTransactions?limit=100&offset='+offset,{signal});
    const body=await r.json();
    if(!body.ok || !Array.isArray(body.result?.transactions)) throw Error('Unavailable');
    rows.push(...body.result.transactions);
    if(body.result.transactions.length<100) return makePass(expiry(rows,id,token),id,token,Date.now());
  }
  throw Error('Incomplete history');
}
function makePass(until,id,token,now){
  if(until<=now) return null;
  const end=Math.min(until,now+120000);
  return {until,end,s:sign(token,'pass',id,end)};
}
function acceptedTaps(payload,user,now,interval,id,token){
  const elapsed=Math.min(60000,Math.max(0,now-(Number(user.last_sync)||now)));
  const budget=Math.floor(elapsed/interval);
  const manual=Math.min(budget,Math.max(0,parseInt(payload?.clicks,10)||0));
  const pass=payload?.autoPass;
  if(!Number.isSafeInteger(pass?.end) || pass.end<=now || pass.s!==sign(token,'pass',id,pass.end)) return manual;
  const slots=Math.floor(now/250)-Math.floor((now-elapsed)/250);
  return manual+Math.min(Math.max(0,parseInt(payload.autoClicks,10)||0),slots,budget-manual);
}
module.exports={offer,orderFor,validOrder,lookup,expiry,makePass,acceptedTaps};
