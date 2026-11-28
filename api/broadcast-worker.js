const {createClient}=require('@supabase/supabase-js');
module.exports=async(req,res)=>{
 if(req.method!=='POST'||req.headers['x-broadcast-key']!==process.env.BROADCAST_RUN_KEY)return res.status(403).json({error:'forbidden'});
 const db=createClient(process.env.SUPABASE_URL||'https://bgrvgzgqtryudztngkqm.supabase.co',process.env.SUPABASE_SERVICE_ROLE_KEY);
 const {data:rows,error}=await db.rpc('claim_broadcast_batch',{p_campaign:'wrestler_contest_preview_20261128',p_limit:10});
 if(error)return res.status(500).json({error:error.message});
 let sent=0,failed=0;
 for(const row of rows||[]){
 let status='failed',last_error=null;
 try{const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),8000);
 const response=await fetch('https://api.telegram.org/bot'+process.env.BOT_TOKEN+'/sendMessage',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({chat_id:row.telegram_id,text:row.message}),signal:controller.signal});
 clearTimeout(timeout);const responseData=await response.json();if(responseData.ok)status='sent';else last_error=String(responseData.description||response.status).slice(0,400)
 }catch(e){last_error=String(e).slice(0,400)}
 const {error:saveErr}=await db.from('broadcast_deliveries').update({status,last_error,sent_at:status==='sent'?new Date().toISOString():null,updated_at:new Date().toISOString()}).eq('campaign','wrestler_contest_preview_20261128').eq('telegram_id',row.telegram_id);
 if(saveErr)return res.status(500).json({error:'tracking failed'});
 if(status==='sent')sent++;else failed++;
 }
 res.json({sent,failed,processed:(rows||[]).length});
};