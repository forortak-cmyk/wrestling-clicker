'use strict';

// Applied only to an isolated, verified ledger. No client claim, legacy XP, or
// existing coin balance is accepted as manual-play evidence here.
const POLICY = Object.freeze({
  coinsPerToken: 1_000, tokensPerDram: 40, minPayoutDram: 2_500, manualTapsPerPayout: 100_000, maxCoinsPerManualTap: 750,
});
const nonnegative = (n) => {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('invalid_integer');
  return n;
};
function empty() {
  return {eligibleCoins:0, tokens:0, manualTaps:0, destinationReady:false, pending:null};
}
function quote(s) {
  const exchangeableTokens = Math.floor(nonnegative(s.eligibleCoins) / POLICY.coinsPerToken);
  const tokenBalance = nonnegative(s.tokens);
  const amd = Math.floor(tokenBalance / POLICY.tokensPerDram);
  const payoutTokens = amd * POLICY.tokensPerDram;
  return {exchangeableTokens, tokenBalance, milliDram:nonnegative(amd*1000), amd, payoutTokens,
    pending:!!s.pending, canRequest:!s.pending && s.destinationReady === true &&
      nonnegative(s.manualTaps) >= POLICY.manualTapsPerPayout && amd >= POLICY.minPayoutDram};
}
function countVerified(s, event) {
  // For the trusted ingestion pipeline only. Do not expose as an API action.
  if (event.source !== 'verified_manual') throw new Error('ineligible_source');
  const taps = nonnegative(event.taps);
  const coins = nonnegative(event.eligibleCoins);
  if (!taps || !coins) throw new Error('missing_verified_input');
  // Independent of the anti-abuse proof: no accepted event can exceed the existing game ceiling.
  if (BigInt(coins) > BigInt(taps) * BigInt(POLICY.maxCoinsPerManualTap)) throw new Error('coin_cap_exceeded');
  return {...s, manualTaps:nonnegative(s.manualTaps+taps), eligibleCoins:nonnegative(s.eligibleCoins+coins)};
}
function exchange(s) {
  const n = quote(s).exchangeableTokens;
  if (!n) throw new Error('nothing_to_exchange');
  return {...s, eligibleCoins:s.eligibleCoins-n*POLICY.coinsPerToken,tokens:nonnegative(s.tokens+n)};
}
function request(s,id) {
  if (typeof id !== 'string' || id.length < 16 || id.length > 100) throw new Error('invalid_request_id');
  const q = quote(s);
  if (!q.canRequest) throw new Error('not_eligible');
  return {...s,tokens:s.tokens-q.payoutTokens,
    pending:{id, amd:q.amd, tokens:q.payoutTokens}};
}
function settle(s,id,decision) {
  if (s.pending?.id !== id) throw new Error('unknown_or_resolved_request');
  if (decision==='rejected') return {...s,tokens:nonnegative(s.tokens+s.pending.tokens),pending:null};
  if (decision==='paid') return {...s,manualTaps:0,pending:null};
  throw new Error('invalid_decision');
}
module.exports={POLICY,empty,quote,countVerified,exchange,request,settle};
