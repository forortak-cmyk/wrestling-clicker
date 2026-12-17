const {test}=require('node:test');
const assert=require('node:assert/strict');
const html=require('node:fs').readFileSync(require('node:path').join(__dirname,'../index.html'),'utf8');
const src=html.split('<script>').pop().split('</script>')[0].replace('void app.loadNewsChannel();','').replace('app.init();','');
function setup(){
 const dom={};
 const get=id=>dom[id]??={style:{},classList:{contains:()=>false}};
 const app=new Function('window','document','setInterval','clearInterval','setTimeout','clearTimeout',src+';return app')(
  {Telegram:{WebApp:{}}},{getElementById:get},()=>1,()=>{},()=>1,()=>{});
 app.dataLoaded=true;
 app.newId=()=> '12345678-abcd-4000-b000-123456789012';
 app.applyUserState=()=>{};
 return {app,get};
}
test('first automatic ad after one minute, same cap and spacing',()=>{
 assert.equal(html.split("data-auto='")[1].split("'")[0],'4/0.1/30/60/0');
});
test('manual round and expiry',()=>{
 const {app,get}=setup();
 app.startRound();
 for(let i=0;i<50;i++)app.hitOpponent();
 assert.equal(app.won,true);
 assert.equal(app.round,null);
 assert.equal(get('autoClickerBtn').disabled,false);
 app.startRound();app.round.end=0;app.paintRound();
 assert.equal(get('roundProgress').value,0);
});
test('next unclaimed reward appears at 363 points',()=>{
 const {app,get}=setup();
 app.state.bpPoints=362;app.renderBattlePassBanner();assert.equal(get('freeReward').hidden,true);
 app.state.bpPoints=363;app.renderBattlePassBanner();assert.equal(app.freeLevel,1);
 app.state.bpClaimedFree=[1];app.renderBattlePassBanner();assert.equal(get('freeReward').hidden,true);
});
test('sync before refused withdrawal and no stuck timer',async()=>{
 const {app,get}=setup();app.state.score=250000001;
 get('withdrawCoinsInput').value='250000000';get('withdrawNameInput').value='Demo';
 get('withdrawCardInput').value='1234';app.pendingClicks=1;app.syncTimeout=4;
 const calls=[];
 app.callApi=async(action,payload)=>{calls.push({action,payload});return action==='sync'?{ok:true,user:{}}:{ok:false,error:'Pending withdrawal exists'}};
 await app.submitWithdrawal();
 assert.equal(calls[0].action,'sync');assert.equal(calls[1].payload.cardLast4,'1234');
 assert.equal('cardNumber' in calls[1].payload,false);
 assert.equal(app.syncTimeout,null);app.scheduleSync();assert.equal(app.syncTimeout,1);
});
test('connection loss retains original sync id',async()=>{
 const {app}=setup();app.pendingClicks=5;
 app.callApi=async()=>({ok:false,error:'network'});await app.forceSync();
 const id=app.syncBatch.batchId;app.pendingClicks=2;
 app.callApi=async(action,payload)=>{assert.equal(payload.batchId,id);assert.equal(payload.clicks,5);return {ok:true,user:{}}};
 await app.forceSync();assert.equal(app.pendingClicks,2);assert.equal(app.syncBatch,null);
});