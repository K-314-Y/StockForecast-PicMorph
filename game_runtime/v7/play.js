import {enablePass,loadRegisteredActor,showFurniture} from './room.js';
import {mountStrategyComparison} from './strategy-card.mjs';
const el=id=>document.getElementById(id);
const portraitUrl=id=>'/api/character-demos/'+encodeURIComponent(id)+'/room/original.png';
async function api(name,data){
  const response=await fetch('/v7/'+name,data===undefined?{}:{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const value=await response.json();
  if(!response.ok) throw Error(value.error);
  return value;
}
let unmount, comparison, sofaState, furniture;
const item=el('furniture-item');
const sofaEffect=el('effect').textContent;
function renderFurniture(){
  const sofa=item.value==='sofa';
  el('sofa-preview').hidden=!sofa;
  el('buy').hidden=!sofa;
  if(!sofa){
    const owned=furniture?.owned.includes(item.value);
    const active=furniture?.active===item.value;
    const current=Array.from(item.options).find(option=>option.value===furniture?.active);
    el('inventory').textContent=furniture
      ? (owned?'所有済み':'未所有・ロック中')+' ｜ 部屋の1枠：'+(current?current.text+'配置中':'空き')
      : '配置状況を確認できません。家具を選び直してください。';
    el('effect').textContent=(item.value==='monitor'
      ? '直近3期の値動きで上下の予測確率を調整。'
      : '直近3期の業種平均との差で上下の予測確率を調整。')+
      '未固定の予測のみ。データ不足時は補正なし。';
    el('place').disabled=!owned||active;
    el('store').disabled=!active;
    return;
  }
  el('effect').textContent=sofaEffect;
  const state=sofaState;
  el('inventory').textContent='コイン '+state.furniture_coin_balance+' 枚 ｜ '+
    (state.purchase_state==='owned'?(state.placed?'ソファ配置中':'ソファ所有'):'ソファ未購入');
  el('buy').disabled=state.purchase_state!=='available';
  el('place').disabled=state.purchase_state!=='owned'||state.placed;
  el('store').disabled=!state.placed;
}
function wallet(state){
  showFurniture(state);
  el('balance').textContent=state.furniture_coin_balance.toLocaleString('ja-JP');
  sofaState=state;
  renderFurniture();
}
function display(state){
  const scene=el('scene');
  scene.replaceChildren(...state.intervals.map((id,i)=>new Option('第'+(i+1)+'区間',id)));
  scene.value=state.interval;
  wallet(state.wallet);
  unmount?.();
  comparison=state.comparison;
  el('pin').disabled=Boolean(comparison);
  el('pin').textContent=comparison?'予測を固定済み':'予測を固定';
  el('settle').hidden=!comparison || state.finalized;
  el('prediction-pair').hidden=Boolean(comparison);
  const [main, partner]=comparison?.readings ?? [];
  const nextPair=el('fixed-pair');
  nextPair.hidden=!main || (main.characterId===el('primary').value && partner.characterId===el('partner').value);
  if(!nextPair.hidden){
    el('next-primary').textContent=el('primary').selectedOptions[0].text;
    el('next-partner').textContent=el('partner').selectedOptions[0].text;
  }
  el('review-content').textContent='区間の予測を固定すると、結果を確認できます。';
  if(comparison){
    const nextIntervalLabel=scene.selectedOptions[0]?.nextElementSibling?.text;
    unmount=mountStrategyComparison(el('cards'),{comparisons:[comparison],reviewRoot:el('review-content'),
      portraitUrl, compact:true, nextIntervalLabel,
      loadReview:({comparisonId})=>api('reveal',{interval:comparisonId})});
  }
  el('message').textContent={
    unpinned:'選んだ2体でこの区間の予測を固定します。',
    awaiting_settlement:'精算待ち・報酬は固定した主役へ',
    missing_close:'精算時に終値が取得できませんでした。報酬は保留中です。再度精算できます。',
    settled:'精算済み。固定した主役の損益で報酬が確定しました。'
  }[state.settlementStatus];
}
async function start(){
  const {actors,active,activeRevision}=await api('actors');
  const loading=[];
  const query=new URLSearchParams(location.search);
  const primary=actors.find(a=>a.id===query.get('id'))??actors.find(a=>a.id===active)??actors[0];
  const other=actors.filter(a=>a!==primary);
  const partner=other.find(a=>a.id===query.get('partner'))??other[0];
  if(primary && primary.id!==active){
    const link=document.querySelector('nav a[href$="#ai-settings"]');
    link.textContent=primary.name+'に切り替えて作戦を変える';
    link.onclick=async event=>{
      event.preventDefault();
      try{
        const response=await fetch('/api/active-character',{method:'POST',
          headers:{'Content-Type':'application/json'},
          body:JSON.stringify({active_demo_id:primary.id,expected_revision:activeRevision})});
        if(!response.ok)throw Error((await response.json()).error);
        location.assign(link.href);
      }catch(error){el('message').textContent=error.message}
    };
  }
  for(const [index,key,a] of [[0,'primary',primary],[1,'partner',partner]]){
    if(!a)continue;
    const select=el(key);
    for(const entry of key==='primary'?actors:other)select.add(new Option(entry.name,entry.id));
    select.value=a.id; el(index?'portraitB':'portraitA').src=portraitUrl(a.id);
    const card=document.createElement('div');
    card.className='prediction-companion';
    const portrait=document.createElement('img');
    portrait.alt='';
    portrait.src=portraitUrl(a.id);
    const role=document.createElement('small');
    role.textContent=index?'比較相手':'主役';
    const name=document.createElement('strong');
    name.textContent=a.name;
    card.append(portrait,role,name);
    el('prediction-pair').append(card);
    select.onchange=()=>{
      query.set(key==='primary'?'id':'partner',select.value);
      if(key==='primary' && select.value===partner?.id)query.set('partner',primary.id);
      sessionStorage.setItem('v7-room-selector',key);
      location.assign('/v7?'+query);
    };
    loading.push(loadRegisteredActor(index,a.id));
  }
  const scene=el('scene');
  const initial=await api('state');
  Promise.all(loading).then(()=>enablePass(initial.wallet.passZones,Boolean(primary),async data=>{
    const reply=await api('pass',data);
    wallet(reply.wallet);
    return reply;
  }));
  let busy=false;
  const act=(name,getData)=>async()=>{
    if(busy)return;
    busy=true;
    const focused=document.activeElement;
    const panels=document.querySelectorAll('.panel');
    panels.forEach(panel=>{panel.inert=true});
    const functional=name.startsWith('furniture_');
    try{
      const result=await api(name,getData());
      if(functional){
        furniture=result;
        renderFurniture();
      }else if(partner)display(result);
      else wallet(result.wallet);
    }catch(e){
      if(functional){
        furniture=null;
        renderFurniture();
      }else{
        if(name==='inspect' && comparison)scene.value=comparison.comparisonId;
        el('message').textContent=e.message;
      }
    }
    finally{
      busy=false;
      panels.forEach(panel=>{panel.inert=false});
      const current=document.activeElement;
      if((current===document.body || current===focused) && Array.from(panels).some(panel=>panel.contains(focused))){
        const target=el('furniture').contains(focused) ? item : focused.disabled||focused.hidden
          ? (name==='read' && !el('settle').hidden ? el('settle') : scene)
          : focused;
        target.focus({preventScroll:true});
      }
    }
  };
  scene.onchange=act('inspect',()=>({interval:scene.value}));
  el('pin').onclick=act('read',()=>({interval:scene.value,ids:[primary.id,partner.id]}));
  el('settle').onclick=act('settle',()=>({interval:comparison.comparisonId}));
  item.value='sofa';
  item.disabled=false;
  const refreshFurniture=act('furniture_state',()=>({}));
  item.onchange=()=>item.value==='sofa'?renderFurniture():refreshFurniture();
  el('buy').onclick=act('buy',()=>({interval:scene.value}));
  for(const name of ['place','store']){
    const sofaAction=act(name,()=>({interval:scene.value}));
    const functionalAction=name==='place'
      ? act('furniture_place',()=>({item:item.value}))
      : act('furniture_remove',()=>({}));
    el(name).onclick=()=>item.value==='sofa'?sofaAction():functionalAction();
  }
  if(!partner){
    wallet(initial.wallet);
    el('message').textContent='予測には異なる部屋用キャラを2体登録してください';
    scene.add(new Option('第'+initial.intervals.length+'区間',initial.interval));
    scene.disabled=true;
    return;
  }
  display(initial);
  const selector=sessionStorage.getItem('v7-room-selector');
  sessionStorage.removeItem('v7-room-selector');
  if(selector==='primary'||selector==='partner')el(selector).focus();
}
start().catch(error=>{el('message').textContent=error.message});

const destinations=[...document.querySelectorAll('.dock a')];
function markDestination(id){
  for(const link of destinations){
    if(link.hash==='#'+id)link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  }
}
function updateNavigation(){
  const sections=[...document.querySelectorAll('main > section')];
  const requested=sections.find(section=>'#'+section.id===location.hash);
  const visible=requested?.getBoundingClientRect();
  const active=visible && visible.top<innerHeight && visible.bottom>0 ? requested :
    sections.filter(section=>section.getBoundingClientRect().top<=innerHeight*0.35)
      .sort((a,b)=>b.getBoundingClientRect().top-a.getBoundingClientRect().top)[0];
  markDestination(active?.id==='furniture'?'room':active?.id??'room');
}
addEventListener('hashchange',updateNavigation);
addEventListener('scroll',updateNavigation,{passive:true});
updateNavigation();
