'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function source(file) {
  return fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
}
const game = source('api/game.js');
const html = source('index.html');
const branch = game.split("case 'buyUpgrade':")[1].split("case 'buyVoucher':")[0];
const serverBuy = vm.runInThisContext('(async function({user, payload, db, res, telegramId, Date, SHOP_ITEMS, MAX_POWER, MIN_CLICK_INTERVAL_MS, BP_POINTS_PER_CLICK}) ' + branch + ' )');
const script = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].at(-1)[1];
new vm.Script(game);
new vm.Script(script);
const now = 100000;

function fakeServer(initial) {
  let saved = { telegram_id: 1234, state_version: 1, balance: 0, xp: 0, total_earned: 0, click_power: 1, bp_points: 0, last_sync: now - 1000, ...initial };
  let writes = 0;
  return {
    get saved() { return {...saved}; },
    get writes() { return writes; },
    async buy({itemId, clicks}) {
      const db = { from(table) {
        assert.equal(table, 'users');
        return { update(next) {
          const query = {
            eq(column, value) {
              assert.equal(saved[column], value);
              return this;
            },
            select() { return this; },
            async single() {
              writes++;
              saved = {...saved, ...next, state_version: saved.state_version + 1};
              return {data:{ ...saved }};
            },
          };
          return query;
        }};
      }};
      const res = { status(code) { return { json(body) { return { code, ...body }; } }; }};
      return await serverBuy({ user: { ...saved }, payload:{ itemId, clicks }, db, res, telegramId:saved.telegram_id, Date:{now:()=>now},
        SHOP_ITEMS:{1:{powerAdd:1,costMultiplier:500}}, MAX_POWER:750, MIN_CLICK_INTERVAL_MS:150, BP_POINTS_PER_CLICK:1 });
    }
  };
}

function localClient(server, newerClicks = 0) {
  const alerts = [];
  const elements = {score:{}, buyBtn1:{}};
  const win = {Telegram:{WebApp:{showAlert:(text)=>alerts.push(text)}}};
  const app = vm.runInNewContext(script.replace(/\bapp\.init\(\);\s*$/, 'app;'), {
    window:win, document:{getElementById:(id)=>elements[id]}, clearTimeout,
  });
  app.pendingClicks = 4;
  app.updateShopUI = () => {};
  app.updateCharacterUI = () => {};
  app.applyUserState = (user) => Object.assign(app.state, {
    score:user.balance, clickPower:user.click_power, xp:user.xp, totalEarned:user.total_earned,
  });
  let schedules = 0;
  app.scheduleSync = () => { schedules++; };
  app.callApi = async (action, payload) => {
    assert.equal(action, 'buyUpgrade');
    assert.equal(payload.clicks, 4);
    app.pendingClicks += newerClicks;
    return await server.buy(payload);
  };
  return { app, alerts, get schedules() { return schedules; } };
}

test('declined upgrade keeps legitimate coins and XP without charging or granting strength', async () => {
  const server = fakeServer();
  const {code, ok, error, acceptedClicks, user} = await server.buy({itemId:1, clicks:4});
  assert.equal(code, 400);
  assert.equal(ok, false);
  assert.equal(error, 'Not enough coins');
  assert.equal(acceptedClicks, 4);
  assert.equal(user.click_power, 1);
  assert.equal(user.balance, 4);
  assert.equal(user.xp, 4);
  assert.equal(user.total_earned, 4);
  assert.equal(user.bp_points, 4);
  assert.equal(server.writes, 1);
  assert.equal(server.saved.last_sync, now);
});

test('affordable upgrade uses saved taps, charges once, and raises power once', async () => {
  const server = fakeServer({balance:496});
  const response = await server.buy({itemId:1, clicks:4});
  assert.equal(response.ok, true);
  assert.equal(response.acceptedClicks, 4);
  assert.equal(server.saved.balance, 0);
  assert.equal(server.saved.xp, 4);
  assert.equal(server.saved.click_power, 2);
  assert.equal(server.writes, 1);
});

test('decline with no pending taps does not write, and power cap still applies', async () => {
  const server = fakeServer({click_power:750, balance:1e6});
  const empty = await server.buy({itemId:1, clicks:0});
  assert.equal(empty.acceptedClicks, 0);
  assert.equal(server.writes, 0);
  const active = await server.buy({itemId:1, clicks:4});
  assert.equal(active.error, 'Max power reached');
  assert.equal(active.user.click_power, 750);
  assert.equal(active.user.xp, 4);
  assert.equal(server.writes, 1);
});

test('client keeps only newer taps queued after definitive rejection', async () => {
  const server = fakeServer();
  const client = localClient(server, 2);
  await client.app.buyClickPower();
  assert.equal(client.alerts.length, 1);
  assert.equal(server.saved.xp, 4);
  assert.equal(client.app.pendingClicks, 2);
  assert.equal(client.app.state.xp, 6);
  assert.equal(client.schedules, 1);
});

test('client schedules newer taps after successful purchase too', async () => {
  const client = localClient(fakeServer({balance:496}), 2);
  await client.app.buyClickPower();
  assert.equal(client.alerts.length, 0);
  assert.equal(client.app.pendingClicks, 2);
  assert.equal(client.app.state.clickPower, 2);
  assert.equal(client.app.state.xp, 6);
  assert.equal(client.schedules, 1);
});

test('client preserves pending taps when a documented network failure occurs before commit', async () => {
  const client = localClient(fakeServer());
  client.app.callApi = async () => ({ok:false,error:'network'});
  await client.app.buyClickPower();
  assert.equal(client.app.pendingClicks, 4);
  assert.equal(client.schedules, 1);
});
