const packs = [ [5,100],[10,220],[20,500],[50,1350],[100,2900],[250,8000] ]
  .map(([stars,amount]) => ({id:'g'+stars,stars,amount}));
const items = [
  ['spark',30,'✨','Աստղային նշան'],
  ['strike',70,'⚡','Կայծակ հարվածի պահին'],
  ['frame',80,'🛡️','Պրոֆիլի շրջանակ'],
  ['belt',100,'🏆','Ոսկե գոտի'],
  ['arena',150,'🌌','Գիշերային արենա'],
  ['hero',220,'🤼','Կապույտ դիմակով մարտիկ'],
  ['vip',500,'👑','VIP · 30 օր'],
  ['pass',500,'🎖️','Premium · ընթացիկ սեզոն']
].map(([id,price,icon,title])=>({id,price,icon,title}));
const passReward = level => ({diamonds:level%10===0 ? 10 : 2});
function purchase(user,id,season,now,equip) {
  const item=items.find(x=>x.id===id);
  if(!item) return null;
  const owned=user.diamond_items || [], active=user.diamond_equipped || [];
  if(typeof equip==='boolean') {
    if(!owned.includes(id)) return null;
    return {diamond_equipped:equip ? [...new Set([...active,id])] : active.filter(x=>x!==id)};
  }
  if(user.diamonds<item.price || !Number.isSafeInteger(user.diamonds) || owned.includes(id)) return null;
  const patch={diamonds:user.diamonds-item.price};
  if(id==='vip'){
    if(user.diamond_vip_until>now) return null;
    patch.diamond_vip_until=now+30*86400000;
  }else if(id==='pass'){
    if(user.bp_premium || user.diamond_pass_season===season || user.bp_season!==season) return null;
    patch.diamond_pass_season=season;
  }else{
    patch.diamond_items=[...owned,id];
    patch.diamond_equipped=[...active,id];
  }
  return patch;
}
function orderPack(payload,uid,stars,currency){
  if(payload?.t!=='diamonds' || payload.u!==uid || !Number.isSafeInteger(uid) || currency!=='XTR')return null;
  return packs.find(x=>x.id===payload.p && x.stars===stars) || null;
}
module.exports={packs,items,purchase,passReward,orderPack};
