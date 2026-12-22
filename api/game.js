const auto=require('../lib/autoclicker');
const gems = require('../lib/diamonds');
const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');
// Reuse connection configuration across warm serverless invocations.
let databaseClient;

const BOT_TOKEN = process.env.BOT_TOKEN;
const ADMIN_TELEGRAM_ID = process.env.ADMIN_TELEGRAM_ID;
const SUPABASE_URL = process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co';
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const MAX_POWER = 750;
const SHOP_ITEMS = {
  1: { powerAdd: 1, costMultiplier: 500 }
};
const REF_FLAT_BONUS = 10000;
const REF_PERCENT = 0.1;
const SPIN_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SPIN_PRIZES = [1000, 5000, 10000, 25000, 50000, 100000];
const MIN_CLICK_INTERVAL_MS = 150; // защита: реалистично не быстрее одного клика в 150мс
const REFERRER_BONUS = 5000;

// Курс вывода средств: сколько монет стоит 1 драм, и минимальная сумма заявки
const MIN_WITHDRAWAL_COINS = 250000000;

// Ежедневный бонус за вход: 7 дней подряд, растёт на 20,000 в день.
// Пропуск дня (>48ч без захода) обнуляет прогресс до 1-го дня.
const DAILY_BONUS_REWARDS = [10000, 30000, 50000, 70000, 90000, 110000, 130000];
const DAILY_BONUS_COOLDOWN_MS = 24 * 60 * 60 * 1000;
const DAILY_BONUS_RESET_MS = 48 * 60 * 60 * 1000;

// Бонус за просмотр рекламы — не чаще раза в 30 секунд (защита от спама кнопкой,
// точная проверка реального просмотра рекламы недоступна на клиенте)
const AD_REWARD_COINS = 30000;
const AD_REWARD_COOLDOWN_MS = 30 * 1000;
const POPUP_REWARD_COINS = 30000;
const POPUP_REWARD_COOLDOWN_MS = 30 * 1000;

// Бонус за подписку на Telegram-канал — выдаётся один раз, проверяется через Telegram API.
// Бот должен быть добавлен в канал администратором, иначе проверка не сработает.
const { getNewsChannel } = require('../lib/news-channel');
const CHANNEL_BONUS_COINS = 300000;

// Бизнесы и расчёт пассивного дохода вынесены в отдельный файл — его же использует
// api/check-caps.js для проверки, у кого забит 3-часовой лимит
const { BUSINESSES, MAX_OFFLINE_ACCRUAL_MS, calculateBusinessIncome } = require('./business-utils');

// Боевой пропуск — сезон, уровни, награды, очки за действия
const {
  MAX_LEVEL: BP_MAX_LEVEL,
  getCurrentSeason,
  levelFromPoints,
  rewardForLevel,
  BP_POINTS_PER_CLICK,
  BP_POINTS_PER_COLLECT,
  BP_POINTS_DAILY_BASE,
  PREMIUM_PASS_PRICE_STARS,
  COIN_PACKAGES,
  QUICK_COIN_PACKAGES
} = require('./battlepass-config');

// Проверяем, что запрос действительно пришёл из Telegram и не подделан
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
  if (!authDate || now - authDate > 86400) return null; // старше суток — отклоняем

  const userJson = params.get('user');
  if (!userJson) return null;
  try {
    return { user: JSON.parse(userJson), startParam: params.get('start_param') || '' };
  } catch {
    return null;
  }
}

// Отправляет тебе уведомление в Telegram в реальном времени.
// Полный номер карты передаётся ТОЛЬКО здесь, в личном сообщении тебе — в базе не хранится.
async function notifyAdminAboutWithdrawal(details) {
  if (!BOT_TOKEN || !ADMIN_TELEGRAM_ID) return;

  const text =
    `🔔 Նոր հայտ գումարի հանման համար\n\n` +
    `👤 Խաղացող՝ ${details.username} (ID: ${details.telegramId})\n` +
    `Հայտ #${details.withdrawalId}\n` +
    `💰 Մետաղադրամներ՝ ${details.coins.toLocaleString('ru-RU')}\n` +
    `💵 Գումարը՝ ${details.amd.toLocaleString('ru-RU')} ֏`;

  try {
    await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: ADMIN_TELEGRAM_ID, text })
    });
  } catch (e) {
    console.error('Failed to notify admin about withdrawal:', e);
  }
}

