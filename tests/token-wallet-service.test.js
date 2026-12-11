'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const {createTokenWalletService}=require('../lib/token-wallet-service');
const ledger=require('../lib/token-wallet-ledger');
function repository(initial) {
  let state=initial, ops=new Map(), queue=Promise.resolve();
  return {
    transact(player,fn) {
      const step=queue.then(async()=>{
        if(player!=='fixture')throw Error('unknown test player');
        let txState=structuredClone(state), txOps=new Map(ops);
        const result=await fn({
          getWallet:()=>txState,setWallet:x=>{txState=x;},
          getOperation:k=>txOps.get(k),saveOperation:(k,v)=>txOps.set(k,v)
        });
        state=txState;ops=txOps;return result;
      });
      queue=step.catch(()=>{});
      return step;
    }
  };
}
const player='fixture';
const verified={eligibleCoins:100000000,taps:133334,source:'verified_manual'};
test('replayed verified event and exchange each apply only once',async()=>{
  const s=createTokenWalletService(repository({...ledger.empty(),destinationReady:true}));
  await Promise.all([s.acceptVerifiedBatch(player,'server-event-0001',verified),s.acceptVerifiedBatch(player,'server-event-0001',verified)]);
  const results=await Promise.all([s.exchange(player,'exchange-operation-1'),s.exchange(player,'exchange-operation-1')]);
  assert.equal(results.filter(x=>x.replayed).length,1);
  assert.equal((await s.getStatus(player)).tokenBalance,100000);
});
test('concurrent withdrawal requests cannot reserve the same tokens twice',async()=>{
  const initial=ledger.exchange(ledger.countVerified({...ledger.empty(),destinationReady:true},verified));
  const s=createTokenWalletService(repository(initial));
  const rs=await Promise.allSettled([s.request(player,'withdraw-request-001'),s.request(player,'withdraw-request-002')]);
  assert.equal(rs.filter(x=>x.status==='fulfilled').length,1);
  assert.equal(rs[0].value.request.amd,2500);
  assert.equal((await s.request(player,'withdraw-request-001')).replayed,true);
  assert.equal((await s.getStatus(player)).tokenBalance,0);
});
test('rejected request returns tokens once; a later replay cannot double-credit',async()=>{
  const initial=ledger.exchange(ledger.countVerified({...ledger.empty(),destinationReady:true},verified));
  const s=createTokenWalletService(repository(initial));
  await s.request(player,'withdraw-request-003');
  await s.settle(player,'withdraw-request-003','rejected');
  await s.settle(player,'withdraw-request-003','rejected');
  assert.equal((await s.getStatus(player)).tokenBalance,100000);
  assert.equal((await s.getStatus(player)).canRequest,true);
});
