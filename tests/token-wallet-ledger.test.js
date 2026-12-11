const {test} = require('node:test');
const a = require('node:assert/strict');
const p = require('../lib/token-wallet-ledger');
const verified=(eligibleCoins,taps)=>({eligibleCoins,taps,source:'verified_manual'});
const id='payout-request-0001';
test('exactly 100M earned coins convert to 100K tokens worth 2500 AMD',()=>{
  const s=p.exchange(p.countVerified(p.empty(),verified(100000000,133334)));
  a.equal(s.eligibleCoins,0);
  a.equal(p.quote(s).tokenBalance,100000); a.equal(p.quote(s).amd,2500);
});
test('2500 minimum cannot be passed with 250 drams or 99,999 manual taps',()=>{
  const underMoney=p.exchange(p.countVerified({...p.empty(),destinationReady:true},verified(10000000,100000)));
  const underTaps=p.exchange(p.countVerified({...p.empty(),destinationReady:true,tokens:25001},verified(74999000,99999)));
  a.equal(p.quote(underMoney).amd,250); a.equal(p.quote(underTaps).amd,2500);
  a.throws(()=>p.request(underMoney,id),/not_eligible/);
  a.throws(()=>p.request(underTaps,id),/not_eligible/);
});
test('legacy, purchased, wheel and automatic activity cannot enter this ledger',()=>{
  for (const source of ['legacy','stars','wheel','auto','client','passive','bonus','purchased']) {
    a.throws(()=>p.countVerified(p.empty(),{...verified(1e8,1e5),source}),/ineligible_source/);
  }
  a.equal(p.quote({...p.empty(), balance:1e8,xp:1e5}).canRequest,false);
});
test('payout reserves only whole AMD, keeps fractional remainder and prevents a second pending payout',()=>{
  const s=p.exchange(p.countVerified({...p.empty(),destinationReady:true},verified(100001000,133335)));
  const next=p.request(s,id);
  a.equal(next.pending.amd,2500);a.equal(next.tokens,1);
  a.throws(()=>p.request(next,'payout-request-0002'),/not_eligible/);
});
test('successful payout begins a fresh cycle; rejection restores reserve without resetting taps',()=>{
  let s=p.exchange(p.countVerified({...p.empty(),destinationReady:true},verified(100000000,133334)));
  s=p.request(s,id);
  a.equal(p.settle(s,id,'rejected').tokens,100000);
  a.equal(p.settle(s,id,'rejected').manualTaps,133334);
  const paid=p.settle(s,id,'paid');a.equal(paid.manualTaps,0);
  a.throws(()=>p.settle(paid,id,'paid'),/unknown_or_resolved_request/);
});
test('valid balance and taps are not sufficient without a verified payout destination',()=>{
  const s=p.exchange(p.countVerified(p.empty(),verified(100000000,133334)));
  a.throws(()=>p.request(s,id),/not_eligible/);
});

test('100,000 manual taps at the current ceiling give only 1,875 AMD; both gates are independent',()=>{
 const s=p.exchange(p.countVerified({...p.empty(),destinationReady:true},verified(75000000,100000)));
 a.equal(p.quote(s).amd,1875);a.equal(p.quote(s).canRequest,false);
 a.throws(()=>p.countVerified(p.empty(),verified(75000001,100000)),/coin_cap_exceeded/);
 const next=p.exchange(p.countVerified(s,verified(25000500,33334)));
 a.equal(next.eligibleCoins,500);a.equal(p.quote(next).amd,2500);a.equal(p.quote(next).canRequest,true);
});
