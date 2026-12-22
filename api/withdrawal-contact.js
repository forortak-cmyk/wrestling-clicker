const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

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

const {forUser} = require('../lib/player-copy');
function same(a, b) {
  if (!a || !b) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x,y);
}
async function checked(result) {
  const {data,error} = await result;
  if (error) throw new Error('Storage unavailable');
  return data;
}
module.exports = async function(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'POST') return res.status(405).json({ok:false});
  const token = process.env.BOT_TOKEN;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const dbUrl = process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co';
  if (!token || !serviceKey) return res.status(503).json({ok:false});
  const {action,initData,withdrawalId} = req.body || {};
  if (!['list','notice','dismiss','send'].includes(action)) return res.status(400).json({ok:false});
  const user = typeof initData === 'string' && initData.length <= 8192 && verifyTelegramInitData(initData,token);
  const admin = !!user?.id && !!process.env.ADMIN_TELEGRAM_ID &&
      String(user.id) === process.env.ADMIN_TELEGRAM_ID;
  const id = typeof withdrawalId === 'string' && /^[1-9][0-9]{0,14}$/.test(withdrawalId)
      ? withdrawalId : null;
  // Optional expiring release credential, bound to one pre-approved withdrawal and recipient.
  const [onceToken,onceId,onceRecipient,onceExpiry] = (process.env.WITHDRAWAL_CONTACT_ONCE || '').split(':');
  const oneOff = action === 'send' && id && id === onceId && Date.now() < Number(onceExpiry) &&
      same(String(req.headers?.authorization || ''),'Bearer '+onceToken) && !!onceToken;
  if ((action === 'list' || action === 'send') ? !(admin || oneOff) : !user?.id)
    return res.status(403).json({ok:false});
  if (['send','dismiss'].includes(action) && !id) return res.status(400).json({ok:false});
  const db = createClient(dbUrl,serviceKey);
  try {
    if (action === 'list') {
      const rows = await checked(db.from('withdrawals').select('id,amd_amount,created_at,status,withdrawal_contact(status)')
          .eq('status','pending').order('created_at',{ascending:false}).limit(20));
      return res.status(200).json({ok:true,rows});
    }
    if (action === 'notice' || action === 'dismiss') {
      const rows = await checked(db.from('withdrawals')
          .select('id,withdrawal_contact!inner(status,dismissed_at)').eq('status','pending')
          .eq('telegram_id',user.id).eq('withdrawal_contact.status','fallback')
          .is('withdrawal_contact.dismissed_at',null).order('id',{ascending:false}).limit(20));
      if (action === 'notice') return res.status(200).json({ok:true,notice:rows[0] ?
        {id:String(rows[0].id),text:(await forUser(db,user.id,user.language_code)).contact} : null});
      if (rows.some(row=>String(row.id)===id)) await checked(db.from('withdrawal_contact')
          .update({dismissed_at:new Date().toISOString()}).eq('withdrawal_id',id).eq('status','fallback'));
      return res.status(200).json({ok:true});
    }
    const row = await checked(db.from('withdrawals').select('id,telegram_id,status').eq('id',id).maybeSingle());
    if (!row || row.status !== 'pending' || (oneOff && String(row.telegram_id)!==onceRecipient))
      return res.status(404).json({ok:false});
    const inserted = await db.from('withdrawal_contact').insert({withdrawal_id:id,status:'sending'});
    if (inserted.error?.code === '23505') {
      const prev = await checked(db.from('withdrawal_contact').select('status').eq('withdrawal_id',id).single());
      return res.status(200).json({ok:true,status:prev.status,duplicate:true});
    }
    if (inserted.error) throw new Error('Storage unavailable');
    let status = 'unknown';
    try {
      const labels = await forUser(db,row.telegram_id);
      const response = await fetch('https://api.telegram.org/bot'+token+'/sendMessage',{
        method:'POST',headers:{'content-type':'application/json'},
        body:JSON.stringify({chat_id:row.telegram_id,text:labels.contact}),
        signal:AbortSignal.timeout(6500)
      });
      const body = await response.json();
      if (response.ok && body.ok === true && Number.isInteger(body.result?.message_id) &&
          String(body.result?.chat?.id)===String(row.telegram_id)) status='accepted';
      else if (body.ok === false && [400,401,403,429].includes(body.error_code)) status='fallback';
    } catch (_) {}
    await checked(db.from('withdrawal_contact').update({status}).eq('withdrawal_id',id));
    return res.status(200).json({ok:true,status});
  } catch (_) {
    return res.status(503).json({ok:false});
  }
};
