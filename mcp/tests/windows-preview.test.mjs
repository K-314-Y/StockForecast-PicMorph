import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import {createGameServer} from '../../game_runtime/server.mjs';
import {createCompanionStore} from '../../game_runtime/companion.mjs';
import {createGrowthStore} from '../../game_runtime/growth.mjs';
import {createLookStore} from '../../game_runtime/looks.mjs';
import {createModelShopStore} from '../../game_runtime/model-shop.mjs';
import {createWindowsPreviewServer} from '../../scripts/windows-preview-server.mjs';
import {createWindowsAdvancedSnapshot,createWindowsQuickPracticePlan} from '../../scripts/windows-quick-practice-demo.mjs';
const root=new URL('../../',import.meta.url);
const source=async path=>readFile(new URL(path,root),'utf8');

test('Windows viewer serves the Linux-developed game on Windows loopback only',async()=>{
 const js=await source('scripts/windows-preview-server.mjs');
 assert.match(js,/import \{createGameServer\} from '\.\.\/game_runtime\/server\.mjs'/);
 assert.match(js,/server\.listen\(8891,'127\.0\.0\.1'/);
 assert.match(js,/previewCharacterStore/);
 assert.match(js,/activeCharacterStore:previewCharacterStore/);
 assert.match(js,/Windows viewer does not save active avatars/);
 assert.doesNotMatch(js,/0\.0\.0\.0|public_preview|localhost\.run|trycloudflare|:8890/);
});

test('Windows one-click launcher fetches private GitHub SSH main safely',async()=>{
 const cmd=await source('scripts/Open-Windows-Preview.cmd');
 const ps=await source('scripts/open-windows-preview.ps1');
 assert.match(cmd,/powershell\.exe -NoProfile -ExecutionPolicy Bypass -File/);
 assert.match(ps,/git@github\.com:K-314-Y\/StockForecast-PicMorph\.git/);
 assert.match(ps,/BatchMode=yes/);
 assert.match(ps,/StrictHostKeyChecking=yes/);
 assert.match(ps,/git -C \$repo status --porcelain/);
 assert.match(ps,/git -C \$repo fetch --quiet origin main/);
 assert.match(ps,/git -C \$repo merge --ff-only --quiet origin\/main/);
 assert.match(ps,/Unexpected repository remote/);
 assert.match(ps,/Port 8891 belongs to another program/);
 assert.match(ps,/windows-preview-server\.mjs/);
 assert.match(ps,/Stop-Process -Id \$listener\.OwningProcess/);
 assert.match(ps,/Get-CimInstance Win32_Process/);
 assert.match(ps,/127\.0\.0\.1:8891\/game/);
 assert.doesNotMatch(ps,/git\s+push|--force|git\s+reset\s+--hard|netsh\s+advfirewall|Tailscale\s+Funnel/);
});

test('Documentation makes Windows independent state and Linux-only development explicit',async()=>{
 const docs=await source('docs/WINDOWS_PREVIEW.md');
 assert.match(docs,/開発、修正、テスト、Gitのコミット・Pushは従来どおりLinux/);
 assert.match(docs,/WindowsはLinux本番ゲームの遠隔操作ではなく/);
 assert.match(docs,/ローカルの|local_state/);
 assert.match(docs,/8891/);
 assert.match(docs,/8890/);
 assert.match(docs,/公開トンネルは作らない/);
});

test('GET /game replaces Linux-only accessory-analysis links on non-Linux while preserving the guard',async()=>{
 const server=createGameServer();
 const {status,result:html}=await dispatch(server,'/game');
 assert.equal(status,200);
 assert.doesNotMatch(html,/data-advanced-synthetic="demo"/);
 assert.equal((await dispatch(server,'/health')).result.forecaster,'python-model-only');
 if(process.platform==='linux'){
  assert.match(html,/<p class="simple-hint"><a href="\/accessory-analysis\.html">装備の分析ルールを設定する<\/a><\/p>/);
  assert.match(html,/<p><a href="\/accessory-analysis\.html">装飾品の分析重みを比較する（実験）<\/a><\/p>/);
  assert.doesNotMatch(html,/Windowsプレビューでは利用できません/);
 }else{
  assert.doesNotMatch(html,/\/accessory-analysis\.html/);
  assert.match(html,/<p class="simple-hint">装備の分析ルール設定はLinux専用のため、Windowsプレビューでは利用できません。<\/p>/);
  assert.match(html,/<p>装飾品の分析重み比較（実験）はLinux専用のため、Windowsプレビューでは利用できません。<\/p>/);
  const blocked=await dispatch(server,'/accessory-analysis.html');
  assert.equal(blocked.status,404);
  assert.deepEqual(blocked.result,{error:'分析実験を開けません'});
 }
});


test('Windows quick practice is offline, supports replay and leaves saves untouched',async()=>{
 const {writeFile}=await import('node:fs/promises');
 const dir=await mkdtemp(join(tmpdir(),'creature-windows-test-'));
 const file=join(dir,'shop.json');
 const fixture=JSON.stringify({schema:1,revision:0,coins:200,licenses:['demo_trend','demo_reversion']})+'\n';
 await writeFile(file,fixture);
 let blockedCalls=0;
 const deny=()=>{blockedCalls++;throw Error('Unexpected upstream, Python or save call');};
 const server=createWindowsPreviewServer({
  loadSnapshot:deny,predict:deny,historicalPredict:deny,historicalBatchPredict:deny,adjustedSplitPredict:deny,
  companionStore:{read:async()=>({revision:0,created:false,companion:null}),save:deny},
  store:{public:async()=>({revision:0,slots:[]}),complete:deny,equip:deny},
  modelShopStore:createModelShopStore({file}),catalogRoot:dir,
 });
 try{
  const game=await dispatch(server,'/game');
  assert.match(game.result,/id="windowsQuickPracticeNotice"/);
  assert.equal((await dispatch(server,'/windows-practice-history')).status,404);
  async function play(model_id,leverage,scenario_token){
   const {status,result:j,headers}=await dispatch(server,'/api/quick-practice',{
    amount:1000,model_id,leverage,...(scenario_token?{scenario_token}:{}),
   });
   assert.equal(status,200,JSON.stringify(j));
   assert.equal(headers['X-CreatureLab-Practice-Archived'],undefined);
   assert.equal(j.steps,12);
   assert.equal(j.daily_synthetic_prices.length,13);
   assert.equal(j.daily_balances.length,13);
   assert.equal(j.daily_ai_signals.length,12);
   assert.ok(j.daily_ai_signals.every(v=>v==='LONG'||v==='CASH'));
   assert.equal(j.daily_balances[0],10000);
   assert.equal(j.daily_balances[12],j.final_balance);
   assert.equal(j.persisted,false);
   assert.equal(j.real_market,false);
   assert.equal(j.order_placed,false);
   assert.equal(j.xp_awarded,false);
   assert.match(j.notice,/Windows/);
   return j;
  }
  const a=await play('self',1);
  const b=await play('self',25,a.scenario_token);
  assert.equal(b.scenario_kind,'replay');
  assert.deepEqual(a.daily_synthetic_prices,b.daily_synthetic_prices);
  assert.deepEqual(a.daily_ai_signals,b.daily_ai_signals);
  assert.equal(a.profit_coins,b.normal_profit_coins);
  const c=await play('demo_trend',1,a.scenario_token);
  assert.deepEqual(c.daily_synthetic_prices,a.daily_synthetic_prices);
  const d=await play('demo_trend',25);
  assert.equal(d.scenario_kind,'new');
  assert.notEqual(d.scenario_token,a.scenario_token);
  assert.notDeepEqual(d.daily_synthetic_prices,a.daily_synthetic_prices);
  assert.equal(d.daily_ai_signals[0],c.daily_ai_signals[0],'first decision cannot depend on future scenario');
  assert.equal(await readFile(file,'utf8'),fixture);
  assert.equal(blockedCalls,0);
 }finally{
  await rm(dir,{recursive:true,force:true});
 }
});

async function dispatch(server,path,payload){
 const body=payload===undefined?null:Buffer.from(JSON.stringify(payload));
 const req=Readable.from(body===null?[]:[body]);
 req.method=body===null?'GET':'POST';
 req.url=path;
 req.headers={host:'127.0.0.1:18891',...(body===null?{}:{
  'content-type':'application/json','content-length':String(body.length),
 })};
 req.socket={remoteAddress:'127.0.0.1'};
 server.address=()=>({port:18891});
 let status,result,headers;
 await server.listeners('request')[0](req,{
  writeHead(code,values){status=code;headers=values;},
  end(data){result=headers['Content-Type']?.startsWith('text/html')?data.toString():JSON.parse(data.toString());},
 });
 return {status,result,headers};
}

test('Windows practice waits for explicit archive acknowledgment and checks its history route',async()=>{
 const path='/api/quick-practice',historyPath='/windows-practice-history';
 const header='X-CreatureLab-Practice-Archived';
 const payload={model_id:'self',amount:1000,scenario_token:'v1_0123456789abcdef'};
 const options={companionStore:{read:async()=>({revision:0,created:false,companion:null})}};
 const baseline=await dispatch(createWindowsPreviewServer(options),path,payload);
 assert.equal(baseline.status,200);
 assert.equal(baseline.result.persisted,false);
 assert.equal(baseline.headers[header],undefined);
 assert.throws(()=>createWindowsPreviewServer({...options,quickPracticeHistory:{archive:()=>true}}),
  /requires both archive and renderHistory/);

 const started=Promise.withResolvers(),ack=Promise.withResolvers();
 let archivedTrial,archiveCalls=0,visible=false;
 const server=createWindowsPreviewServer({...options,quickPracticeHistory:{
  async archive(trial) {
   archiveCalls++;
   archivedTrial=trial;
   started.resolve();
   const result=await ack.promise;
   visible=true;
   trial.daily_balances[0]=0;
   return result;
  },
  renderHistory:()=>visible ? '<!doctype html><title>Synthetic practice history</title>' : '',
 }});
 let responded=false;
 const pending=dispatch(server,path,payload).then(out=>{responded=true;return out;});
 await started.promise;
 assert.deepEqual(archivedTrial,baseline.result);
 assert.equal(responded,false);
 assert.equal((await dispatch(server,historyPath)).status,503);
 assert.equal(responded,false);
 ack.resolve(true);
 const out=await pending;
 assert.equal(out.headers[header],'1');
 assert.deepEqual(out.result,baseline.result);
 assert.equal(out.status,200);
 assert.equal(archivedTrial.daily_balances[0],0);
 const history=await dispatch(server,historyPath);
 assert.equal(history.status,200);
 assert.match(history.result,/Synthetic practice history/);
 assert.equal(history.headers[header],undefined);
 const invalid=await dispatch(server,path,{...payload,amount:0});
 assert.equal(invalid.status,400);
 assert.equal(invalid.headers[header],undefined);
 assert.equal(archiveCalls,1);
});

test('Windows practice returns 503 without a marker when archive or history cannot be confirmed',async()=>{
 const payload={model_id:'self',amount:1000,scenario_token:'v1_0123456789abcdef'};
 const fail=async()=>{throw Error('Synthetic history unavailable');};
 const renderHistory=()=> '<!doctype html><title>Synthetic practice history</title>';
 for(const adapter of [
  {archive:()=>false,renderHistory},
  {archive:()=>undefined,renderHistory},
  {archive:()=> '1',renderHistory},
  {archive:fail,renderHistory},
  {archive:()=>true,renderHistory:fail},
  {archive:()=>true,renderHistory:()=>''},
 ]) {
  const server=createWindowsPreviewServer({quickPracticeHistory:adapter,
   companionStore:{read:async()=>({revision:0,created:false,companion:null})}});
  const out=await dispatch(server,'/api/quick-practice',payload);
  assert.equal(out.status,503);
  assert.deepEqual(out.result,{error:'練習履歴の保存・表示を確認できません'});
  assert.equal(out.headers['X-CreatureLab-Practice-Archived'],undefined);
 }
});

test('Windows advanced synthetic dependencies must be provided as a pair',()=>{
 assert.throws(()=>createGameServer({advancedSynthetic:{snapshot:createWindowsAdvancedSnapshot}}),
  /requires both snapshot and predict/);
 assert.throws(()=>createGameServer({advancedSynthetic:{predict:createWindowsQuickPracticePlan}}),
  /requires both snapshot and predict/);
});

test('Windows advanced practice and arena run offline, and XP persists once',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'creature-windows-advanced-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const files={file:join(dir,'growth.json'),legacyFile:join(dir,'legacy.json')};
 const store=createGrowthStore(files);
 const blockedCalls=[];
 const deny=route=>()=>{blockedCalls.push(route);throw Error('Unexpected '+route);};
 t.mock.method(globalThis,'fetch',deny('upstream'));
 const server=createWindowsPreviewServer({
  store,loadSnapshot:deny('normal snapshot'),predict:deny('Python predictor'),
  trainedVersion:deny('trained version'),trainedVersions:deny('trained catalog'),
  historicalPredict:deny('historical predictor'),
  companionStore:createCompanionStore({file:join(dir,'companion.json')}),
  lookStore:createLookStore({file:join(dir,'look.json')}),
  catalogRoot:dir,
 });
 const call=(path,payload)=>dispatch(server,path,payload);
 const allocations={mine:100,owl:0,turtle:0};
 const contenders={mine:'self',owl:'preset',turtle:'preset'};
 const prices=[109,107,106,104,101,100,104,108,112,110,114,113,117];
 const game=await call('/game');
 assert.match(game.result,/data-advanced-synthetic="demo"/);
 assert.match(game.result,/id="windowsQuickPracticeNotice"/);
 assert.equal((await call('/health')).result.forecaster,'windows-js-demo');
 const trainedId='tv_'+'1'.repeat(32);
 assert.equal((await call('/api/practice',{allocations,trained_version_id:trainedId})).status,403);
 assert.equal((await call('/api/compare',{contenders:{...contenders,owl:trainedId}})).status,403);

 const practice=await call('/api/practice',{allocations});
 assert.equal(practice.status,200,JSON.stringify(practice.result));
 const run=practice.result;
 assert.equal(run.forecast_engine,'windows-js-demo');
 assert.equal(run.decisions.length,12);
 assert.deepEqual(run.decisions.map(day=>day.price),prices.slice(1));
 assert.equal(run.equity_path.length,13);
 assert.equal(run.growth_revision,0);
 assert.match(run.training_ticket,/^[a-f0-9]{48}$/);
 await assert.rejects(readFile(files.file),{code:'ENOENT'});
 const claim={ticket:run.training_ticket,expected_growth_revision:run.growth_revision};
 const earned=await call('/api/training/complete',claim);
 assert.equal(earned.status,200,JSON.stringify(earned.result));
 assert.deepEqual(earned.result.earned_xp,{mine:30});
 assert.equal((await call('/api/training/complete',{...claim,expected_growth_revision:1})).status,409);
 const saved=await createGrowthStore(files).public();
 assert.deepEqual(saved,earned.result.growth);
 assert.equal(saved.revision,1);
 assert.deepEqual(saved.slots.map(slot=>slot.xp),[30,0,0]);
 assert.deepEqual((await call('/api/growth')).result,saved);
 assert.equal((await call('/api/practice',{allocations})).result.growth_revision,1);

 const comparison=await call('/api/compare',{contenders});
 assert.equal(comparison.status,200,JSON.stringify(comparison.result));
 const arena=comparison.result;
 assert.equal(arena.forecast_engine,'windows-js-demo');
 assert.equal(arena.period_steps,12);
 assert.deepEqual(arena.prices,prices);
 assert.equal(arena.xp_awarded,false);
 const fighters=Object.values(arena.fighters);
 assert.equal(fighters.length,3);
 assert.deepEqual(fighters.map(fighter=>fighter.persona.risk_fraction),[.35,.5,.25]);
 assert.equal(new Set(fighters.map(fighter=>fighter.effective_sha256)).size,3);
 for(const fighter of fighters){
  assert.match(fighter.name,/デモ/);
  assert.equal(fighter.version_id,null);
  assert.equal(fighter.signals.length,12);
  assert.equal(fighter.equity_path.length,13);
  assert.equal(fighter.equity_path[0],10000);
 }
 assert.deepEqual(await store.public(),saved);
 assert.deepEqual(blockedCalls,[]);
 assert.equal((await call('/api/practice/preview',{allocations})).status,503);
 assert.deepEqual(blockedCalls,['normal snapshot']);
});

