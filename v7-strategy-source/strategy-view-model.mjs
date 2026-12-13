// Proposed read-only V7 -> V12 presentation boundary, not an engine or API.
const str=x=>typeof x==='string'&&x.trim()?x:null;
const finite=x=>typeof x==='number'&&Number.isFinite(x)?x:null;
const directions={UP:'上昇',FLAT:'横ばい',DOWN:'下落'};
const actions={LONG:'保有する方針',CASH:'現金で待つ方針',HOLD:'保有数量を維持'};
const executions={BUY:'買い',SELL:'売り',NONE:'約定なし（保有数量を維持）'};
const same=(a,b,keys)=>keys.every(k=>str(a?.[k])!==null&&a[k]===b?.[k]);
const idKeys=['characterId','modelId','decisionId'];
function pct(p,d){
 const x=finite(p?.[d]);return x!==null&&x>=0&&x<=1?Math.round(x*1000)/10:null;
}
export function prepareComparison(input){
 if(!str(input?.comparisonId)||!str(input.marketKey)||!str(input.targetDate)||!Array.isArray(input.readings)||input.readings.length===0)throw Error('比較ID・同一相場・評価日・相棒が必要');
 const seen=new Set();
 const readings=input.readings.map(r=>{
  if(!idKeys.every(k=>str(r[k]))||seen.has(r.characterId)||r.marketKey!==input.marketKey||r.targetDate!==input.targetDate)throw Error('キャラ・予測の識別情報が不一致');
  seen.add(r.characterId);
  const direction=Object.hasOwn(directions,r.direction)?r.direction:null;
  const probabilities=Object.fromEntries(Object.keys(directions).map(d=>[d,pct(r.probabilities,d)]));
  // A short reason must be explicitly supplied by the trusted prediction source
  // and tied to this exact decision. No inference from weights or probability.
  const reason=r.reason?.kind==='verified'&&same(r,r.reason,idKeys)?str(r.reason.text):null;
  return {characterId:r.characterId,modelId:r.modelId,decisionId:r.decisionId,name:str(r.name)||r.characterId,
    direction,directionLabel:directions[direction]||'予測方向未確定',probabilities,
    probability:direction===null?null:probabilities[direction],
    actionLabel:actions[r.signal]||'判断未共有',
    reason,condition:str(r.condition)||null};
 });
 return {comparisonId:input.comparisonId,marketKey:input.marketKey,targetDate:input.targetDate,
    referenceClose:finite(input.referenceClose),readings};
}
export function prepareReview(pre, result){
 if(!same(pre,result,['comparisonId','marketKey','targetDate'])||!Array.isArray(result.readings))throw Error('答え合わせの対象が不一致');
 const rows=result.readings;
 if(rows.some((r,i)=>rows.findIndex(x=>x.characterId===r.characterId)!==i)||rows.some(r=>!pre.readings.some(p=>same(p,r,idKeys))))throw Error('別キャラ・別モデル・別予測の結果');
 const close=finite(result.actualClose);
 return {actualClose:close,settlementStatus:result.settlementStatus,readings:pre.readings.map(p=>{
  const r=rows.find(x=>same(p,x,idKeys));
  const raw=r?.directionStatus;
  const directionStatus=close===null?'pending':p.direction===null?'unknown':['correct','incorrect','pending','unknown'].includes(raw)?raw:'unknown';
  const amount=finite(r?.pnl?.value);
  const pnlConfirmed=r?.pnl?.status==='confirmed'&&amount!==null&&str(r.pnl.unit)&&str(r.pnl.basis);
  // Confirmed P/L may exist even when close is missing, but only if the
  // accounting source explicitly confirms it (e.g. cash-only); never infer.
  const pnl=pnlConfirmed?{status:'confirmed',value:amount,unit:r.pnl.unit,basis:r.pnl.basis}:{status:r?.pnl?.status==='pending'?'pending':'unknown',value:null,unit:null,basis:null};
  return {characterId:p.characterId,name:p.name,directionStatus,pnl,executionLabel:executions[r?.side]||'約定未共有'};
 })};
}
// Explicit S123 observed source fields, no invented direction, reason or P/L.
export function fromS123Receipt({characterId,name,marketKey,targetDate,receipt,forecastDirection=null,verifiedReason=null,condition=null}){
 if(!receipt||receipt.date!==targetDate)throw Error('評価日と記録が不一致');
 return {characterId,name,marketKey,targetDate,modelId:receipt.model_id,decisionId:receipt.decision_id,
 direction:forecastDirection,probabilities:receipt.probabilities,signal:receipt.effective_signal,
 reason:verifiedReason,condition};
}
