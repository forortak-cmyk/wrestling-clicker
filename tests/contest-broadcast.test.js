const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../api/contest-broadcast.js'), 'utf8');
const CAMPAIGN = 'wrestler_contest_start_20261129';
const END = '2026-11-29T20:00:00Z';

function harness(options = {}) {
  let now = Date.parse(options.now || '2026-11-29T11:30:00Z');
  const message = '🥊 Մրցույթը մեկնարկել է։ Նոյեմբերի 29-ին՝ 14:00-ից, մինչև նոյեմբերի 30-ը՝ 00:00 (Երևանի ժամանակով)։';
  const campaign = { campaign: CAMPAIGN, message, status: 'ready', ends_at: END, recipient_count: options.count || 3 };
  const rows = Array.from({ length: campaign.recipient_count }, (_, i) => ({ campaign: CAMPAIGN,
    telegram_id: 100 + i, message, status: 'pending', attempts: 0, sent_at: null, telegram_message_id: null }));
  if (options.initialSent) rows[0].status = 'sent';
  if (options.initialSending) rows[0].status = 'sending';
  if (options.completed) { campaign.status = 'completed'; rows.forEach(row => { row.status = 'sent'; }); }
  if (options.mismatch) rows[0].message = 'different';
  let dbCalls = 0;
  const sends = [];
  const requests = [];

  class Query {
    constructor(table, rpc) { this.table = table; this.rpc = rpc; this.filters = []; }
    select(fields, opts) { this.fields = fields; this.opts = opts; return this; }
    eq(key, value) { this.filters.push(row => String(row[key]) === String(value)); return this; }
    in(key, values) { this.filters.push(row => values.map(String).includes(String(row[key]))); return this; }
    maybeSingle() { this.single = true; return this; }
    update(update) { this.patch = update; return this; }
    abortSignal() { return this; }
    then(resolve, reject) { return Promise.resolve().then(() => this.execute()).then(resolve, reject); }
    execute() {
      dbCalls++;
      if (this.rpc) {
        const selected = rows.filter(row => row.status === 'pending').slice(0, this.rpc.p_limit);
        selected.forEach(row => { row.status = 'sending'; row.attempts++; });
        return { data: selected.map(row => ({ telegram_id: row.telegram_id, message: row.message })), error: null };
      }
      let data = (this.table === 'broadcast_campaigns' ? [campaign] : rows).filter(row => this.filters.every(f => f(row)));
      if (this.patch) {
        if (options.failSentSave && this.patch.status === 'sent') return { data: null, error: { message: 'simulated DB failure' } };
        data.forEach(row => Object.assign(row, this.patch));
      }
      if (this.opts?.head) return { count: data.length, data: null, error: null };
      data = data.map(row => ({ ...row }));
      return { data: this.single ? data[0] || null : data, error: null };
    }
  }
  const db = { from: table => new Query(table), rpc: (name, args) => {
    assert.equal(name, 'claim_broadcast_batch');
    assert.equal(args.p_campaign, CAMPAIGN);
    assert.equal(args.p_limit, 12);
    return new Query(null, args);
  } };
  const fakeFetch = async (url, init) => {
    const method = url.split('/').pop();
    const body = JSON.parse(init.body);
    requests.push(method);
    if (method === 'getMe') return { ok: true, json: async () => ({ ok: true, result: { is_bot: true,
      username: options.wrongBot ? 'Different_bot' : 'Wrestler_clicker_bot' } }) };
    assert.equal(method, 'sendMessage');
    sends.push(body);
    if (options.advancePerSendMs) now += options.advancePerSendMs;
    if (options.advanceAfterFirst && sends.length === 1) now = Date.parse(END);
    if (options.transportFailure && sends.length === 1) throw new Error('socket disconnected');
    if (options.rejectFirst && sends.length === 1) return { ok: false, json: async () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }) };
    if (options.rateLimit && sends.length === 1) return { ok: false, json: async () => ({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 5 } }) };
    if (options.malformed && sends.length === 1) return { ok: true, json: async () => ({ ok: true, result: { message_id: 7, chat: { id: 999999 } } }) };
    return { ok: true, json: async () => ({ ok: true, result: { message_id: 2000 + sends.length, chat: { id: body.chat_id } } }) };
  };
  class Clock extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const context = { module: { exports: {} }, require: name => name === '@supabase/supabase-js' ? { createClient: () => db } : require(name),
    process: { env: { BOT_TOKEN: 'test-token', SUPABASE_SERVICE_ROLE_KEY: 'test-service', BROADCAST_RUN_KEY: 'test-key' } },
    Buffer, AbortSignal, Date: Clock, fetch: fakeFetch, setTimeout };
  vm.runInNewContext(source, context, { filename: 'contest-broadcast.js' });
  const invoke = async (body = {}, key = 'test-key', method = 'POST') => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.statusCode = code; return this; },
      json(value) { this.body = JSON.parse(JSON.stringify(value)); return this; } };
    await context.module.exports({ method, headers: { 'x-broadcast-key': key }, body: { campaign: CAMPAIGN, ...body } }, res);
    return res;
  };
  return { invoke, campaign, rows, sends, requests, dbCalls: () => dbCalls };
}

