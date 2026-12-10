'use strict';
const COMMANDS = Object.freeze({tokenWalletStatus:'status',tokenExchange:'exchange',tokenRequestWithdrawal:'request'});
const requestPattern = /^[a-zA-Z0-9_-]{16,100}$/;
const productionProjectUrl = 'https://bgrvgzgqtryudztngkqm.supabase.co';
function previewEnabled(env) {
  // Hard-off outside Preview and cannot target the live database, even by mistake.
  if (env.VERCEL_ENV !== 'preview' || env.WC_TOKEN_WALLET_PREVIEW !== '1') return false;
  try {
    const url = new URL(env.SUPABASE_URL);
    const project = env.WC_TOKEN_WALLET_STAGING_PROJECT;
    return typeof project === 'string' && /^[a-z0-9]{20}$/.test(project) &&
      url.protocol==='https:' && url.hostname===project+'.supabase.co' &&
      url.origin!==productionProjectUrl && !url.username && !url.password && !url.port;
  } catch (_) { return false; }
}
function isWalletAction(action) { return Object.hasOwn(COMMANDS,action); }
async function walletPreviewRequest(db,env,player,action,payload) {
  if (!previewEnabled(env) || !isWalletAction(action)) return {status:404,body:{ok:false,enabled:false}};
  const p_action=COMMANDS[action];
  const p_request=p_action==='status'?null:payload?.requestId;
  if (p_action!=='status' && (typeof p_request !== 'string' || !requestPattern.test(p_request))) {
    return {status:400,body:{ok:false,definitive:true,error:'Invalid request ID'}};
  }
  const {data,error}=await db.rpc('wc_wallet_v1_command',{p_player:String(player),p_action,p_request});
  if(error||!data||typeof data!=='object') return {status:503,body:{ok:false,error:'Wallet unavailable'}};
  return {status:data.ok===true?200:data.enabled===false?404:409,body:data};
}
async function previewTapSync(db,env,player,payload,pointsPerTap) {
  if (!previewEnabled(env) || env.WC_TOKEN_WALLET_TAP_AUDIT_PREVIEW !== '1') return {status:404,body:{ok:false,definitive:true}};
  const {batchId,clicks,manual}=payload??{};
  if (typeof batchId!=='string' || !requestPattern.test(batchId) || !Number.isSafeInteger(clicks) ||
      clicks<1 || clicks>4096 || !Number.isSafeInteger(manual) || manual<0 || manual>clicks) {
    return {status:400,body:{ok:false,definitive:true,error:'Invalid tap batch'}};
  }
  const {data,error}=await db.rpc('wc_wallet_v1_preview_sync',{p_player:String(player),p_batch:batchId,p_clicks:clicks,p_manual:manual,p_bp_per_tap:pointsPerTap});
  if(error||!data||typeof data!=='object')return {status:503,body:{ok:false,error:'Tap audit unavailable'}};
  return {status:data.ok===true?200:404,body:data};
}
module.exports={previewEnabled,isWalletAction,walletPreviewRequest,previewTapSync};