test('Windows advanced routes reject a growth revision changed during prediction',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'creature-windows-advanced-race-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createGrowthStore({file:join(dir,'growth.json'),legacyFile:join(dir,'legacy.json')});
 const companionStore=createCompanionStore({file:join(dir,'companion.json')});
 const lookStore=createLookStore({file:join(dir,'look.json')});
 const allocations={mine:100,owl:0,turtle:0};
 const contenders={mine:'self',owl:'preset',turtle:'preset'};
 const awards=[{mine:0,owl:0,turtle:100},allocations];
 const server=createWindowsPreviewServer({
  store,companionStore,lookStore,catalogRoot:dir,
  advancedSynthetic:{
   snapshot:createWindowsAdvancedSnapshot,
   async predict(plan){
    const growth=await store.public();
    await store.complete(awards[growth.revision],growth.revision);
    return createWindowsQuickPracticePlan(plan);
   },
  },
 });
 const practice=await dispatch(server,'/api/practice',{allocations});
 assert.equal(practice.status,409);
 assert.equal(practice.result.training_ticket,undefined);
 const compare=await dispatch(server,'/api/compare',{contenders});
 assert.equal(compare.status,409);
 assert.equal(compare.result.fighters,undefined);
});

test('practice ticket verification is read-only and handles conflict, discard, expiry and restart',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'creature-ticket-test-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const store=createGrowthStore({file:join(dir,'growth.json'),legacyFile:join(dir,'legacy.json')});
 let now=Date.now(), predictions=0;
 t.mock.method(Date,'now',()=>now);
 const config={
  store, catalogRoot:dir,
  companionStore:createCompanionStore({file:join(dir,'companion.json')}),
  advancedSynthetic:{snapshot:createWindowsAdvancedSnapshot,predict:plan=>{
   predictions++;
   return createWindowsQuickPracticePlan(plan);
  }},
 };
 let server=createGameServer(config);
 const call=(path,payload)=>dispatch(server,path,payload);
 const practice=async allocations=>{
  const {status,result}=await call('/api/practice',{allocations});
  assert.equal(status,200,JSON.stringify(result));
  const {training_ticket:ticket,...snapshot}=result;
  return {ticket,snapshot};
 };
 const status=async ticket=>(await call('/api/training/status',{ticket})).result;
 const claim=(ticket,expected_growth_revision)=>call('/api/training/complete',{ticket,expected_growth_revision});
 const solo={mine:100,owl:0,turtle:0};
 const team={mine:50,owl:50,turtle:0};
 const first=await practice(solo);
 assert.deepEqual((await claim(first.ticket,0)).result.earned_xp,{mine:30});
 const next=await practice(team);
 assert.deepEqual(await status(next.ticket),{state:'pending',result:next.snapshot});
 assert.equal((await store.public()).slots[0].xp,30);
 assert.equal(predictions,2);
 assert.equal((await claim(next.ticket,0)).status,409);
 assert.equal((await status(next.ticket)).state,'pending');
 assert.deepEqual((await claim(next.ticket,1)).result.earned_xp,{mine:10,owl:40});
 assert.equal((await claim(next.ticket,2)).status,409);
 assert.deepEqual(await status(next.ticket),{state:'used'});

 const discarded=await practice(team);
 assert.deepEqual((await call('/api/training/discard',{ticket:discarded.ticket})).result,{state:'discarded'});
 assert.deepEqual(await status(discarded.ticket),{state:'discarded'});
 assert.equal((await claim(discarded.ticket,2)).status,409);
 const expired=await practice(team);
 now+=10*60*1000-1;
 assert.equal((await status(expired.ticket)).state,'pending');
 now++;
 assert.deepEqual(await status(expired.ticket),{state:'expired'});
 assert.equal((await claim(expired.ticket,2)).status,409);
 const restarting=await practice(team);
 server=createGameServer(config);
 assert.deepEqual(await status(restarting.ticket),{state:'missing'});
 assert.equal((await store.public()).revision,2);
 assert.equal(predictions,5);
});
