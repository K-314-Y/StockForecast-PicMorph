// V12-inspired standalone renderer candidate. Host owns data, updates, settings and saves.
import {prepareComparison,prepareReview} from './strategy-view-model.mjs';
const n=(tag,cls,txt)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(txt!==undefined)el.textContent=txt;return el};
const button=(text,fn)=>{const el=n('button','',text);el.type='button';el.addEventListener('click',fn);return el};
const status={correct:'正解',incorrect:'不正解',unknown:'不明'};
export function mountStrategyComparison(root,{comparisons,loadReview,reviewRoot,portraitUrl,compact=false,nextIntervalLabel}){
 if(typeof loadReview!=='function')throw Error('答え合わせ取得関数が必要');
 const views=comparisons.map(prepareComparison);
 if(!views.length||new Set(views.map(x=>x.comparisonId)).size!==views.length)throw Error('比較IDは重複不可');
 let active=0,epoch=0,disposed=false,review=null,loading=false,error=false;
 const render=(focus=null)=>{
  if(disposed)return;
  const v=views[active],c=n('section','cl-v12-comparison');
  if(compact)c.classList.add('cl-v12-compact');
  const cards=compact?n('div','cl-v12-readings'):c;
  const details=compact?n('details','cl-v12-details'):null;
  if(details){
   details.open=root.querySelector('.cl-v12-details')?.open??false;
   details.append(n('summary','','根拠・条件'));
  }
  function identity(r,i){
   const cell=n('div','identity');
   if(portraitUrl){
    const img=n('img');img.alt='';img.src=portraitUrl(r.characterId);
    img.addEventListener('error',()=>img.remove(),{once:true});cell.append(img);
   }
   cell.append(n('small','',i===0?'固定した主役':'固定した比較相手'),n('strong','',r.name));
   return cell;
  }
  const choices=n('div','cl-v12-choices');
  views.forEach((x,i)=>{
   const b=button('場面'+(i+1),ev=>{active=i;epoch++;review=null;loading=false;error=false;render(ev.detail===0?'scene':null)});
   b.setAttribute('aria-pressed',String(i===active));choices.append(b);
  });c.append(choices);
  c.append(n('h3','','予測時の終値 '+(v.referenceClose??'未共有')));
  if(compact)c.append(cards);
  for(const [i,r] of v.readings.entries()){
   const d=n('section','cl-v12-reading'),head=n('div','cl-v12-head');
   d.append(identity(r,i));head.append(n('strong','',r.directionLabel+(r.probability===null?'':' '+r.probability+'%')),n('span','cl-v12-action',r.actionLabel));d.append(head);
   if(r.direction===null||r.probability===null){
    const available=Object.entries(r.probabilities).filter(([,x])=>x!==null);
    if(available.length)d.append(n('p','','確率：'+available.map(([k,x])=>({UP:'上昇',FLAT:'横ばい',DOWN:'下落'}[k])+' '+x+'%').join(' / ')));
   }
   const reason=n('p',r.reason?'cl-v12-reason cl-v12-spoken':'cl-v12-reason',r.reason||'理由未共有');
   const condition=n('p','cl-v12-condition',r.condition||'確認条件は未共有');
   if(details){
    const entry=n('div','cl-v12-detail');
    entry.append(n('strong','',r.name),reason,condition);
    details.append(entry);
   }else d.append(reason,condition);
   cards.append(d);
  }
  const result=n('div','cl-v12-result');result.setAttribute('aria-live','polite');
  if(review){
   const pending=review.settlementStatus==='missing_close'?'終値欠損・保留':review.settlementStatus==='awaiting_settlement'?'精算待ち':'保留';
   result.append(n('strong','','実際の次の終値 '+(review.actualClose??'未確定')));
   if(review.settlementStatus==='settled' && review.actualClose!==null && nextIntervalLabel){
    result.append(n('p','review-next-interval','「作戦」の「区間を選ぶ」で'+nextIntervalLabel+'を選べます。'));
   }
   for(const [i,r] of review.readings.entries()){
    const pnl=r.pnl.status==='confirmed'?(r.pnl.value>0?'+':'')+r.pnl.value+' '+r.pnl.unit:r.pnl.status==='pending'?pending:'未共有';
    const card=n('article','review-card');
    card.append(identity(r,i),n('p','accuracy '+r.directionStatus,'予測方向：'+(r.directionStatus==='pending'?pending:status[r.directionStatus])),
      n('p','pnl '+(r.pnl.status==='confirmed'?(r.pnl.value===0?'zero':r.pnl.value>0?'gain':'loss'):'pending'),'仮想損益：'+pnl),
      n('small','execution',[r.pnl.basis,'約定：'+r.executionLabel].filter(Boolean).join(' · ')));
    result.append(card);
   }
  }else if(error)result.append(n('p','','結果を確認できません。再試行してください。'));
  else if(loading)result.append(n('p','','確認中'));
  const toggle=button(review?'結果を閉じる':loading?'確認を中止':'次の終値を見る',async()=>{
   if(review||loading){epoch++;review=null;loading=false;error=false;render('toggle');return}
   const request=++epoch;loading=true;error=false;render('toggle');
   try{
    const raw=await loadReview({comparisonId:v.comparisonId,marketKey:v.marketKey,targetDate:v.targetDate,readings:v.readings.map(({characterId,modelId,decisionId})=>({characterId,modelId,decisionId}))});
    if(disposed||request!==epoch)return;
    review=prepareReview(v,raw);
   }catch{if(disposed||request!==epoch)return;error=true}
   loading=false;
   const focused=document.activeElement;
   const sceneFocus=[...root.querySelectorAll('.cl-v12-choices button')].indexOf(focused);
   const keepFocus=(reviewRoot??root).contains(focused)&&focused?.classList.contains('cl-v12-toggle');
   render(keepFocus?'toggle':sceneFocus>=0?sceneFocus:null);
  });toggle.className='cl-v12-toggle';toggle.setAttribute('aria-expanded',String(Boolean(review)));
  result.append(toggle);
  const actions=details?n('div','cl-v12-reading-actions'):c;
  if(details){actions.append(details);c.append(actions)}
  if(reviewRoot){
   reviewRoot.replaceChildren(result);
   const link=n('a','review-link','答え合わせへ');link.href='#results';actions.append(link);
  }else c.append(result);
  root.replaceChildren(c);
  if(focus==='scene')choices.querySelector('[aria-pressed=true]').focus({preventScroll:true});
  if(Number.isInteger(focus))choices.children[focus]?.focus({preventScroll:true});
  if(focus==='toggle')toggle.focus({preventScroll:true});
 };
 render();
 return ()=>{disposed=true;epoch++;root.replaceChildren();reviewRoot?.replaceChildren()};
}
