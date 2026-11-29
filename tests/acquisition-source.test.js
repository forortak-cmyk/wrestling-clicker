const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');

const source = fs.readFileSync(path.join(__dirname, '../api/game.js'), 'utf8');
const token = 'local-test-token';

function telegramData(tag) {
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 1001 }) });
  if (tag) params.set('start_param', tag);
  const check = [...params].map(([key, value]) => `${key}=${value}`).sort().join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  params.set('hash', crypto.createHmac('sha256', secret).update(check).digest('hex'));
  return params;
}

function harness(existing) {
  let row = existing;
  const inserts = [];
  const db = { from(table) {
    assert.equal(table, 'users');
    const q = {
      select(fields, options) { if (options?.head) return { eq: async () => ({ count: 0 }) }; return this; },
      eq() { return this; },
      maybeSingle() { return { data: row, error: null }; },
      insert([value]) { inserts.push(value); row = value; return this; },
      single() { return { data: row, error: null }; }
    };
    return q;
  } };
  const context = {
    module: { exports: {} }, URLSearchParams, Date, console,
    process: { env: { BOT_TOKEN: token, SUPABASE_SERVICE_ROLE_KEY: 'local-test-service' } },
    require(name) {
      if (name === '@supabase/supabase-js') return { createClient: () => db };
      if (name === './business-utils') return require('../api/business-utils');
      if (name === './battlepass-config') return require('../api/battlepass-config');
      return require(name);
    }
  };
  vm.runInNewContext(source, context, { filename: 'api/game.js' });
  async function load(params, payload) {
    const result = { status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } };
    await context.module.exports({ method: 'POST', body: { action: 'load', initData: params.toString(), payload } }, result);
    return result;
  }
  return { load, inserts };
}

test('a new player from the signed TikTok link stores the source once', async () => {
  const h = harness();
  assert.equal((await h.load(telegramData('src_tiktok'))).code, 200);
  assert.equal(h.inserts[0].acquisition_source, 'tiktok');
  assert.equal((await h.load(telegramData())).code, 200);
  assert.equal(h.inserts.length, 1);
});

test('ordinary links and client-supplied source values do not set attribution', async () => {
  for (const tag of [undefined, '123456789', 'unknown_channel']) {
    const h = harness();
    assert.equal((await h.load(telegramData(tag), { acquisitionSource: 'tiktok' })).code, 200);
    assert.equal(h.inserts[0].acquisition_source, undefined);
  }
});

test('a returning player is never reattributed', async () => {
  const h = harness({ telegram_id: 1001, xp: 2, bp_season: require('../api/battlepass-config').getCurrentSeason(Date.now()).seasonNumber });
  const res = await h.load(telegramData('src_tiktok'));
  assert.equal(res.code, 200);
  assert.equal(res.body.user.acquisition_source, undefined);
  assert.equal(h.inserts.length, 0);
});

test('a changed launch parameter is rejected before account creation', async () => {
  const h = harness();
  const params = telegramData();
  params.set('start_param', 'src_tiktok');
  assert.equal((await h.load(params)).code, 401);
  assert.equal(h.inserts.length, 0);
});
