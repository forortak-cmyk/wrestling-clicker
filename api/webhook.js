const { getNewsChannel } = require('../lib/news-channel');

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
  const ADMIN_APP_URL = 'https://wrestling-clicker.vercel.app/admin.html';

  const update = req.body;
  const message = update.message;

  // Refuse stale coin invoices before charging. Already paid orders are reconciled below.
  if (update.pre_checkout_query) {
    const pcq = update.pre_checkout_query;
    let order;
    try { order = JSON.parse(pcq.invoice_payload); } catch {}
    const allowed = order?.t === 'pass' && Number(order.u) === pcq.from?.id &&
      pcq.currency === 'XTR' && pcq.total_amount === require('./battlepass-config').PREMIUM_PASS_PRICE_STARS;
    try {
      await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/answerPreCheckoutQuery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pre_checkout_query_id: pcq.id, ok: allowed, ...(!allowed ? {error_message:'Այս գնումը հասանելի չէ։'} : {}) })
      });
    } catch (e) {
      console.error('answerPreCheckoutQuery failed:', e);
    }
    return res.status(200).send('OK');
  }

  // Confirm real Telegram Stars transactions with the Bot API before minting coins.
  // The charge ID is unique and is recorded atomically, so webhook retries are safe.
  if (message && message.successful_payment) {
    const sp = message.successful_payment;
    const chatId = message.chat.id;
    let payload;
    try { payload = JSON.parse(sp.invoice_payload); } catch { return res.status(200).send('Ignored'); }
    const payerId = message.from && message.from.id;
    const { COIN_PACKAGES, QUICK_COIN_PACKAGES, PREMIUM_PASS_PRICE_STARS } = require('./battlepass-config');
    const pack = payload.t === 'coins'
      ? [...COIN_PACKAGES, ...QUICK_COIN_PACKAGES].find(p => p.id === payload.p)
      : null;
    const expectedStars = payload.t === 'pass' ? PREMIUM_PASS_PRICE_STARS : pack && pack.stars;
    if (!payerId || Number(payload.u) !== Number(payerId) ||
        !['pass','coins'].includes(payload.t) ||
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
      const url = `https://api.telegram.org/bot${BOT_TOKEN}/getStarTransactions?limit=100`;
      const tgRes = await fetch(url, { signal: AbortSignal.timeout(9000) });
      const tg = await tgRes.json();
      if (!tg.ok || !Array.isArray(tg.result && tg.result.transactions)) {
        return res.status(503).send('Telegram payment verification pending');
      }
      const match = tg.result.transactions.find(tx =>
        tx.id === sp.telegram_payment_charge_id &&
        tx.amount === expectedStars &&
        tx.source && tx.source.type === 'user' &&
        tx.source.transaction_type === 'invoice_payment' &&
        Number(tx.source.user && tx.source.user.id) === Number(payerId) &&
        tx.source.invoice_payload === sp.invoice_payload &&
        !tx.receiver
      );
      if (!match) return res.status(503).send('Payment not verified yet');

      const { createClient } = require('@supabase/supabase-js');
      const db = createClient(SUPABASE_URL, SERVICE_KEY);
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
        const msg = payload.t === 'pass'
          ? '🎖 Պրեմիում անցագիրը ակտիվացված է։'
          : `💰 Ստացել եք ${pack.coins.toLocaleString('ru-RU')} մետաղադրամ։ Շնորհակալությու՛ն գնման համար։`;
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
        text: 'Բարև՛։ Մարզի՛ր քո ըմբիշին ու փորձի՛ր հաղթել առաջին մենամարտում։',
        reply_markup: {
          inline_keyboard: [
            [{ text: '🎮 Սկսել խաղը', url: APP_URL }],
            ...(news ? [[{ text: '🏆 Մրցույթներ և նորություններ', url: news.url }]] : [])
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
