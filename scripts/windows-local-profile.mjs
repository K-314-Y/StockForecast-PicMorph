/** Native Windows V7 game with a separate, current-user local profile. */
import {execFile,spawn} from 'node:child_process';
import {once} from 'node:events';
import {promisify} from 'node:util';
import {lstat,mkdir,open,readdir,realpath,writeFile} from 'node:fs/promises';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createGameServer} from '../game_runtime/server.mjs';
import {createActiveCharacterStore} from '../game_runtime/active-character.mjs';
import {createCharacterModelStore} from '../game_runtime/s120-character-models.mjs';
import {createImportedCharacterStore} from '../game_runtime/imported-characters.mjs';
import {createGrowthStore} from '../game_runtime/growth.mjs';
import {createCompanionStore} from '../game_runtime/companion.mjs';
import {createModelShopStore} from '../game_runtime/model-shop.mjs';
import {createLookStore} from '../game_runtime/looks.mjs';
import {createArtworkStore} from '../game_runtime/artwork.mjs';
import {createArtworkExpressionStore} from '../game_runtime/artwork-expressions.mjs';
import {equipmentRecord} from '../game_runtime/character-equipment.mjs';
import {analysisRecord} from '../game_runtime/accessory-analysis-store.mjs';
import {checkedProfileDirectory,createLocalPartCatalog,createProfileCharacterImporter,
  createProfileRecords,localPython,readProfileFile} from '../game_runtime/local-profile-assets.mjs';
import {createWindowsAdvancedSnapshot,createWindowsQuickPracticePlan,createWindowsQuickPracticeSnapshot} from './windows-quick-practice-demo.mjs';

