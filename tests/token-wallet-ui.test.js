const assert = require('node:assert/strict');
const {test} = require('node:test');
const fs = require('node:fs');
const make = require('../token-wallet-ui.js');
function fixture(call) {
  const ids = new Map();
  const doc = {getElementById(k) { if (!ids.has(k)) ids.set(k,{addEventListener(kind, fn) { this[kind]=fn; }}); return ids.get(k); }};
  const app = make(doc,call,()=> 'fixture-request-id',()=>{doc.getElementById('legacy').invoked=true;},()=>{});
  return {app, get:doc.getElementById};
}
const status = {ok:true,enabled:true,exchangeableTokens:10000,tokenBalance:0,milliDram:0,canRequest:false,pending:false};
test('feature disabled leaves the current withdrawal and history intact', async ()=>{
  const {app,get} = fixture(()=>assert.fail('cannot call a disabled wallet route'));
  await app.enter('business'); assert.equal(get('legacy').invoked,true);
  assert.equal(get('tokenWithdrawal').hidden,true);assert.equal(get('legacyWithdrawal').hidden,false);
});
test('enrolled withdrawal shows availability and exchange goes through the server', async ()=>{
  const calls=[];
  const next={...status,exchangeableTokens:0,tokenBalance:10000,milliDram:250000};
  const {app,get} = fixture(async (action,payload)=>{calls.push([action,payload]); return action==='tokenExchange'?next:status;});
  app.configure(true); await app.enter('profile');
  assert.equal(get('legacyWithdrawal').hidden,true);
  assert.equal(get('tokenWithdrawBalance').textContent.replace(/\D/g,''),'0');
  assert.equal(get('tokenEarlyTerms').hidden,false);
  await get('tokenExchangeBtn').click();
  assert.deepEqual(calls,[['tokenWalletStatus',undefined],['tokenExchange',{requestId:'fixture-request-id'}]]);
  assert.equal(get('tokenPayoutAmount').textContent,'250 ֏');
  assert.equal(get('tokenWithdrawBalance').textContent.replace(/\D/g,''),'10000');
  assert.match(get('tokenWithdrawState').textContent,/նվազագույն/);
  assert.equal(get('tokenPayoutBtn').disabled,true);
});
test('a malformed or failed wallet response cannot enable a payout or fall back to old balances',async()=>{
  const {app,get} = fixture(async ()=>({...status,milliDram:'250000',canRequest:true}));
  app.configure(true); await app.enter('business');
  assert.equal(get('tokenPayoutBtn').disabled,true);
  assert.equal(get('legacyWithdrawal').hidden,true);
});
test('a pending request blocks a new request even if canRequest is true',async()=>{
  const {app,get} = fixture(async ()=>({...status,tokenBalance:10000,milliDram:250000,pending:true,canRequest:true}));
  app.configure(true);await app.enter('business');
  assert.equal(get('tokenPayoutBtn').disabled,true); await get('tokenPayoutBtn').click();
});
test('current game layout keeps exchange only in profile and tap count only in in-game Help',()=>{
  const html=fs.readFileSync(require('path').join(__dirname,'../index.html'),'utf8');
  const withdraw=html.split('id="business-view"')[1].split('id="bonuses-view"')[0];
  const profile=html.split('id="profile-view"')[1].split('id="token-help-view"')[0];
  const help=html.split('id="tokenHelp"')[1].split('id="battlepass-view"')[0];
  assert.match(withdraw,/id="tokenWithdrawBalance"/);assert.doesNotMatch(withdraw,/id="tokenWithdrawEligible"/);assert.doesNotMatch(withdraw,/id="tokenExchangeBtn"|100 000 ձեռքով/);
  assert.match(profile,/id="tokenExchangeBtn"/);assert.doesNotMatch(profile,/100 000 ձեռքով/);assert.match(help,/100 000 ձեռքով/);
});
test('an uncertain exchange retry uses the same request ID',async()=>{
  const calls=[];
  const {app,get}=fixture(async (action,payload)=>{if(action==='tokenWalletStatus')return status;calls.push(payload.requestId);return {ok:false,error:'network'};});
  app.configure(true);await app.enter('profile');await get('tokenExchangeBtn').click();assert.equal(get('tokenExchangeBtn').disabled,true);
  await app.enter('profile');await get('tokenExchangeBtn').click();assert.deepEqual(calls,['fixture-request-id','fixture-request-id']);
});

test('blocked reason is specific without exposing a tap count',async()=>{
 const {app,get}=fixture(async()=>({...status,tokenBalance:100000,milliDram:2500000,blockedReason:'manual_taps'}));
 app.configure(true);await app.enter('business');assert.match(get('tokenWithdrawState').textContent,/Ձեռքով խաղի պահանջը/);assert.doesNotMatch(get('tokenWithdrawState').textContent,/100 000/);assert.equal(get('tokenPayoutBtn').disabled,true);
});
