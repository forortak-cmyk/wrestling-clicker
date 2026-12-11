'use strict';

const {previewEnabled}=require('./token-wallet-preview');
const idPattern=/^[a-zA-Z0-9_-]{16,100}$/;
const playerPattern=/^[1-9][0-9]{0,18}$/;
const plainFields='request_id,amd,status,created_at';
function walletOpsEnabled(env) {
  return previewEnabled(env) && env.WC_TOKEN_WALLET_ADMIN_PREVIEW==='1' && playerPattern.test(env.ADMIN_TELEGRAM_ID??'');
}
function isWalletOperator(env,actor) {
  return walletOpsEnabled(env) && String(actor)===env.ADMIN_TELEGRAM_ID;
}
function unavailable(status=404) {return {status,body:{ok:false}};}
async function walletOperations(db,env,actor,action,payload) {
  if (!previewEnabled(env)) return unavailable();
  if (action==='tokenPayoutHistory') {
    const {data,error}=await db.from('wc_wallet_v1_payouts').select(plainFields).eq('player_id',String(actor))
      .order('created_at',{ascending:false}).limit(20);
    return error ? unavailable(503) : {status:200,body:{ok:true,requests:data??[]}};
  }
  if (!isWalletOperator(env,actor)) return unavailable();
  if (action==='tokenAdminQueue') {
    const {data,error}=await db.from('wc_wallet_v1_payouts').select('player_id,'+plainFields).eq('status','pending')
      .order('created_at',{ascending:true}).limit(100);
    return error ? unavailable(503) : {status:200,body:{ok:true,requests:data??[],simulation:true}};
  }
  if (action!=='tokenAdminResolve') return unavailable();
  const {playerId,requestId,decision,simulationConfirmed}=payload??{};
  if (simulationConfirmed!==true || typeof playerId!=='string' || !playerPattern.test(playerId) ||
      typeof requestId!=='string' || !idPattern.test(requestId) || !['paid','rejected'].includes(decision)) {
    return unavailable(400);
  }
  const {data,error}=await db.rpc('wc_wallet_v1_settle',{p_player:playerId,p_request:requestId,p_status:decision});
  if(error)return unavailable(503);
  return data===true ? {status:200,body:{ok:true,simulation:true}} : unavailable(409);
}
module.exports={walletOperations,isWalletOperator};
