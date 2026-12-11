(function(){
  'use strict';
  window.createWalletOpsUI=function(doc,call,confirm){
    const get=id=>doc.getElementById(id);
    let enabled=false, operator=false;
    const labels={pending:'Սպասման մեջ',rejected:'Մերժված է',paid:'Փորձնական վճարում (իրական փոխանցում չկա)'};
    function configure(on,admin){
      enabled=on===true; operator=enabled&&admin===true;
      get('tokenAdminEntry').hidden=!operator;get('tokenAdminPane').hidden=!operator;
    }
    function show(target, text) {
      const p=doc.createElement('p'); p.textContent=text;target.append(p);
    }
    async function history(){
      if(!enabled)return;
      const target=get('tokenPayoutHistory');
      const r=await call('tokenPayoutHistory');
      if(!enabled)return; target.replaceChildren();
      if(!r.ok)return show(target,'Հայտերը չեն բեռնվել։');
      for(const item of r.requests??[])show(target,item.amd+' ֏ · '+(labels[item.status]??'—'));
      if(!target.childNodes.length)show(target,'Հայտեր դեռ չկան։');
    }
    async function queue(){
      if(!operator)return;
      const target=get('tokenAdminRows');target.replaceChildren();
      const r=await call('tokenAdminQueue');
      if(!operator)return;
      if(!r.ok||r.simulation!==true)return show(target,'Հայտերը չեն բեռնվել։');
      for(const item of r.requests??[]){
        const section=doc.createElement('section');section.className='ref-banner';
        show(section,item.amd+' ֏ · #'+item.request_id);
        for(const [decision,label]of [['paid','Նշել որպես փորձնական վճարում'],['rejected','Մերժել']]){
          const button=doc.createElement('button');button.type='button';button.className='action-btn';button.textContent=label;
          button.addEventListener('click',async()=>{
            if(!confirm('Հաստատե՞լ փորձնական գործողությունը։'))return;
            for(const b of section.querySelectorAll('button'))b.disabled=true;
            const resp=await call('tokenAdminResolve',{playerId:item.player_id,requestId:item.request_id,decision,simulationConfirmed:true});
            if(resp.ok)await queue(); else {
              show(section,'Գործողությունը չի կատարվել։');
              for(const b of section.querySelectorAll('button'))b.disabled=false;
            }
          });
          section.append(button);
        }
        target.append(section);
      }
      if(!target.childNodes.length)show(target,'Սպասող հայտեր չկան։');
    }
    return {configure,history,queue};
  };
})();
