'use strict';

const ledger = require('./token-wallet-ledger');
const idPattern=/^[a-zA-Z0-9_-]{16,100}$/;

// The repository must serialize per-player operations and commit state plus the
// operation record atomically. No in-memory store is used by production.
function createTokenWalletService(repository) {
  if (typeof repository?.transact !== 'function') throw new Error('transaction_store_required');
  async function perform(player, operation, requestId, change) {
    if (!idPattern.test(requestId ?? '')) throw new Error('invalid_request_id');
    return repository.transact(player, async tx => {
      const s=await tx.getWallet();
      if (!s) throw new Error('wallet_unavailable');
      const key=operation+':'+requestId;
      const previous=await tx.getOperation(key);
      if (previous) return {...ledger.quote(s),replayed:true,request:previous.request??null};
      const next=change(s);
      await tx.setWallet(next);
      await tx.saveOperation(key,{request:next.pending??null});
      return {...ledger.quote(next),replayed:false,request:next.pending??null};
    });
  }
  return Object.freeze({
    async getStatus(player) {
      return repository.transact(player,async tx=>{
        const state=await tx.getWallet();
        if (!state) throw new Error('wallet_unavailable');
        return ledger.quote(state);
      });
    },
    exchange:(player,id)=>perform(player,'exchange',id,ledger.exchange),
    request:(player,id)=>perform(player,'request',id,s=>ledger.request(s,id)),
    acceptVerifiedBatch:(player,id,batch)=>perform(player,'verified',id,s=>ledger.countVerified(s,batch)),
    settle:(player,id,decision)=>perform(player,'settle',id,s=>ledger.settle(s,id,decision)),
  });
}
module.exports={createTokenWalletService};
