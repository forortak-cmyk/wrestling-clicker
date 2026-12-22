const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID;
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

function verifyTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;
  params.delete('hash');

  const pairs = [];
  for (const [key, value] of params.entries()) pairs.push(`${key}=${value}`);
  pairs.sort();
  const dataCheckString = pairs.join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');

  if (!/^[a-f0-9]{64}$/.test(hash) || !crypto.timingSafeEqual(Buffer.from(computedHash,'hex'),Buffer.from(hash,'hex'))) return null;

  const authDate = parseInt(params.get('auth_date'), 10);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || now - authDate > 3600 || authDate > now + 60) return null;

  const userJson = params.get('user');
  if (!userJson) return null;
  try {
    return JSON.parse(userJson);
  } catch {
    return null;
  }
}

const statuses = ['pending','sending','sent','failed','skipped','unknown'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = value => /^[1-9][0-9]{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
const hour = 3600000;

async function checked(request) {
  const result = await request;
  if (result.error) throw new Error('Storage unavailable');
  return result;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).json({ok:false,error:'Method not allowed'});
  if (!BOT_TOKEN || !SUPABASE_SERVICE_ROLE_KEY || !ADMIN_ID) return res.status(503).json({ok:false,error:'Unavailable'});
  const {initData, action, text, recipientIds, id: inputId} = req.body || {};
  const user = typeof initData === 'string' && verifyTelegramInitData(initData,BOT_TOKEN);
  if (!user || String(user.id) !== String(ADMIN_ID)) return res.status(403).json({ok:false,error:'Reopen /admin in Telegram'});
  const db = createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY);
  let id = String(inputId || '');
  try {
    if (action==='list') {
      const recipients=[];
      for(let offset=0; offset<=5000; offset+=500) {
        const {data}=await checked(db.from('news_notification_preferences')
           .select('telegram_id,users!inner(username,ui_language)').eq('enabled',true)
           .order('telegram_id').range(offset,offset+499));
        for(const row of data) recipients.push({
          id:String(row.telegram_id),name:String(row.users?.username||'Игрок'),
          language:row.users?.ui_language || 'unset'
        });
        if(recipients.length>5000) return res.status(409).json({ok:false,error:'Too many recipients'});
        if(data.length<500) break;
      }
      return res.status(200).json({ok:true,recipients});
    }
    if (!uuid.test(id) || !['start','next','status'].includes(action))
      return res.status(400).json({ok:false,error:'Invalid campaign'});
    if(action==='start') {
      const message = typeof text==='string' ? text.trim() : '';
      if(!message || message.length>3600 || !Array.isArray(recipientIds) ||
        recipientIds.length<1 || recipientIds.length>5000 || recipientIds.some(x=>typeof x!=='string'||!validId(x)))
        return res.status(400).json({ok:false,error:'Invalid text or selection'});
      const ids=[...new Set(recipientIds)].sort();
      const fingerprint=crypto.createHash('sha256').update(JSON.stringify([message,ids])).digest('hex');
      const started=await db.rpc('start_news_notification',{p_id:id,p_fingerprint:fingerprint,p_message:message,p_ids:ids});
      if(started.error?.message==='no_subscribed_recipients') return res.status(409).json({ok:false,error:'No subscribed recipients'});
      if(started.error || typeof started.data!=='string' || !uuid.test(started.data)) throw new Error('Campaign could not be created');
      id=started.data;
    }
    const {data:campaign}=await checked(db.from('news_notification_campaigns')
      .select('message,created_at').eq('id',id).maybeSingle());
    if(!campaign) return res.status(404).json({ok:false,error:'Campaign not found'});
    const expired=Date.now()-Date.parse(campaign.created_at)>=2*hour;

    if(action==='next'&&!expired){
      const {data: batch}=await checked(db.rpc('claim_news_notifications',{p_id:id}));
      for(const row of batch){
        const recipient=String(row.recipient);
        let status='unknown';
        try {
          const {data: current}=await checked(db.from('news_notification_preferences').select('enabled')
            .eq('telegram_id',recipient).maybeSingle().abortSignal(AbortSignal.timeout(3000)));
          if(!current?.enabled) status='skipped';
          else {
            const sent=await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/sendMessage',{
              method:'POST',headers:{'Content-Type':'application/json'},
              signal:AbortSignal.timeout(5000),
              body:JSON.stringify({chat_id:Number(recipient),text:campaign.message+
                '\n\n🔕 Անջատել ծանուցումները՝ խաղի «Անձնական» բաժնում։',
                link_preview_options:{is_disabled:true}})
            });
            const info=await sent.json();
            if(sent.ok && info.ok===true && Number.isSafeInteger(info.result?.message_id)) status='sent';
            else if(info.ok===false && sent.status<500) status='failed';
          }
        } catch (_) { /* An uncertain attempt must never be retried automatically. */ }
        await checked(db.from('news_notification_deliveries').update({status,changed_at:new Date().toISOString()})
          .eq('campaign_id',id).eq('telegram_id',recipient).eq('status','sending').abortSignal(AbortSignal.timeout(3000)));
        await new Promise(resolve=>setTimeout(resolve,50));
      }
    }
    const counts=await Promise.all(statuses.map(async status=>{
      const v=await checked(db.from('news_notification_deliveries').select('status',{count:'exact',head:true})
        .eq('campaign_id',id).eq('status',status));
      if(!Number.isSafeInteger(v.count)) throw new Error('Status unavailable');
      return [status,v.count];
    }));
    return res.status(200).json({ok:true,id,expired,counts:Object.fromEntries(counts)});
  } catch (_) {
    return res.status(503).json({ok:false,error:'Status unavailable; do not restart the campaign'});
  }
};
