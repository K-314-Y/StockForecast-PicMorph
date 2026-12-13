/** S107 snapshot integrity and read-only local delivery. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createGameServer} from '../../game_runtime/server.mjs';

const root=new URL('../../',import.meta.url);
const reportUrl=new URL('game_runtime/synthetic-frozen-report-v1.json',root);
const report=JSON.parse(await readFile(reportUrl,'utf8'));
const historicalCommit='a76115b7e9ca17b118eac086769b76e16b029fa8';
const candidateCommit='df31cdf4edfb5bf59c58969ac0b377ce7f35d9ff';
const never=()=>assert.fail('Static sample must not read settings, predict, or write');

function runS106(cwd){
  const options={cwd,encoding:'utf8',timeout:30000,maxBuffer:512*1024,
    env:{PATH:process.env.PATH??'/usr/bin:/bin',LANG:'C.UTF-8'}};
  const output=execFileSync(process.execPath,[
    '--test','--experimental-test-isolation=none','--test-reporter=tap',
    'mcp/tests/frozen-accessory-replay.test.mjs',
  ],options);
  const lines=output.split(String.fromCharCode(10)).filter(line=>line.includes('S106 synthetic summary: '));
  assert.equal(lines.length,1);
  const summary=JSON.parse(lines[0].split('S106 synthetic summary: ')[1]);
  const fixture=JSON.parse(execFileSync('python3',[
    '-B','-E','mcp/tests/frozen_accessory_replay_fixture.py','paired',
  ],options));
  return {fixture,summary};
}

async function runCommittedS106(commit){
  // Use the complete committed tree so the original tests, calculation and
  // every fingerprinted input come from the same revision. Requires local
  // Git objects for both pins, including when running QA from an export.
  const cwd=await mkdtemp(join(tmpdir(),'creature-s106-'));
  try{
    const archive=execFileSync('git',['--no-replace-objects','archive','--format=tar',commit],
      {cwd:root,timeout:15000,maxBuffer:16*1024*1024});
    execFileSync('tar',['-xf','-'],{cwd,input:archive,timeout:15000});
    return runS106(cwd);
  }finally{
    await rm(cwd,{recursive:true,force:true});
  }
}

test('S107 saved sample exactly matches the passing S106 synthetic computation',async()=>{
  const {fixture,summary}=await runCommittedS106(historicalCommit);
  assert.deepEqual(report,{schema:1,kind:'SYNTHETIC_TEST_SNAPSHOT_ONLY',
    source_commit:historicalCommit,scenario:'S106_PAIRED_V1',
    fixture_sha256:fixture.fixture_sha256,models:fixture.frozen_models,summary});
  assert.equal(summary.score_allowed,false);
  assert.equal(summary.real_market_history,false);
  assert.equal(summary.holdout_evaluated,false);
  assert.ok(['character_id','registration_id','future_prices','probability_traces'].every(key=>!JSON.stringify(report).includes(key)));
});

test('live S106 synthetic computation exactly matches the pinned release candidate',async()=>{
  const pinned=await runCommittedS106(candidateCommit);
  assert.equal(pinned.fixture.fixture_sha256,'296837d056a2c5d83ef750385e7961045e04f6a6654c1201d187861557744727');
  assert.deepEqual(runS106(root),pinned);
});

test('S107 exact read-only sample route, without model or registration reads',async t=>{
  const server=createGameServer({accessoryAnalysisStore:{read:never,save:never},
    accessoryRegistrationStore:{list:never,save:never},accessoryEvaluationReadiness:never,
    activeCharacterStore:{read:never},loadSnapshot:never,companionStore:{read:never},
    predict:never,historicalPredict:never,historicalBatchPredict:never,adjustedSplitPredict:never});
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();}));
  const origin='http://127.0.0.1:'+server.address().port,path='/synthetic-frozen-report-v1.json';
  const res=await fetch(origin+path);
  assert.equal(res.status,200);
  assert.equal(res.headers.get('content-type'),'application/json; charset=utf-8');
  assert.equal(res.headers.get('cache-control'),'no-store');
  assert.equal(res.headers.get('cross-origin-resource-policy'),'same-origin');
  assert.equal(res.headers.get('access-control-allow-origin'),null);
  assert.deepEqual(await res.json(),report);
  assert.equal((await fetch(origin+path+'?registration_id=synthetic')).status,404);
  assert.equal((await fetch(origin+path,{method:'POST',headers:{Origin:origin}})).status,404);
  assert.equal((await fetch(origin+path,{headers:{Origin:'https://outside.invalid'}})).status,403);
});
