import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGameServer} from '../../game_runtime/server.mjs';
import {createModelShopStore} from '../../game_runtime/model-shop.mjs';
import {createWindowsPreviewServer} from '../../scripts/windows-preview-server.mjs';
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
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const {port}=server.address();
  const base=`http://127.0.0.1:${port}`;
  const game=await fetch(`${base}/game`,{headers:{connection:'close'}});
  assert.equal(game.status,200);
  const html=await game.text();
  if(process.platform==='linux'){
   assert.match(html,/<p class="simple-hint"><a href="\/accessory-analysis\.html">装備の分析ルールを設定する<\/a><\/p>/);
   assert.match(html,/<p><a href="\/accessory-analysis\.html">装飾品の分析重みを比較する（実験）<\/a><\/p>/);
   assert.doesNotMatch(html,/Windowsプレビューでは利用できません/);
  }else{
   assert.doesNotMatch(html,/\/accessory-analysis\.html/);
   assert.match(html,/<p class="simple-hint">装備の分析ルール設定はLinux専用のため、Windowsプレビューでは利用できません。<\/p>/);
   assert.match(html,/<p>装飾品の分析重み比較（実験）はLinux専用のため、Windowsプレビューでは利用できません。<\/p>/);
   const blocked=await fetch(`${base}/accessory-analysis.html`,{headers:{connection:'close'}});
   assert.equal(blocked.status,404);
   assert.deepEqual(await blocked.json(),{error:'分析実験を開けません'});
  }
 }finally{
  server.closeAllConnections?.();
  await new Promise(resolve=>server.close(resolve));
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
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 try{
  const base='http://127.0.0.1:'+server.address().port;
  const html=await (await fetch(base+'/game')).text();
  assert.match(html,/id="windowsQuickPracticeNotice"/);
  async function play(model_id,leverage,scenario_token){
   const res=await fetch(base+'/api/quick-practice',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:base},
    body:JSON.stringify({amount:1000,model_id,leverage,...(scenario_token?{scenario_token}:{})})});
   const j=await res.json();
   assert.equal(res.status,200,JSON.stringify(j));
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
  server.closeAllConnections?.();
  await new Promise(resolve=>server.close(resolve));
  await rm(dir,{recursive:true,force:true});
 }
});
