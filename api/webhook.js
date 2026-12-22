const auto=require('../lib/autoclicker');
const {orderPack}=require('../lib/diamonds');
const { getNewsChannel } = require('../lib/news-channel');
const {copy,forUser} = require('../lib/player-copy');

module.exports = async function handler(req, res) {
  const news = getNewsChannel();
  if (req.method === 'GET' && req.query?.public === 'channel') {
    res.setHeader('Cache-Control', 'no-store');
    return news ? res.status(200).json({ url: news.url }) : res.status(404).json({ error: 'Channel unavailable' });
  }
  if (req.method !== 'POST') {
    return res.status(200).send('Bot is running');
  }

  const BOT_TOKEN = process.env.BOT_TOKEN;
  const ADMIN_ID = process.env.ADMIN_TELEGRAM_ID;
  const APP_URL = 'https://t.me/Wrestler_clicker_bot/app';
  const ADMIN_APP_URL = 'https://wrestling-clicker-2.vercel.app/admin.html';

  const update = req.body;
  const message = update.message;
  let welcome;
  if (message?.text === '/start' || message?.text === '/paysupport') {
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    const db = key && message.chat?.id === message.from?.id ?
      require('@supabase/supabase-js').createClient(
        process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co',key) : null;
    welcome = await forUser(db,message.from?.id,message.from?.language_code);
  }

  if(message?.text==='/paysupport') {
    await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({chat_id:message.chat.id,text:welcome.support})
    });
    return res.status(200).send('OK');
  }
  if (update.pre_checkout_query) {
    const pcq = update.pre_checkout_query;
    let order;
    try { order = JSON.parse(pcq.invoice_payload); } catch {}
    let allowed = !!orderPack(order,pcq.from?.id,pcq.total_amount,pcq.currency);
    if(auto.validOrder(order,pcq.from?.id,pcq.total_amount,pcq.currency,BOT_TOKEN)) {
      try { allowed=!(await auto.lookup(pcq.from.id,BOT_TOKEN)); }
      catch { allowed=false; }
    }
    try {
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pre_checkout_query_id: pcq.id, ok: allowed, ...(!allowed ? {error_message:copy(null,pcq.from?.language_code).unavailable} : {}) })
      });
    } catch (e) {
      console.error('answerPreCheckoutQuery failed:', e);
    }
    return res.status(200).send('OK');
  }

  // Confirm real Telegram Stars transactions with the Bot API before minting coins.
  // The charge ID is unique and is recorded atomically, so webhook retries are safe.
  if (message && (message.successful_payment || message.refunded_payment)) {
    const refund=!!message.refunded_payment;
    const sp = message.refunded_payment || message.successful_payment;
    const chatId = message.chat.id;
    let payload;
    try { payload = JSON.parse(sp.invoice_payload); } catch { return res.status(200).send('Ignored'); }
    // Auto access is read directly from Telegram, never issued from webhook data.
    if(payload?.t==='auto') return res.status(200).send('OK');
    if(!payload) return res.status(200).send('Ignored');
    const payerId = refund ? payload.u : message.from?.id;
    const diamondPack=orderPack(payload,payerId,sp.total_amount,sp.currency);
    if(refund && !diamondPack) return res.status(200).send('Legacy refund');
    const { COIN_PACKAGES, QUICK_COIN_PACKAGES, PREMIUM_PASS_PRICE_STARS } = require('./battlepass-config');
    const pack = payload.t === 'coins'
      ? [...COIN_PACKAGES, ...QUICK_COIN_PACKAGES].find(p => p.id === payload.p)
      : null;
    const expectedStars = diamondPack ? diamondPack.stars : payload.t === 'pass' ? PREMIUM_PASS_PRICE_STARS : pack && pack.stars;
    if (!payerId || Number(payload.u) !== Number(payerId) ||
        (!diamondPack && !['pass','coins'].includes(payload.t)) ||
        !Number.isInteger(expectedStars) || sp.currency !== 'XTR' ||
        Number(sp.total_amount) !== expectedStars ||
        typeof sp.telegram_payment_charge_id !== 'string') {
      console.error('Stars payment shape, payer or amount invalid');
      return res.status(400).send('Invalid payment');
    }
    const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co';
    const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!BOT_TOKEN || !SERVICE_KEY) return res.status(503).send('Payment backend unavailable');

    try {
      // This is a trusted server-to-server response, unlike the incoming webhook body.
      let match;
      const signal=AbortSignal.timeout(8500);
      for(let offset=0;offset<10000 && !match;offset+=100){
        const url='https://api.telegram.org/bot'+BOT_TOKEN+'/getStarTransactions?limit=100&offset='+offset;
        const tg=await (await fetch(url,{signal})).json();
        const rows=tg.result?.transactions;
        if(!tg.ok || !Array.isArray(rows)) return res.status(503).send('Pending');
        match=rows.find(tx=>{
          const peer=refund ? tx.receiver : tx.source;
          return tx.id===sp.telegram_payment_charge_id && Math.abs(tx.amount)===expectedStars &&
            peer?.type==='user' && Number(peer.user?.id)===Number(payerId) &&
            (refund ? !tx.source : peer.transaction_type==='invoice_payment' &&
              peer.invoice_payload===sp.invoice_payload && !tx.receiver);
        });
        if(rows.length<100) break;
      }
      if (!match) return res.status(503).send('Payment not verified yet');

      const { createClient } = require('@supabase/supabase-js');
      const db = createClient(SUPABASE_URL, SERVICE_KEY);
      if(diamondPack) {
        const {data:changed,error:creditError}=await db.rpc('record_diamond_payment',{
          p_charge:sp.telegram_payment_charge_id,p_user:payerId,p_stars:expectedStars,p_refund:refund
        });
        if(creditError) return res.status(503).send('Credit pending');
        if(changed) {
          try {
            const labels=await forUser(db,payerId,message.from?.language_code);
            await fetch('https://api.telegram.org/bot'+BOT_TOKEN+'/sendMessage',{
              method:'POST',headers:{'Content-Type':'application/json'},
              body:JSON.stringify({chat_id:payerId,text:(refund?labels.refund:labels.buy)+diamondPack.amount+' 💎'})
            });
          } catch {}
        }
        return res.status(200).send('OK');
      }
      const { data, error } = await db.rpc('secure_credit_stars_payment', {
        p_charge_id: sp.telegram_payment_charge_id,
        p_user_id: payerId,
        p_type: payload.t,
        p_stars: expectedStars,
        p_coins: pack ? pack.coins : 0
      });
      if (error) {
        console.error('Atomic credit failed:', error.message);
        return res.status(503).send('Payment credit pending');
      }
      if (data && data.credited) {
        const labels=await forUser(db,payerId,message.from?.language_code);
        const msg = payload.t === 'pass' ? labels.premium : '💰 +'+pack.coins.toLocaleString('ru-RU')+' '+labels.coins;
        try {
          await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, text: msg })
          });
        } catch (notifyError) { console.error('Payment receipt notification failed'); }
      }
      return res.status(200).send('OK');
    } catch (e) {
      console.error('Payment verification error:', e.message);
      return res.status(503).send('Payment verification pending');
    }
  }

  if (message && message.text === '/start') {
    const chatId = message.chat.id;

    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: welcome.start,
        reply_markup: {
          inline_keyboard: [
            [{ text: welcome.play, url: APP_URL }],
            ...(news ? [[{ text: welcome.news, url: news.url }]] : [])
          ]
        }
      })
    });
  }

  if (message && message.text === '/admin') {
    const chatId = message.chat.id;
    const senderId = message.from && message.from.id;

    // Отвечаем только владельцу бота — все остальные не получат никакого ответа
    if (ADMIN_ID && String(senderId) === String(ADMIN_ID)) {
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: '🔐 Админ-панель',
          reply_markup: {
            inline_keyboard: [
              [{ text: '📊 Открыть статистику', web_app: { url: ADMIN_APP_URL } }]
            ]
          }
        })
      });
    }
  }

  res.status(200).send('OK');
};