module.exports = async function handler(req, res) {
  if (req.method === 'GET' && req.query?.public === 'rates') {
    return require('../lib/display-rates').getRates(res);
  }
  if (req.method !== 'POST') {
    return res.status(200).send('Game API is running');
  }

  if (!BOT_TOKEN || !SUPABASE_SERVICE_ROLE_KEY) {
    console.error('Missing BOT_TOKEN or SUPABASE_SERVICE_ROLE_KEY env vars');
    return res.status(500).json({ ok: false, error: 'Server misconfigured' });
  }

  const { initData, action, payload } = req.body || {};

  const launch = verifyTelegramInitData(initData, BOT_TOKEN);
  const tgUser = launch?.user;
  if (!tgUser || !tgUser.id) {
    return res.status(401).json({ ok: false, error: 'Invalid Telegram signature' });
  }

  const telegramId = tgUser.id;
  const userName = tgUser.first_name || 'Խաղացող';

  try {
    // Public rates and failed sign-ins must never require a privileged client.
    const db = databaseClient ??= createClient(SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY);
    if (action === 'setLanguage') {
      const language = payload?.language;
      if (!require('../arena/languages').valid(language)) {
        return res.status(400).json({ok:false,error:'Invalid language'});
      }
      const {data,error} = await db.from('users').update({ui_language:language})
        .eq('telegram_id',telegramId).select('ui_language').maybeSingle();
      if (error) return res.status(503).json({ok:false,error:'Preference unavailable'});
      if (!data) return res.status(404).json({ok:false,error:'Load account first'});
      return res.status(200).json({ok:true,language:data.ui_language});
    }
    if (action === 'notificationPreference') {
      const {data,error}=await db.from('news_notification_preferences').select('enabled')
        .eq('telegram_id',telegramId).maybeSingle();
      if(error) return res.status(503).json({ok:false,error:'Preference unavailable'});
      return res.status(200).json({ok:true,answered:data!==null,enabled:data?.enabled===true});
    }
    if (action === 'setNotificationPreference') {
      if(typeof payload?.enabled!=='boolean') return res.status(400).json({ok:false,error:'Invalid preference'});
      const {error}=await db.from('news_notification_preferences')
        .upsert({telegram_id:telegramId,enabled:payload.enabled,updated_at:new Date().toISOString()},{onConflict:'telegram_id'});
      if(error) return res.status(503).json({ok:false,error:'Preference unavailable'});
      return res.status(200).json({ok:true,answered:true,enabled:payload.enabled});
    }
    if (action === 'claimNotificationBonus') {
      const {data,error}=await db.rpc('claim_notification_bonus',{p_telegram_id:telegramId});
      if(error || !data) return res.status(503).json({ok:false,error:'Bonus unavailable'});
      return res.status(data.ok ? 200 : 409).json(data);
    }
    let { data: user, error } = await db.from('users').select('*').eq('telegram_id', telegramId).maybeSingle();
    if (error) throw error;

    if (!user) {
      // Attribute only the first registration, from the launch Telegram signed.
      // Inserting the referral and initial balance together prevents double credit on retries.
      const code = /^ref_([1-9]\d{0,15})$/.exec(launch.startParam);
      const candidate = code ? Number(code[1]) : null;
      let referrerId = null;
      if (Number.isSafeInteger(candidate) && candidate !== telegramId) {
        const { data: referrer, error: lookupError } = await db.from('users')
          .select('telegram_id').eq('telegram_id', candidate).maybeSingle();
        if (lookupError) throw lookupError;
        if (referrer) referrerId = candidate;
      }
      const welcomeCoins = referrerId ? REFERRER_BONUS : 0;
      const { data: created, error: insertErr } = await db.from('users').insert([{
        telegram_id: telegramId,
        username: userName,
        first_campaign: referrerId ? 'ref' :
          (/^(?:tt|ig|snap|tg|club|yt|blog)[a-z0-9_-]{1,24}$/.test(launch.startParam || '') ? launch.startParam : 'direct'),
        balance: welcomeCoins,
        total_earned: welcomeCoins,
        click_power: 1,
        xp: 0,
        referrer_id: referrerId,
        ref_claimed: 0,
        last_spin: 0,
        vouchers: [],
        last_sync: Date.now(),
        last_daily_claim: 0,
        daily_streak: 0,
        last_ad_reward_claim: 0,
        last_popup_reward_claim: 0,
        channel_bonus_claimed: false,
        businesses: [],
        last_business_collect: Date.now(),
        cap_notified: false,
        bp_points: 0,
        bp_premium: false,
        bp_claimed_free: [],
        bp_claimed_premium: [],
        bp_season: getCurrentSeason(Date.now()).seasonNumber
      }]).select().single();
      if (insertErr?.code === '23505') {
        // A concurrent request may have registered this Telegram user first.
        const { data: existing, error: existingError } = await db.from('users')
          .select('*').eq('telegram_id', telegramId).maybeSingle();
        if (existingError) throw existingError;
        if (!existing) throw insertErr;
        user = existing;
      } else {
        if (insertErr) throw insertErr;
        user = created;
      }
    }

    // Боевой пропуск: сезон длится 30 дней и меняется автоматически по времени.
    // Если у игрока в базе осталась отметка от старого сезона — сбрасываем
    // прогресс прямо здесь, лениво, при первом же запросе в новом сезоне.
    const { seasonNumber: currentSeason } = getCurrentSeason(Date.now());
    if ((user.bp_season || 0) !== currentSeason) {
      const { data: seasonReset, error: seasonErr } = await db.from('users')
        .update({
          bp_points: 0,
          bp_premium: false,
          bp_claimed_free: [],
          bp_claimed_premium: [],
          bp_season: currentSeason
        })
        .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
      if (seasonErr) throw seasonErr;
      user = seasonReset;
    }

    const diamondPass = user.diamond_pass_season === currentSeason && !user.bp_premium;
    switch (action) {
      case 'diamondItem': {
        const itemId = payload?.itemId;
        if(itemId==='pass' && payload?.season !== currentSeason)
          return res.status(409).json({ok:false,error:'Season ended',user});
        const patch=gems.purchase(user,itemId,currentSeason,Date.now(),payload?.equip);
        if (!patch) return res.status(400).json({ok:false,error:'Item unavailable',user});
        const {data:updated,error:err}=await db.from('users').update(patch)
          .eq('telegram_id',telegramId).eq('state_version',user.state_version).select().single();
        if(err) throw err;
        return res.status(200).json({ok:true,user:updated});
      }
      // Optional telemetry is never used to grant coins or settle a payment.
      case 'session': {
        const {sessionId,event} = payload || {};
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(sessionId) ||
            !['open','train','win'].includes(event)) return res.status(400).json({ok:false});
        const row = {telegram_id:telegramId,session_id:sessionId};
        if (event !== 'open') row.trained = true;
        if (event === 'win') row.won = true;
        const {error} = await db.from('player_sessions').upsert(row,
          {onConflict:'telegram_id,session_id',ignoreDuplicates:event==='open',defaultToNull:false});
        return res.status(error ? 503 : 200).json({ok:!error});
      }
      case 'load': {
        const { count } = await db.from('users')
          .select('*', { count: 'exact', head: true })
          .eq('referrer_id', telegramId);

        // Считаем, сколько накопилось от бизнесов, но НЕ начисляем автоматически —
        // игрок должен нажать «Հավաքել», чтобы забрать доход
        const now = Date.now();
        const { earned: pendingBusinessIncome } = calculateBusinessIncome(user, now);

        // Собираем таблицу уровней/наград Боевого пропуска — она детерминирована
        // (одна и та же для всех), проще посчитать один раз здесь и отдать клиенту
        const { seasonEndsAt } = getCurrentSeason(now);
        const bpLevels = [];
        for (let l = 1; l <= BP_MAX_LEVEL; l++) {
          bpLevels.push({ level: l, free: rewardForLevel(l, 'free'), premium: user.bp_premium ? rewardForLevel(l, 'premium') : gems.passReward(l) });
        }

        return res.status(200).json({
          ok: true,
          user: { ...user, refCount: count || 0 },
          pendingBusinessIncome,
          battlePass: {
            maxLevel: BP_MAX_LEVEL,
            seasonEndsAt,
            premiumDiamonds: gems.items.find(item=>item.id==='pass').price,
            levels: bpLevels
          },
          shop: {
            packs:gems.packs, items:gems.items
          }
        });
      }

      case 'sync': {
        const id = typeof payload?.batchId === 'string' && /^[a-z0-9-]{16,48}$/i.test(payload.batchId) ? payload.batchId : null;
        const recent = user.recent_sync_ids || [];
        if (id && recent.includes(id)) return res.status(200).json({ok:true,user,duplicate:true});
        // Клиент присылает, сколько кликов сделал с прошлой синхронизации.
        // Сервер сам решает, сколько из них реалистичны по времени.
        const now = Date.now();
        const validClicks = auto.acceptedTaps(payload,user,now,MIN_CLICK_INTERVAL_MS,telegramId,BOT_TOKEN);

        const earned = validClicks * (user.click_power || 1);
        const newBalance = (user.balance || 0) + earned;
        const newTotal = (user.total_earned || 0) + earned;
        const newXp = (user.xp || 0) + validClicks;
        const newBpPoints = (user.bp_points || 0) + validClicks * BP_POINTS_PER_CLICK;

        const { data: updated, error: upErr } = await db.from('users')
          .update({ balance: newBalance, total_earned: newTotal, xp: newXp, last_sync: now, bp_points: newBpPoints,
            ...(id ? {recent_sync_ids:[id,...recent.slice(0,11)]} : {}) })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, acceptedClicks: validClicks });
      }

      case 'buyUpgrade': {
        const itemId = payload && payload.itemId;
        const item = SHOP_ITEMS[itemId];
        if (!item) return res.status(400).json({ ok: false, error: 'Unknown item' });

        // Синхронизируем накопленные клики прямо здесь же, в этом запросе —
        // чтобы не делать два похода в базу подряд (клиент раньше сначала звал sync, потом buyUpgrade)
        const now = Date.now();
        const lastSync = Number(user.last_sync) || now;
        const elapsedMs = Math.max(0, now - lastSync);
        const maxPlausibleClicks = Math.floor(Math.min(elapsedMs, 60000) / MIN_CLICK_INTERVAL_MS);
        const claimedClicks = Math.max(0, parseInt(payload && payload.clicks, 10) || 0);
        const validClicks = Math.min(claimedClicks, maxPlausibleClicks);
        const clickEarned = validClicks * (user.click_power || 1);

        const syncedBalance = (user.balance || 0) + clickEarned;
        const syncedTotal = (user.total_earned || 0) + clickEarned;
        const syncedXp = (user.xp || 0) + validClicks;

        if (user.click_power + item.powerAdd > MAX_POWER) {
          return res.status(400).json({ ok: false, error: 'Max power reached', user });
        }
        const cost = user.click_power * item.costMultiplier;
        if (syncedBalance < cost) {
          return res.status(400).json({ ok: false, error: 'Not enough coins', user });
        }

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: syncedBalance - cost,
            total_earned: syncedTotal,
            xp: syncedXp,
            click_power: user.click_power + item.powerAdd,
            last_sync: now,
            bp_points: (user.bp_points || 0) + validClicks * BP_POINTS_PER_CLICK
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated });
      }

      case 'buyVoucher': {
        // There is no server-validated voucher catalogue in this release.
        // Never trust a client-supplied cost: negative values could mint cashable coins.
        return res.status(409).json({ ok: false, error: 'Vouchers temporarily unavailable' });
      }

      case 'referralsList': {
        const { data: refs, error: refErr } = await db.from('users')
          .select('username, total_earned, telegram_id')
          .eq('referrer_id', telegramId);
        if (refErr) throw refErr;

        const flatBonus = refs.length * REF_FLAT_BONUS;
        const percentBonus = refs.reduce((sum, r) => sum + Math.floor((r.total_earned || 0) * REF_PERCENT), 0);
        const totalBonusEarned = flatBonus + percentBonus;
        const available = Math.max(0, totalBonusEarned - (user.ref_claimed || 0));

        return res.status(200).json({ ok: true, refs, refCount: refs.length, availableRefBonus: available });
      }

      case 'claimReferral': {
        const { data: refs, error: refErr } = await db.from('users')
          .select('total_earned')
          .eq('referrer_id', telegramId);
        if (refErr) throw refErr;

        const flatBonus = refs.length * REF_FLAT_BONUS;
        const percentBonus = refs.reduce((sum, r) => sum + Math.floor((r.total_earned || 0) * REF_PERCENT), 0);
        const totalBonusEarned = flatBonus + percentBonus;
        const available = Math.max(0, totalBonusEarned - (user.ref_claimed || 0));

        if (available <= 0) return res.status(400).json({ ok: false, error: 'No bonus available', user });

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + available,
            total_earned: user.total_earned + available,
            ref_claimed: (user.ref_claimed || 0) + available
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, claimed: available });
      }

      case 'setReferrer': {
        if (user.referrer_id) return res.status(400).json({ ok: false, error: 'Referrer already set', user });

        const refIdInput = parseInt(payload && payload.referrerId, 10);
        if (!refIdInput || isNaN(refIdInput)) return res.status(400).json({ ok: false, error: 'Bad ID' });
        if (refIdInput === telegramId) return res.status(400).json({ ok: false, error: 'Cannot refer yourself' });

        const { data: refUser, error: refErr } = await db.from('users')
          .select('telegram_id').eq('telegram_id', refIdInput).maybeSingle();
        if (refErr) throw refErr;
        if (!refUser) return res.status(404).json({ ok: false, error: 'Referrer not found' });

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            referrer_id: refIdInput,
            balance: user.balance + REFERRER_BONUS,
            total_earned: user.total_earned + REFERRER_BONUS
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated });
      }

      case 'spin': {
        const now = Date.now();
        const lastSpin = Number(user.last_spin) || 0;
        if (now - lastSpin < SPIN_COOLDOWN_MS) {
          return res.status(400).json({ ok: false, error: 'Cooldown active', user });
        }

        const prize = SPIN_PRIZES[crypto.randomInt(SPIN_PRIZES.length)];

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + prize,
            total_earned: user.total_earned + prize,
            last_spin: now
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, prize });
      }

      case 'requestWithdrawal': {
        const p = payload || {};
        const coins = Number(p.coins);
        const fullName = String(p.fullName || '').trim();
        const cardLast4 = String(p.cardLast4 || p.cardNumber || '').replace(/\s+/g,'').slice(-4);
        const clicks = Number(p.clicks) || 0;

        if (!Number.isSafeInteger(coins) || coins < MIN_WITHDRAWAL_COINS ||
            coins > 100000000000000 || fullName.length < 2 || fullName.length > 120 ||
            !/^\d{4}$/.test(cardLast4) || /\d/.test(fullName)) {
          return res.status(400).json({ ok: false, error: 'Invalid withdrawal details' });
        }
        // One database transaction locks the user, checks the pending queue,
        // synchronizes a bounded amount of clicks, deducts coins, and creates
        // exactly one withdrawal request. No more separate INSERT + UPDATE race.
        const { data: withdrawal, error: withdrawErr } = await db.rpc('secure_request_withdrawal', {
          p_user_id: telegramId,
          p_coins: coins,
          p_full_name: fullName,
          p_card_last4: cardLast4,
          p_username: userName,
          p_claimed_clicks: Math.max(0, Math.floor(clicks)),
          p_request_id: (typeof p.requestId === 'string' && /^[a-zA-Z0-9_-]{16,100}$/.test(p.requestId))
            ? p.requestId : crypto.randomUUID()
        });
        if (withdrawErr) {
          const message = String(withdrawErr.message || '');
          const reason = /pending_withdrawal_exists/.test(message) ? 'Pending withdrawal exists'
            : /insufficient_coins/.test(message) ? 'Not enough coins'
            : /request_already_processed/.test(message) ? 'Duplicate request'
            : 'Withdrawal could not be processed';
          return res.status(400).json({ ok: false, error: reason });
        }
        // The request is already safely persisted even if Telegram notification fails.
        await notifyAdminAboutWithdrawal({
          username: userName, telegramId, withdrawalId: withdrawal.withdrawal_id,
          coins, amd: withdrawal.amd
        });
        return res.status(200).json({
          ok: true, user: withdrawal.user, amd: withdrawal.amd,
          withdrawalId: withdrawal.withdrawal_id
        });
      }

      case 'myWithdrawals': {
        const { data: withdrawals, error: wErr } = await db.from('withdrawals')
          .select('id, coins_amount, amd_amount, status, created_at')
          .eq('telegram_id', telegramId)
          .order('created_at', { ascending: false })
          .limit(20);
        if (wErr) throw wErr;

        return res.status(200).json({ ok: true, withdrawals: withdrawals || [] });
      }

      case 'claimDailyBonus': {
        const now = Date.now();
        const lastClaim = Number(user.last_daily_claim) || 0;
        const elapsed = lastClaim ? now - lastClaim : Infinity;

        if (lastClaim && elapsed < DAILY_BONUS_COOLDOWN_MS) {
          return res.status(400).json({ ok: false, error: 'Too soon', user });
        }

        let newStreak;
        if (!lastClaim || elapsed >= DAILY_BONUS_RESET_MS) {
          newStreak = 1; // первый заход или пропустил день — начинаем заново
        } else {
          newStreak = ((user.daily_streak || 0) % 7) + 1; // 7 → снова 1
        }

        const reward = DAILY_BONUS_REWARDS[newStreak - 1];
        const bpReward = BP_POINTS_DAILY_BASE * newStreak;

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + reward,
            total_earned: user.total_earned + reward,
            last_daily_claim: now,
            daily_streak: newStreak,
            bp_points: (user.bp_points || 0) + bpReward
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, reward, streakDay: newStreak });
      }

      case 'claimAdReward': {
        // Disabled until verified Monetag server-to-server postbacks are configured.
        // Never credit withdrawable coins merely on a client-reported ad view.
        return res.status(409).json({ ok: false, error: 'Rewarded ads temporarily unavailable: awaiting verified postback' });
      }

      case 'claimPopupReward': {
        // Disabled until verified Monetag server-to-server postbacks are configured.
        // Never credit withdrawable coins merely on a client-reported ad view.
        return res.status(409).json({ ok: false, error: 'Rewarded ads temporarily unavailable: awaiting verified postback' });
      }

      case 'claimChannelBonus': {
        if (user.channel_bonus_claimed) {
          return res.status(400).json({ ok: false, error: 'Already claimed', user });
        }

        const news = getNewsChannel();
        if (!news) return res.status(503).json({ ok: false, error: 'Channel check unavailable', user });

        // Спрашиваем у Telegram напрямую, подписан ли пользователь —
        // клиенту в этом вопросе доверять нельзя
        let isMember = false;
        try {
          const tgRes = await fetch(
            `https://api.telegram.org/bot${BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(news.chatId)}&user_id=${telegramId}`
          );
          const tgData = await tgRes.json();
          if (tgData.ok) {
            const status = tgData.result.status;
            isMember = status === 'member' || status === 'administrator' || status === 'creator';
          } else {
            console.error('Channel membership check failed', tgData.error_code);
            return res.status(503).json({ ok: false, error: 'Channel check unavailable', user });
          }
        } catch {
          return res.status(503).json({ ok: false, error: 'Channel check unavailable', user });
        }

        if (!isMember) {
          return res.status(400).json({ ok: false, error: 'Not subscribed', user });
        }

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + CHANNEL_BONUS_COINS,
            total_earned: user.total_earned + CHANNEL_BONUS_COINS,
            channel_bonus_claimed: true
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, reward: CHANNEL_BONUS_COINS });
      }

      case 'buyBusiness': {
        const businessId = payload && payload.businessId;
        const biz = BUSINESSES.find(b => b.id === businessId);
        if (!biz) return res.status(400).json({ ok: false, error: 'Unknown business' });

        const owned = Array.isArray(user.businesses) ? user.businesses : [];
        if (owned.includes(businessId)) {
          return res.status(400).json({ ok: false, error: 'Already owned', user });
        }

        // Сначала собираем накопленный доход (с лимитом 3 часа), потом считаем баланс для покупки
        const now = Date.now();
        const { earned: businessEarned } = calculateBusinessIncome(user, now);
        const syncedBalance = user.balance + businessEarned;
        const syncedTotal = user.total_earned + businessEarned;

        if (syncedBalance < biz.cost) {
          return res.status(400).json({ ok: false, error: 'Not enough coins', user });
        }

        const newOwned = [...owned, businessId];

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: syncedBalance - biz.cost,
            total_earned: syncedTotal,
            businesses: newOwned,
            last_business_collect: now,
            cap_notified: false
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated });
      }

      case 'collectBusinessIncome': {
        const now = Date.now();
        const { earned } = calculateBusinessIncome(user, now);

        if (earned <= 0) {
          return res.status(400).json({ ok: false, error: 'Nothing to collect', user });
        }

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + earned,
            total_earned: user.total_earned + earned,
            last_business_collect: now,
            cap_notified: false,
            bp_points: (user.bp_points || 0) + BP_POINTS_PER_COLLECT
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, collected: earned });
      }

      case 'claimBattlePassReward': {
        const level = parseInt(payload && payload.level, 10);
        const track = payload && payload.track;

        if (!level || level < 1 || level > BP_MAX_LEVEL) {
          return res.status(400).json({ ok: false, error: 'Bad level' });
        }
        if (track !== 'free' && track !== 'premium') {
          return res.status(400).json({ ok: false, error: 'Bad track' });
        }

        const currentLevel = levelFromPoints(user.bp_points || 0);
        if (level > currentLevel) {
          return res.status(400).json({ ok: false, error: 'Level not reached', user });
        }
        if (track === 'premium' && !user.bp_premium && !diamondPass) {
          return res.status(400).json({ ok: false, error: 'Premium pass not owned', user });
        }

        const claimedField = track === 'premium' ? 'bp_claimed_premium' : 'bp_claimed_free';
        const claimed = Array.isArray(user[claimedField]) ? user[claimedField] : [];
        if (claimed.includes(level)) {
          return res.status(400).json({ ok: false, error: 'Already claimed', user });
        }

        if (track==='premium' && diamondPass) {
          const reward=gems.passReward(level);
          const net=user.diamonds-user.diamond_debt+reward.diamonds;
          const {data:updated,error:err}=await db.from('users')
            .update({diamonds:Math.max(0,net),diamond_debt:Math.max(0,-net),bp_claimed_premium:[...claimed,level]})
            .eq('telegram_id',telegramId).eq('state_version',user.state_version).select().single();
          if(err) throw err;
          return res.status(200).json({ok:true,user:updated,reward,level,track});
        }
        const reward = rewardForLevel(level, track);
        const newClickPower = Math.min(MAX_POWER, (user.click_power || 1) + (reward.clickPower || 0));

        const { data: updated, error: upErr } = await db.from('users')
          .update({
            balance: user.balance + reward.coins,
            total_earned: user.total_earned + reward.coins,
            click_power: newClickPower,
            [claimedField]: [...claimed, level]
          })
          .eq('telegram_id', telegramId).eq('state_version', user.state_version).select().single();
        if (upErr) throw upErr;

        return res.status(200).json({ ok: true, user: updated, reward, level, track });
      }

      default:
        return res.status(400).json({ ok: false, error: 'Unknown action' });
    }
  } catch (e) {
    if (e && e.code === 'PGRST116') {
      // Optimistic locking rejected a stale concurrent state write.
      const { data: latest } = await db.from('users').select('*')
        .eq('telegram_id', telegramId).maybeSingle();
      return res.status(409).json({ ok: false, error: 'State updated elsewhere; retry', user: latest });
    }
    console.error('Game API error:', e);
    return res.status(500).json({ ok: false, error: 'Server error' });
  }
};
