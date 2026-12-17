const auto=require('../lib/autoclicker');
const crypto = require('crypto');
const { packs } = require('../lib/diamonds');
const BOT_TOKEN = process.env.BOT_TOKEN;

// Та же проверка подлинности, что и в остальных эндпоинтах — сервер не доверяет
// клиенту, кто он такой, без подписи Telegram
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

  if (computedHash !== hash) return null;

  const authDate = parseInt(params.get('auth_date'), 10);
  const now = Math.floor(Date.now() / 1000);
  if (!authDate || now - authDate > 86400) return null;

  const userJson = params.get('user');
  if (!userJson) return null;
  try {
    return JSON.parse(userJson);
  } catch {
    return null;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(200).send('Payments API is running');
  }

  if (!BOT_TOKEN) {
    console.error('Missing BOT_TOKEN env var');
    return res.status(500).json({ ok: false, error: 'Server misconfigured' });
  }

  const { initData, type, packageId } = req.body || {};
  const tgUser = verifyTelegramInitData(initData, BOT_TOKEN);
  if (!tgUser || !tgUser.id) {
    return res.status(401).json({ ok: false, error: 'Invalid Telegram signature' });
  }

  const pack=packs.find(x=>x.id===packageId);
  const isAuto=type==='auto' && packageId===auto.offer.id;
  if(!isAuto && type!=='autoStatus' && (type!=='diamonds' || !pack)) return res.status(400).json({ok:false,error:'Invalid package'});
  const {createClient}=require('@supabase/supabase-js');
  const db=createClient(process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co',process.env.SUPABASE_SERVICE_ROLE_KEY);
  const {data,error}=await db.from('users').select('telegram_id').eq('telegram_id',tgUser.id).maybeSingle();
  if(error || !data) return res.status(409).json({ok:false,error:'Open game first'});
  if(isAuto || type==='autoStatus'){
    try {
      const pass=await auto.lookup(tgUser.id,BOT_TOKEN);
      if(pass || type==='autoStatus') return res.status(200).json({ok:true,pass,now:Date.now()});
    } catch { return res.status(503).json({ok:false,error:'Stars unavailable'}); }
  }
  const amountStars=isAuto ? auto.offer.stars : pack.stars;
  const title=isAuto ? 'Ավտոսեղմում · 24 ժամ' : '💎 '+pack.amount+' ադամանդ';
  const description=isAuto ? '4 հարված/վրկ՝ բաց խաղում։ Ժամկետը սկսվում է վճարումից։ Առանց ավտոմատ երկարացման։' : 'Միայն խաղի խանութի համար։ Չի փոխանակվում դրամի կամ մետաղադրամների հետ։';
  const payload=JSON.stringify(isAuto ? auto.orderFor(tgUser.id,BOT_TOKEN) : {t:'diamonds',u:tgUser.id,p:pack.id,n:crypto.randomUUID()});

  try {
    const tgRes = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/createInvoiceLink`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title,
        description,
        payload,
        provider_token: '', // для Telegram Stars токен провайдера не нужен
        currency: 'XTR',
        prices: [{ label: title, amount: amountStars }]
      })
    });
    const tgData = await tgRes.json();

    if (!tgData.ok) {
      console.error('createInvoiceLink failed:', tgData);
      return res.status(500).json({ ok: false, error: 'Telegram API error' });
    }

    return res.status(200).json({ ok: true, invoiceUrl: tgData.result });
  } catch (e) {
    console.error('Payments API error:', e);
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
};
