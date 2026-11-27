const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).send('Method not allowed');
  const expected = process.env.MONETAG_POSTBACK_SECRET;
  const provided = String((req.query || {}).secret || '');
  if (!expected) return res.status(503).send('Postback not configured');
  const a = Buffer.from(expected), b = Buffer.from(provided);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b))
    return res.status(401).send('Unauthorized');

  const q = req.query || {};
  if (String(q.zone_id) !== '11598709') return res.status(400).send('Invalid zone');
  // Ordinary game interstitials have no ymid: they produce ad revenue,
  // but must not mint withdrawable coins. Acknowledge to avoid retries.
  if (String(q.request_var || '') === 'game_interstitial')
    return res.status(200).send('Regular non-rewarded ad');
  const ymid = String(q.ymid || '');
  const match = /^(rc|rp)_([0-9]{1,18})_([a-zA-Z0-9-]{12,90})$/.exec(ymid);
  if (!match) return res.status(200).send('No valid reward identifier');
  if (!['impression', 'click'].includes(q.event_type) || q.reward_event_type !== 'valued')
    return res.status(200).send('Ignored non-rewardable event');
  if (q.telegram_id && String(q.telegram_id) !== match[2])
    return res.status(400).send('Telegram user mismatch');
  const estimated = Number(q.estimated_price);
  if (!Number.isFinite(estimated) || estimated <= 0 || estimated > 100)
    return res.status(400).send('Invalid estimated price');
  const kind = match[1] === 'rp' ? 'popup' : 'interstitial';
  if (String(q.request_var || '') !== (kind === 'popup' ? '11598709_bonus_popup' : 'bonus_ad'))
    return res.status(400).send('Invalid placement');

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY)
    return res.status(503).send('Database not configured');
  const db = createClient(
    process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co',
    process.env.SUPABASE_SERVICE_ROLE_KEY
  );
  const { error } = await db.rpc('credit_verified_monetag_reward', {
    p_ymid: ymid, p_user_id: Number(match[2]), p_kind: kind, p_amount: estimated
  });
  if (error) {
    console.error('Verified Monetag credit failed:', error.message);
    return res.status(503).send('Retry later');
  }
  return res.status(200).send('OK');
};
