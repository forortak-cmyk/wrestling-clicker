const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const CAMPAIGN = 'wrestler_return_20261128';
const db = createClient(
  process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co',
  process.env.SUPABASE_SERVICE_ROLE_KEY || ''
);

function authorized(token) {
  const expected = process.env.BROADCAST_RUN_KEY || '';
  if (!expected || typeof token !== 'string') return false;
  const a = Buffer.from(expected), b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a,b);
}

module.exports = async function handler(req,res) {
  if (req.method !== 'POST') return res.status(405).json({ok:false});
  res.setHeader('Cache-Control','no-store');
  if (!authorized(req.headers['x-broadcast-key'])) return res.status(403).json({ok:false,error:'Forbidden'});
  if (req.body?.campaign !== CAMPAIGN) return res.status(400).json({ok:false,error:'Unknown campaign'});
  if (!process.env.BOT_TOKEN || !process.env.SUPABASE_SERVICE_ROLE_KEY) return res.status(503).json({ok:false,error:'Not configured'});
  const limit = Math.min(Math.max(Number(req.body?.limit)||12,1),12);
  if (req.body?.dryRun === true) {
    const {count,error} = await db.from('broadcast_deliveries').select('telegram_id',{count:'exact',head:true}).eq('campaign',CAMPAIGN).eq('status','pending');
    if (error) return res.status(500).json({ok:false,error:'DB unavailable'});
    return res.json({ok:true,pending:count,campaign:CAMPAIGN});
  }

  const {data:batch,error:claimError} = await db.rpc('claim_broadcast_batch',{p_campaign:CAMPAIGN,p_limit:limit});
  if (claimError) {console.error('Claim failed:',claimError.message);return res.status(503).json({ok:false,error:'Claim failed'});}
  let sent=0,failed=0;
  for (const target of batch||[]) {
    let status='failed',last_error=null;
    try {
      for (let attempt=0;attempt<2;attempt++) {
        const controller = new AbortController();
        const timeout = setTimeout(()=>controller.abort(),8500);
        let response;
        try {
          response=await fetch('https://api.telegram.org/bot'+process.env.BOT_TOKEN+'/sendMessage',{
            method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({chat_id:target.telegram_id,text:target.message,disable_web_page_preview:true}),
            signal:controller.signal
          });
        } finally {clearTimeout(timeout);}
        const payload=await response.json();
        if (payload.ok) {status='sent';break;}
        const retryAfter=Number(payload.parameters?.retry_after||0);
        last_error=String(payload.description||'Telegram error').slice(0,300);
        if (response.status===429 && attempt===0 && retryAfter>0 && retryAfter<=4) {
          await new Promise(r=>setTimeout(r,retryAfter*1000));continue;
        }
        break;
      }
    } catch(e) {last_error=String(e?.message||'Network error').slice(0,300);}
    const {error:updateError} = await db.from('broadcast_deliveries')
       .update({status,sent_at:status==='sent'?new Date().toISOString():null,last_error,updated_at:new Date().toISOString()})
       .eq('campaign',CAMPAIGN).eq('telegram_id',target.telegram_id).eq('status','sending');
    if (updateError) console.error('Delivery log failed',updateError.message);
    if (status==='sent') sent++; else failed++;
    await new Promise(r=>setTimeout(r,80));
  }
  const {data:rows,error:statsError} = await db.from('broadcast_deliveries')
     .select('status').eq('campaign',CAMPAIGN);
  const stats={total:0,pending:0,sending:0,sent:0,failed:0};
  if (!statsError) for (const row of rows||[]) {stats.total++;if (stats[row.status]!==undefined) stats[row.status]++;}
  return res.status(200).json({ok:true,batch:(batch||[]).length,sent,failed,stats});
};