const marker='CREATURE_LAB_WINDOWS_LOCAL_V7\n';
const bridge=fileURLToPath(new URL('../game_runtime/v7/next_update.py',import.meta.url));
const aclIdentity=String.raw`
$ErrorActionPreference = 'Stop'
$sid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$trusted = @($sid.Value, 'S-1-5-18', 'S-1-5-32-544')
`;
const entryAcl=String.raw`
function Check-EntryAcl($path, $isRoot, $strict = $false) {
  $item = Get-Item -LiteralPath $path -Force
  if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unsafe profile reparse point' }
  $acl = Get-Acl -LiteralPath $path
  $owner = $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value
  if ($owner -ne $sid.Value -or ($isRoot -and -not $acl.AreAccessRulesProtected)) { throw 'Unsafe profile ownership' }
  if ($strict) {
    # Inspect the raw DACL so unsupported ACEs and a null DACL cannot be omitted by GetAccessRules.
    $raw = [Security.AccessControl.RawSecurityDescriptor]::new($acl.GetSecurityDescriptorBinaryForm(), 0)
    if (-not $acl.AreAccessRulesCanonical -or $null -eq $raw.DiscretionaryAcl -or
        $raw.DiscretionaryAcl.Count -eq 0) { throw 'Missing or invalid profile DACL' }
    foreach ($ace in $raw.DiscretionaryAcl) {
      if ($ace.AceType -ne [Security.AccessControl.AceType]::AccessAllowed -or
          $ace.SecurityIdentifier.Value -notin $trusted) { throw 'Unsafe profile access rules' }
    }
  } else {
    $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if ($rules.Count -eq 0) { throw 'Missing profile access rules' }
    foreach ($ace in $rules) {
      if ($ace.IdentityReference.Value -notin $trusted -or $ace.AccessControlType -ne 'Allow') { throw 'Unsafe profile access rules' }
    }
  }
  return $item
}
`;
const aclScript=aclIdentity+entryAcl+String.raw`
$ownerPath = $env:CREATURE_WINDOWS_PROFILE
$parent = Split-Path -LiteralPath $ownerPath
$parentAcl = Get-Acl -LiteralPath $parent
$parentOwner = $parentAcl.GetOwner([Security.Principal.SecurityIdentifier]).Value
if ($parentOwner -notin $trusted) { throw 'Unsafe profile parent ownership' }
$write = [Security.AccessControl.FileSystemRights]::Write -bor [Security.AccessControl.FileSystemRights]::Delete -bor
  [Security.AccessControl.FileSystemRights]::DeleteSubdirectoriesAndFiles -bor [Security.AccessControl.FileSystemRights]::ChangePermissions -bor
  [Security.AccessControl.FileSystemRights]::TakeOwnership
foreach ($ace in $parentAcl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])) {
  if ($ace.AccessControlType -eq 'Allow' -and $ace.IdentityReference.Value -notin $trusted -and ($ace.FileSystemRights -band $write)) {
    throw 'Untrusted profile parent writer'
  }
}
if ($env:CREATURE_WINDOWS_PROFILE_NEW -eq 'yes') {
  $acl = New-Object System.Security.AccessControl.DirectorySecurity
  $acl.SetOwner($sid)
  $acl.SetAccessRuleProtection($true, $false)
  $inherit = [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl,
    $inherit, [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
  $acl.AddAccessRule($rule)
  Set-Acl -LiteralPath $ownerPath -AclObject $acl
}
function Check-Entry($path, $isRoot = $false) {
  $item = Check-EntryAcl $path $isRoot
  if ($item.PSIsContainer) {
    foreach ($child in (Get-ChildItem -LiteralPath $path -Force)) { Check-Entry $child.FullName }
  }
}
Check-Entry $ownerPath $true
`;
const verifyStorageScript=aclIdentity+entryAcl+String.raw`
$null = Check-EntryAcl $env:CREATURE_WINDOWS_PROFILE $true $true
foreach ($path in (ConvertFrom-Json -InputObject $env:CREATURE_WINDOWS_STORAGE_ENTRIES)) {
  $null = Check-EntryAcl $path $false $true
}
'verified'
`;
const runPowerShell=(script,env,timeout)=>promisify(execFile)(
  join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
  ['-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,...env},timeout,windowsHide:true});

function unavailable() {
  throw Object.assign(Error('このローカル練習では利用できません'),{status:403});
}

async function secureProfile(directory) {
  const parent=await realpath(dirname(directory));
  if(!/^[a-z]:\\/i.test(parent))throw Error('Windows V7 requires a local drive profile');
  directory=join(parent,basename(directory));
  let fresh=false;
  try {await mkdir(directory);fresh=true;}
  catch(error){if(error.code!=='EEXIST')throw error;}
  await checkedProfileDirectory(directory);
  await runPowerShell(aclScript,{
    CREATURE_WINDOWS_PROFILE:directory,CREATURE_WINDOWS_PROFILE_NEW:fresh?'yes':'no',
  },45000);
  const owner=join(directory,'.creature-lab-profile');
  if(fresh)await writeFile(owner,marker,{flag:'wx'});
  if((await readProfileFile(owner,128)).toString('utf8')!==marker)throw Error('Use a dedicated Creature Lab V7 profile');
  return directory;
}

// This policy is bound to the imported-character directory of the locked native profile.
async function importedStorageVerifier(directory) {
  const root=join(directory,'imported-characters');
  const lockedProfile=await lstat(directory,{bigint:true});
  const sameEntry=(before,after)=>before.dev===after.dev && before.ino===after.ino;
  return async (storageRoot,{allowMissingRoot=false,entries=[]}={})=>{
    const checked=new Map();
    let missing;
    async function check(path,isDirectory,allowMissing) {
      let stat;
      try {stat=await lstat(path,{bigint:true});}
      catch(error) {
        if(error.code!=='ENOENT')throw error;
        if(!allowMissing)missing=error;
        return false;
      }
      if(stat.ino===0n || stat.isSymbolicLink() || await realpath(path)!==path ||
         !(isDirectory?stat.isDirectory():stat.isFile()&&stat.nlink===1n))throw Error('Unsafe storage entry');
      checked.set(path,stat);
      return true;
    }
    let rootExists;
    try {
      if(storageRoot!==root || !await check(directory,true,false) || !sameEntry(lockedProfile,checked.get(directory)))
        throw Error('Unsafe storage profile');
      rootExists=await check(root,true,allowMissingRoot);
      if(rootExists)for(const {path,isDirectory=false,allowMissing=false} of entries) {
        const name=basename(path);
        // Accept underscores only in the generated registry names that use them.
        const allowedName=/^[a-z0-9.-]+$/.test(name) || /^zip_[a-f0-9]{32}\.json$/.test(name) ||
          /^\.portrait-zip_[a-f0-9]{32}\.lock$/.test(name) || /^accessory_[a-f0-9]{64}\.json$/.test(name);
        if(!allowedName || path!==join(root,name) || path===root || path===directory)
          throw Error('Unsafe storage path');
        await check(path,isDirectory,allowMissing);
      }
      const {stdout}=await runPowerShell(verifyStorageScript,{
        CREATURE_WINDOWS_PROFILE:directory,
        CREATURE_WINDOWS_STORAGE_ENTRIES:JSON.stringify([...checked.keys()].slice(1)),
      },10000);
      if(stdout.trim()!=='verified')throw Error('Windows storage verification did not complete');
      for(const [path,before] of checked) {
        const after=await lstat(path,{bigint:true});
        if(!sameEntry(before,after) || after.isSymbolicLink() ||
           (before.isDirectory()?!after.isDirectory():!after.isFile()||after.nlink!==1n))
          throw Error('Storage entry changed');
      }
    }catch{throw Object.assign(Error('登録保存先のアクセス権を確認できません'),{status:503});}
    if(missing)throw missing;
    return rootExists;
  };
}

async function rejectUnsafeEntries(directory) {
  for(const name of await readdir(directory)) {
    const path=join(directory,name);
    const stat=await lstat(path);
    if(stat.isSymbolicLink() || await realpath(path)!==path ||
       !(stat.isDirectory() || (stat.isFile() && stat.nlink===1)))throw Error('Unsafe profile entry');
    if(stat.isDirectory())await rejectUnsafeEntries(path);
  }
}

async function lockProfile(python,path) {
  const handle=await open(path,'a');
  try {
    const info=await handle.stat();
    if(!info.isFile() || info.nlink!==1 || (await lstat(path)).isSymbolicLink() ||
       await realpath(path)!==path)throw Error('Unsafe profile lock');
  } finally {await handle.close();}
  // The OS releases the byte lock when the pipe closes, including a forced
  // launcher exit. Keep the lock file so contenders always lock the same inode.
  const child=spawn(python,['-B','-E','-c',String.raw`
import msvcrt, sys
with open(sys.argv[1], 'r+b') as lock:
    msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    print('locked', flush=True)
    sys.stdin.buffer.read()
`,path],{stdio:['pipe','pipe','ignore'],windowsHide:true});
  const exited=once(child,'exit');
  child.stdin.on('error',()=>{});
  let timer;
  try {
    await Promise.race([
      once(child.stdout,'data').then(([bytes])=>{
        if(bytes.toString().trim()!=='locked')throw Error('Could not lock Windows profile');
      }),
      exited.then(()=>{throw Error('Windows profile is already open or could not be locked');}),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Windows profile lock timed out')),8000);}),
    ]);
    return {exited,async close(){child.stdin.end();await exited;}};
  } catch(error){child.stdin.end();await exited.catch(()=>{});throw error;}
  finally {clearTimeout(timer);}
}

function versionedRecord(records,name,limit,check,initial,conflict) {
  let pending=Promise.resolve();
  const read=async()=>check(await records.read(name,limit) ?? initial);
  return {
    read,
    save(change) {
      const result=pending.then(async()=>{
        const current=await read();
        if(current.revision!==change.expected_revision || current.revision>=Number.MAX_SAFE_INTEGER)
          throw Object.assign(Error(conflict),{status:409});
        const {expected_revision,...data}=change;
        const updated=check({...current,...data,revision:current.revision+1});
        await records.write(name,updated);
        return updated;
      });
      pending=result.catch(()=>{});
      return result;
    },
  };
}

export async function startWindowsLocalProfile({profileRoot,python='python.exe',port=8891}={}) {
  if(process.platform!=='win32')throw Error('Native Windows V7 requires Windows');
  const directory=await secureProfile(profileRoot ?? join(process.env.LOCALAPPDATA,'CreatureLab-V7'));
  const file=name=>join(directory,name);
  await rejectUnsafeEntries(directory);
  const lock=await lockProfile(python,file('.profile-lock'));
  let server,closing;
  const close=()=>closing ??= (async()=>{
    try {
      if(server?.listening)await new Promise((ok,bad)=>server.close(error=>error?bad(error):ok()));
    } finally {
      await lock.close();
    }
  })();
  try {
    const verifyWindowsStorage=await importedStorageVerifier(directory);
    await localPython(python,['-c','import sqlite3; from PIL import Image']);
    const state=file('local_state');
    for(const path of [state,join(state,'character_parts'),join(state,'independent_parts')]){
      try {await mkdir(path);} catch(error) {if(error.code!=='EEXIST')throw error;}
      await checkedProfileDirectory(path);
    }
    const database=file('v7-room.sqlite');
    await localPython(python,[bridge,'--init',database]);
    const records=createProfileRecords(directory);
    const store=createGrowthStore({file:file('growth.json'),legacyFile:file('legacy-growth.json')});
    const catalog=createLocalPartCatalog(state,python);
    const equipmentStores=new Map();
    function equipment(id) {
      if(!/^cp_[a-f0-9]{32}$/.test(id))throw Error('Invalid character ID');
      if(!equipmentStores.has(id))equipmentStores.set(id,versionedRecord(records,'equipment-'+id+'.json',4096,
        value=>equipmentRecord(value,id),{schema:1,character_id:id,revision:0,parts:[]},'装備設定を読み直してください'));
      return equipmentStores.get(id);
    }
    server=createGameServer({
      windowsProfile:true,unifiedPreview:database,registeredRoom:true,
      roomCommand:async input=>JSON.parse(await localPython(python,[bridge],input)),
      store,companionStore:createCompanionStore({file:file('companion.json')}),
      modelShopStore:createModelShopStore({file:file('shop.json')}),
      activeCharacterStore:createActiveCharacterStore({file:file('active-character.json'),profileRecords:records}),
      characterModelStore:createCharacterModelStore(directory,{profileRecords:records}),
      catalogRoot:join(state,'character_parts'),characterCreator:null,userPngImporter:createProfileCharacterImporter(state,python),
      importedCharacterStore:createImportedCharacterStore({root:file('imported-characters'),verifyWindowsStorage}),
      artworkStore:createArtworkStore({file:file('artwork.json')}),
      artworkExpressionStore:createArtworkExpressionStore({file:file('expressions.json')}),
      lookStore:createLookStore({file:file('look.json')}),
      quickPracticeSnapshot:createWindowsQuickPracticeSnapshot,quickPracticePredict:createWindowsQuickPracticePlan,
      advancedSynthetic:{snapshot:createWindowsAdvancedSnapshot,predict:createWindowsQuickPracticePlan},
      loadSnapshot:()=>createWindowsAdvancedSnapshot(store),predict:createWindowsQuickPracticePlan,
      historicalPredict:unavailable,historicalBatchPredict:unavailable,adjustedSplitPredict:unavailable,
      appearanceCatalog:async()=>({drafts:[]}),appearanceImage:unavailable,
      trainedVersions:async()=>({versions:[]}),trainedVersion:unavailable,
      accessoryRegistrationStore:null,accessoryEvaluationReadiness:null,
      independentPartReader:catalog,registerLocalPart:(...args)=>catalog.register(...args),
      equipmentStore:{read:id=>equipment(id).read(),save:(id,change)=>equipment(id).save(change)},
      accessoryAnalysisStore:versionedRecord(records,'accessory-analysis.json',8192,analysisRecord,
        {schema:1,revision:0,policies:[]},'分析設定を読み直してください'),
    });
    await new Promise((ok,bad)=>{
      server.once('error',bad);
      server.listen(port,'127.0.0.1',()=>{server.off('error',bad);ok();});
    });
    return {origin:'http://127.0.0.1:'+server.address().port,close};
  } catch(error){await close();throw error;}
}

export function windowsProfileOptions(args) {
  const usage='Usage: node scripts/windows-preview-server.mjs [--profile-root DIR] [--python EXE]';
  const options={};
  for(let i=0;i<args.length;i+=2) {
    const key={'--profile-root':'profileRoot','--python':'python'}[args[i]];
    const path=args[i+1];
    if(!['profileRoot','python'].includes(key) || !path || !isAbsolute(path) || !/^[a-z]:\\/i.test(path) || resolve(path)!==path ||
       Object.hasOwn(options,key) || (key==='profileRoot' && !/^CreatureLab-V7-[A-Za-z0-9_-]{1,48}$/.test(basename(path))) ||
       (key==='python' && !/\.exe$/i.test(path)))throw Error(usage);
    options[key]=path;
  }
  return options;
}