test('wrong credentials and GET never touch the database or Telegram', async () => {
  const h = harness();
  assert.equal((await h.invoke({}, 'wrong')).statusCode, 403);
  assert.equal((await h.invoke({}, 'test-key', 'GET')).statusCode, 405);
  assert.equal(h.dbCalls(), 0);
  assert.equal(h.requests.length, 0);
});

test('dry run validates bot and snapshot without sending or claiming', async () => {
  const h = harness();
  const r = await h.invoke({ dryRun: true });
  assert.equal(r.body.bot, 'Wrestler_clicker_bot');
  assert.equal(r.body.stats.pending, 3);
  assert.equal(h.sends.length, 0);
  assert.equal(h.campaign.status, 'ready');
  assert.ok(h.rows.every(row => row.attempts === 0));
});

test('confirmed deliveries are logged and a repeated completed request sends nothing', async () => {
  const h = harness({ initialSent: true });
  const r = await h.invoke();
  assert.equal(r.body.status, 'completed');
  assert.equal(r.body.batch.sent, 2);
  assert.equal(h.sends.length, 2);
  assert.ok(h.rows.slice(1).every(row => row.status === 'sent' && row.telegram_message_id > 0 && row.sent_at));
  await h.invoke();
  assert.equal(h.sends.length, 2);
});

test('a definitive Telegram rejection is recorded separately and other recipients continue', async () => {
  const h = harness({ rejectFirst: true });
  const r = await h.invoke();
  assert.equal(r.body.batch.failed, 1);
  assert.equal(r.body.batch.sent, 2);
  assert.equal(h.rows[0].status, 'failed');
  assert.match(h.rows[0].last_error, /Telegram 403/);
  assert.equal(r.body.status, 'completed');
});

test('transport uncertainty halts and does not retry the uncertain recipient', async () => {
  const h = harness({ transportFailure: true });
  const r = await h.invoke();
  assert.equal(r.statusCode, 503);
  assert.equal(r.body.batch.unknown, 1);
  assert.equal(h.campaign.status, 'halted');
  assert.equal(h.rows[0].status, 'sending');
  assert.ok(h.rows.slice(1).every(row => row.status === 'pending'));
  await h.invoke();
  assert.equal(h.sends.length, 1);
});

test('a claimed row with unknown previous outcome blocks further sends', async () => {
  const h = harness({ initialSending: true });
  const r = await h.invoke();
  assert.equal(r.body.error, 'unresolved_delivery_in_progress');
  assert.equal(h.sends.length, 0);
});

test('429 is a known rejection; current and unattempted recipients remain pending', async () => {
  const h = harness({ rateLimit: true });
  const r = await h.invoke();
  assert.equal(r.body.retryAfter, 5);
  assert.equal(r.body.status, 'running');
  assert.equal(h.sends.length, 1);
  assert.ok(h.rows.every(row => row.status === 'pending'));
});

test('deadline is enforced before a request and between recipients', async () => {
  const expired = harness({ now: END });
  assert.equal((await expired.invoke()).statusCode, 410);
  assert.equal(expired.requests.length, 0);
  const h = harness({ advanceAfterFirst: true });
  assert.equal((await h.invoke()).statusCode, 410);
  assert.equal(h.sends.length, 1);
  assert.equal(h.rows[0].status, 'sent');
  assert.ok(h.rows.slice(1).every(row => row.status === 'pending'));
  assert.equal(h.campaign.status, 'expired');
});

test('mismatched message or bot identity fails closed before sending', async () => {
  for (const options of [{ mismatch: true }, { wrongBot: true }]) {
    const h = harness(options);
    assert.equal((await h.invoke()).statusCode, 503);
    assert.equal(h.sends.length, 0);
    assert.equal(h.campaign.status, 'halted');
  }
});

test('unexpected Telegram success data is treated as unknown', async () => {
  const h = harness({ malformed: true });
  const r = await h.invoke();
  assert.equal(r.body.error, 'telegram_outcome_unknown');
  assert.equal(h.rows[0].status, 'sending');
  assert.equal(h.sends.length, 1);
});

test('delivery-log failure stops the batch while reporting real Telegram acceptance', async () => {
  const h = harness({ failSentSave: true });
  const r = await h.invoke();
  assert.equal(r.statusCode, 503);
  assert.equal(r.body.batch.sent, 1);
  assert.equal(h.sends.length, 1);
  assert.equal(h.rows[0].status, 'sending');
  assert.ok(h.rows.slice(1).every(row => row.status === 'pending'));
  assert.equal(h.campaign.status, 'halted');
});

test('a twelve-recipient batch releases untouched rows when the soft time budget is exhausted', async () => {
  const h = harness({ count: 12, advancePerSendMs: 18000 });
  const r = await h.invoke();
  assert.equal(r.statusCode, 200);
  assert.equal(r.body.status, 'running');
  assert.equal(r.body.resume, true);
  assert.equal(r.body.batch.claimed, 12);
  assert.equal(r.body.batch.sent, 2);
  assert.equal(h.sends.length, 2);
  assert.equal(r.body.stats.pending, 10);
  assert.equal(r.body.stats.sending, 0);
  assert.ok(h.rows.slice(0, 2).every(row => row.status === 'sent'));
  assert.ok(h.rows.slice(2).every(row => row.status === 'pending'));
});
