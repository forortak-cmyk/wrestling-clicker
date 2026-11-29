const crypto = require('crypto');
const { createClient } = require('@supabase/supabase-js');

const CAMPAIGN = 'wrestler_contest_start_20261129';
const EXPECTED_BOT = 'Wrestler_clicker_bot';
const HARD_END = Date.parse('2026-11-29T20:00:00Z');
const BATCH_SIZE = 12;

function authorized(token) {
  const expected = process.env.BROADCAST_RUN_KEY;
  if (!expected || typeof token !== 'string' || !token) return false;
  const a = Buffer.from(expected), b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function query(builder) {
  const result = await builder.abortSignal(AbortSignal.timeout(2500));
  if (result.error) throw new Error('database_unavailable');
  return result;
}

async function telegram(method, body) {
  const response = await fetch(`https://api.telegram.org/bot${process.env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000)
  });
  const payload = await response.json();
  if (!payload || typeof payload !== 'object') throw new Error('invalid_telegram_response');
  return { response, payload };
}

function endTime(campaign) {
  const configuredEnd = Date.parse(campaign.ends_at);
  if (!Number.isFinite(configuredEnd)) throw new Error('invalid_campaign_end');
  return Math.min(configuredEnd, HARD_END);
}

function errorDescription(payload) {
  return `Telegram ${Number(payload.error_code) || 0}: ${String(payload.description || 'Rejected')
    .replace(/[\r\n\t]/g, ' ').replace(/\b\d{5,}\b/g, '[redacted]').slice(0, 300)}`;
}

module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  if (!authorized(req.headers['x-broadcast-key'])) return res.status(403).json({ ok: false, error: 'forbidden' });
  if (!process.env.BOT_TOKEN || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return res.status(503).json({ ok: false, error: 'server_misconfigured' });
  }
  if (req.body?.campaign !== CAMPAIGN) return res.status(400).json({ ok: false, error: 'unknown_campaign' });

  const startedAt = Date.now();
  const db = createClient(process.env.SUPABASE_URL || 'https://bgrvgzgqtryudztngkqm.supabase.co', process.env.SUPABASE_SERVICE_ROLE_KEY);
  const batchResult = { claimed: 0, sent: 0, failed: 0, unknown: 0 };
  const errors = {};
  let batch = [];
  let nextIndex = 0;
  const readCampaign = async () => {
    const { data } = await query(db.from('broadcast_campaigns').select('campaign,message,status,ends_at,recipient_count')
      .eq('campaign', CAMPAIGN).maybeSingle());
    if (!data) throw new Error('campaign_missing');
    return data;
  };
  const setCampaign = async (status, extra = {}) => {
    const { data } = await query(db.from('broadcast_campaigns').update({ status, ...extra }).eq('campaign', CAMPAIGN)
      .in('status', ['ready', 'running']).select('status').maybeSingle());
    return Boolean(data);
  };
  const counts = async () => {
    const names = ['total', 'pending', 'sending', 'sent', 'failed'];
    const values = await Promise.all(names.map(async (name) => {
      let builder = db.from('broadcast_deliveries').select('telegram_id', { count: 'exact', head: true }).eq('campaign', CAMPAIGN);
      if (name !== 'total') builder = builder.eq('status', name);
      const result = await query(builder);
      if (!Number.isSafeInteger(result.count) || result.count < 0) throw new Error('invalid_delivery_count');
      return result.count;
    }));
    return Object.fromEntries(names.map((name, i) => [name, values[i]]));
  };
  const releaseUnattempted = async (fromIndex) => {
    const ids = batch.slice(fromIndex).map(row => row.telegram_id);
    if (ids.length) await query(db.from('broadcast_deliveries').update({ status: 'pending', updated_at: new Date().toISOString() })
      .eq('campaign', CAMPAIGN).eq('status', 'sending').in('telegram_id', ids));
  };
  const saveDelivery = async (row, update) => {
    const { data } = await query(db.from('broadcast_deliveries').update({ ...update, updated_at: new Date().toISOString() })
      .eq('campaign', CAMPAIGN).eq('telegram_id', row.telegram_id).eq('status', 'sending')
      .select('status').maybeSingle());
    if (!data) throw new Error('delivery_tracking_conflict');
  };
  const halt = async () => {
    try { await setCampaign('halted'); } catch { /* The claimed rows remain non-retryable. */ }
  };

  try {
    const campaign = await readCampaign();
    if (!campaign.message || typeof campaign.message !== 'string' || campaign.message.length > 4000) {
      throw new Error('invalid_campaign_message');
    }
    const end = endTime(campaign);
    if (Date.now() >= end) {
      await setCampaign('expired');
      return res.status(410).json({ ok: false, error: 'contest_ended', campaign: CAMPAIGN, batch: batchResult, stats: await counts() });
    }

    if (!['ready', 'running'].includes(campaign.status) && req.body?.dryRun !== true) {
      return res.status(campaign.status === 'completed' ? 200 : 409).json({
        ok: campaign.status === 'completed', campaign: CAMPAIGN, status: campaign.status, batch: batchResult, stats: await counts()
      });
    }

    const me = await telegram('getMe', {});
    if (!me.response.ok || me.payload.ok !== true || me.payload.result?.is_bot !== true ||
        String(me.payload.result?.username).toLowerCase() !== EXPECTED_BOT.toLowerCase()) {
      throw new Error('bot_identity_not_verified');
    }
    const before = await counts();
    if (before.total !== campaign.recipient_count || before.total !== before.pending + before.sending + before.sent + before.failed) {
      throw new Error('snapshot_count_mismatch');
    }
    if (req.body?.dryRun === true) {
      return res.status(200).json({ ok: true, dryRun: true, campaign: CAMPAIGN, status: campaign.status,
        bot: EXPECTED_BOT, endsAt: new Date(end).toISOString(), batchSize: BATCH_SIZE, stats: before });
    }
    if (before.sending > 0) throw new Error('unresolved_delivery_in_progress');
    if (!await setCampaign('running')) throw new Error('campaign_not_runnable');

    const claimed = await query(db.rpc('claim_broadcast_batch', { p_campaign: CAMPAIGN, p_limit: BATCH_SIZE }));
    if (!Array.isArray(claimed.data) || claimed.data.length > BATCH_SIZE) throw new Error('invalid_claim');
    batch = claimed.data;
    batchResult.claimed = batch.length;

    for (let i = 0; i < batch.length; i++) {
      nextIndex = i;
      const row = batch[i];
      const current = await readCampaign();
      if (!['ready', 'running'].includes(current.status)) {
        await releaseUnattempted(i);
        return res.status(409).json({ ok: false, error: 'campaign_stopped', status: current.status, batch: batchResult });
      }
      if (row.message !== campaign.message || current.message !== campaign.message || !/^\d+$/.test(String(row.telegram_id))) {
        throw new Error('campaign_message_or_recipient_mismatch');
      }
      if (Date.now() >= Math.min(end, endTime(current))) {
        await releaseUnattempted(i);
        await setCampaign('expired');
        return res.status(410).json({ ok: false, error: 'contest_ended', batch: batchResult, stats: await counts() });
      }
      if (Date.now() - startedAt > 35000) {
        await releaseUnattempted(i);
        return res.status(200).json({ ok: true, status: 'running', resume: true, batch: batchResult, stats: await counts() });
      }

      // A transport failure after this point has an unknown outcome. Never retry it.
      nextIndex = i + 1;
      let result;
      try {
        result = await telegram('sendMessage', { chat_id: row.telegram_id, text: campaign.message, disable_web_page_preview: true });
      } catch {
        batchResult.unknown++;
        await saveDelivery(row, { last_error: 'telegram_outcome_unknown: transport_or_invalid_response' });
        throw new Error('telegram_outcome_unknown');
      }
      const { response, payload } = result;
      if (response.ok && payload.ok === true && Number.isSafeInteger(payload.result?.message_id) && payload.result.message_id > 0 &&
          String(payload.result?.chat?.id) === String(row.telegram_id)) {
        batchResult.sent++;
        await saveDelivery(row, { status: 'sent', telegram_message_id: payload.result.message_id, sent_at: new Date().toISOString(), last_error: null });
      } else if (payload.ok === false && Number.isInteger(payload.error_code)) {
        const description = errorDescription(payload);
        errors[description] = (errors[description] || 0) + 1;
        if (payload.error_code === 429) {
          await saveDelivery(row, { status: 'pending', last_error: description });
          await releaseUnattempted(i + 1);
          return res.status(200).json({ ok: true, status: 'running', resume: true,
            retryAfter: Math.max(1, Number(payload.parameters?.retry_after) || 1), batch: batchResult, errors, stats: await counts() });
        }
        await saveDelivery(row, { status: 'failed', last_error: description, sent_at: null, telegram_message_id: null });
        batchResult.failed++;
      } else {
        batchResult.unknown++;
        await saveDelivery(row, { last_error: 'telegram_outcome_unknown: unexpected_response' });
        throw new Error('telegram_outcome_unknown');
      }
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    const stats = await counts();
    let status = 'running';
    if (Date.now() >= end) {
      await setCampaign('expired');
      status = 'expired';
    } else if (!stats.pending && !stats.sending && stats.total === campaign.recipient_count && stats.total === stats.sent + stats.failed) {
      await setCampaign('completed', { completed_at: new Date().toISOString() });
      status = 'completed';
    }
    return res.status(200).json({ ok: true, campaign: CAMPAIGN, status, batch: batchResult, errors, stats });
  } catch (error) {
    // This never changes attempted/unknown rows back to pending.
    try { await releaseUnattempted(nextIndex); } catch { /* Fail closed on database errors. */ }
    await halt();
    const allowed = new Set(['database_unavailable', 'campaign_missing', 'invalid_campaign_end', 'invalid_campaign_message',
      'bot_identity_not_verified', 'snapshot_count_mismatch', 'campaign_not_runnable', 'invalid_claim',
      'campaign_message_or_recipient_mismatch', 'delivery_tracking_conflict', 'telegram_outcome_unknown', 'unresolved_delivery_in_progress']);
    return res.status(503).json({ ok: false, campaign: CAMPAIGN, status: 'halted',
      error: allowed.has(error.message) ? error.message : 'request_failed', batch: batchResult, errors });
  }
};
