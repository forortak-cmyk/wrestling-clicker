const {createClient}=require('@supabase/supabase-js');
module.exports=async(req,res)=>{
 if(req.method!=='POST'||req.headers['x-broadcast-key']!==process.env.BROADCAST_RUN_KEY)return res.status(403).json({error:'forbidden'});
 const campaign='wrestler_contest_preview_20261128';
 const db=createClient(process.env.SUPABASE_URL||'https://bgrvgzgqtryudztngkqm.supabase.co',process.env.SUPABASE_SERVICE_ROLE_KEY);
 const {data:rows,error}=await db.rpc('claim_broadcast_batch',{p_campaign:campaign,p_limit:10});
 if(error)return res.status(500).json({error:error.message});
 let sent=0,failed=0;
 for(const row of rows||[]){
   let status='failed',last_error=null;
   try{
     const ctrl=new AbortController();const t=setTimeout(()=>ctrl.abort(),9000);
     const r=await fetch('https://api.telegram.org/bot'+process.env.BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:row.telegram_id,text:row.message}),signal:ctrl.signal});clearTimeout(t);
     const payload=await r.json();if(payload.ok)status='sent';else last_error=String(payload.description||r.status).slice(0,400);
   }catch(e){last_error=String(e).slice(0,400);}
   const {error:up}=await db.from('broadcast_deliveries').update({status,last_error,sent_at:status==='sent'?new Date().toISOString():null,updated_at:new Date().toISOString()}).eq('campaign',campaign).eq('telegram_id',row.telegram_id);
   if(up)return res.status(500).json({error:'tracking failure'});
   if(status==='sent')sent++;else failed++;
 }
 return res.status(200).json({ok:true,sent,failed,claimed:(rows||[]).length});
};