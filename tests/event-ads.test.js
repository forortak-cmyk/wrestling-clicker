const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const vm = require('node:vm');

const page = readFileSync(require.resolve('../index.html'), 'utf8');
const script = page.match(/<script>\s*(const API_URL[\s\S]+?)<\/script>/)[1]
    .replace('void app.loadNewsChannel();\n        app.init();', 'globalThis.game = app;');

function harness() {
    const ads = [];
    const controls = new Map();
    const get = id => {
        if (!controls.has(id)) controls.set(id, { style: {} });
        return controls.get(id);
    };
    const tg = { initData: 'synthetic', showAlert(_message, done) { done?.(); } };
    const document = { visibilityState: 'visible', getElementById: get, querySelector: get };
    let count = 0;
    const context = {
        document, crypto: { randomUUID: () => '' + ++count }, setTimeout() {}, clearTimeout() {},
        window: { Telegram: { WebApp: tg }, show_11598709: async opts => { ads.push(opts); } }
    };
    vm.runInNewContext(script, context);
    const app = context.game;
    Object.assign(app, {
        dataLoaded: true, applyUserState() {}, updateCharacterUI() {}, updateShopUI() {},
        scheduleSync() {}, renderBusinesses() {}, closeQuickDonate() {},
        renderChannelBonusButton() {}, loadUserData() {},
        callApi: async () => ({ ok: true, user: {}, streakDay: 1, reward: 100 }),
        newsChannelUrl: 'https://t.me/example'
    });
    return { app, ads, tg, document, context };
}

test('no timer or startup request; counts only manual taps at 100 and 200', async () => {
    assert.doesNotMatch(page, /data-auto\s*=|type:\s*['"]inApp['"]/);
    const { app, ads } = harness();
    for (let i = 0; i < 200; i++) app.performClick(false);
    for (let i = 0; i < 99; i++) app.performClick(true);
    assert.equal(ads.length, 0);
    app.performClick(true);
    assert.equal(ads.length, 1);
    await new Promise(setImmediate);
    for (let i = 0; i < 100; i++) app.performClick(true);
    assert.equal(ads.length, 2);
    assert.equal(app.pendingClicks, 400);
    assert.equal(ads[0].requestVar, 'game_interstitial');
    assert.equal(ads[0].type, 'end');
    assert.match(ads[0].ymid, /^gi_/);
    assert.notEqual(ads[0].ymid, ads[1].ymid);
});

test('four successful coin purchase and bonus paths trigger once; failures never do', async () => {
    const { app, ads } = harness();
    for (const [key, args] of [
        ['buyClickPower', []], ['buyBusiness', [1]],
        ['claimDailyBonus', []], ['claimChannelBonus', []],
    ]) await app[key](...args);
    assert.equal(ads.length, 4);
    app.callApi = async () => ({ ok: false });
    for (const [key, args] of [
        ['buyClickPower', []], ['buyBusiness', [1]],
        ['claimDailyBonus', []], ['claimChannelBonus', []],
    ]) await app[key](...args);
    assert.equal(ads.length, 4);
});

test('Stars ads only on paid callback, no duplicates or ads over checkout', async () => {
    const { app, ads, tg } = harness();
    let callback;
    tg.openInvoice = (_invoice, cb) => { callback = cb; };
    app.requestInvoice = async () => ({ ok: true, invoiceUrl: 'synthetic' });
    await app.buyCoinPackage('test');
    await app.showGameAd();
    callback('cancelled');
    assert.equal(ads.length, 0);
    await app.buyPremiumPass();
    callback('paid');
    callback('paid');
    assert.equal(ads.length, 1);
});

test('no overlap and failure releases the ad slot; background/auth guards', async () => {
    const { app, tg, context, document } = harness();
    let attempts = 0, interrupt;
    context.window.show_11598709 = () => {
        attempts++;
        return new Promise((_resolve, reject) => { interrupt = reject; });
    };
    const active = app.showGameAd();
    await app.showGameAd();
    assert.equal(attempts, 1);
    interrupt(new Error('Empty feed'));
    await active;
    document.visibilityState = 'hidden';
    await app.showGameAd();
    document.visibilityState = 'visible';
    tg.initData = '';
    await app.showGameAd();
    assert.equal(attempts, 1);
    tg.initData = 'synthetic';
    const next = app.showGameAd();
    assert.equal(attempts, 2);
    interrupt(new Error('Timeout'));
    await next;
});
