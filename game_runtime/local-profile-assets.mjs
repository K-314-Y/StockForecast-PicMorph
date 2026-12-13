/** Asset packing uses Pillow. Publishing stays in the launcher-owned profile. */
import {execFile} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {lstat,mkdtemp,open,readdir,realpath,rename,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {validateUserPngPayload} from './user-png-import.mjs';
import {validateImageStructure} from './image-validation.mjs';

const helper=fileURLToPath(new URL('../mcp/local_profile_assets.py',import.meta.url));
const sourceId=/^cp_[0-9a-f]{32}$/;
const partId=/^pt_[0-9a-f]{32}$/;
const hashPattern=/^[a-f0-9]{64}$/;
const kinds=/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const anchors=['base','outfit','face','hair'];
const moods=['body','ready','happy','cautious'];
const fail=(status,message)=>Object.assign(Error(message),{status});
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const same=(a,b)=>['dev','ino','size','mtimeMs','ctimeMs'].every(k=>a[k]===b[k]);

export function localPython(python,args,input,{signal,maxBuffer=65536}={}) {
  return new Promise((resolve,reject)=>{
    const env=process.platform==='win32' ? {SystemRoot:process.env.SystemRoot,Path:process.env.Path??process.env.PATH} : {PATH:process.env.PATH,LANG:'C.UTF-8'};
    const child=execFile(python,['-B','-E','-X','utf8',...args],{env,signal,maxBuffer,timeout:20000,windowsHide:true},
      (error,stdout)=>error ? reject(fail(503,'ローカルの画像処理または練習データを確認できません')) : resolve(stdout));
    child.stdin.on('error',()=>{});
    child.stdin.end(input===undefined ? undefined : JSON.stringify(input)+'\n');
  });
}

async function pack(python,args,input,maxBuffer) {
  const value=JSON.parse(await localPython(python,[helper,...args],input,{maxBuffer}));
  if(value.error)throw fail(422,'PNG、元画像のコマ、または登録情報を確認してください');
  return value.result;
}

export async function checkedProfileDirectory(path) {
  const stat=await lstat(path);
  if(!stat.isDirectory() || stat.isSymbolicLink() || await realpath(path)!==path)throw Error('Unsafe profile directory');
  return stat;
}

export async function readProfileFile(path,limit) {
  const valid=s=>s.isFile() && !s.isSymbolicLink() && s.nlink===1 && s.size>0 && s.size<=limit;
  const before=await lstat(path);
  if(!valid(before) || await realpath(path)!==path)throw Error('Unsafe profile file');
  const file=await open(path,'r');
  try {
    const actual=await file.stat();
    if(!valid(actual) || !same(before,actual))throw Error('Profile file changed');
    const bytes=Buffer.alloc(actual.size+1);
    let total=0;
    while(total<bytes.length){
      const {bytesRead}=await file.read(bytes,total,bytes.length-total,total);
      if(!bytesRead)break;
      total+=bytesRead;
    }
    if(total!==actual.size || !same(actual,await file.stat()) || !same(actual,await lstat(path)))
      throw Error('Profile file changed');
    return bytes.subarray(0,total);
  } finally {await file.close();}
}

async function writeNew(path,bytes) {
  const handle=await open(path,'wx',0o600);
  try {await handle.writeFile(bytes);await handle.sync();}
  finally {await handle.close();}
}

async function publish(state,directory,id,assets) {
  await checkedProfileDirectory(state);
  await checkedProfileDirectory(directory);
  const stage=await mkdtemp(join(state,'.asset-'));
  try {
    for(const [name,bytes] of Object.entries(assets))await writeNew(join(stage,name),bytes);
    await rename(stage,join(directory,id));
  } finally {await rm(stage,{recursive:true,force:true});}
}

export function createProfileRecords(directory) {
  return {
    async read(name,limit) {
      await checkedProfileDirectory(directory);
      try {return JSON.parse((await readProfileFile(join(directory,name),limit)).toString('utf8'));}
      catch(error) {if(error.code==='ENOENT')return null;throw error;}
    },
    async write(name,record) {
      await checkedProfileDirectory(directory);
      const path=join(directory,name);
      try {await readProfileFile(path,8192);} catch(error) {if(error.code!=='ENOENT')throw error;}
      const temp=join(directory,'.record-'+randomUUID());
      try {
        await writeNew(temp,JSON.stringify(record)+'\n');
        await rename(temp,path);
      } finally {await rm(temp,{force:true});}
    },
  };
}

export function createProfileCharacterImporter(state,python) {
  const directory=join(state,'character_parts');
  return async input=>{
    const payload=validateUserPngPayload(input);
    if((await readdir(directory)).length>=32)throw fail(422,'登録できるキャラは32体までです');
    const id='cp_'+randomUUID().replaceAll('-','');
    const packed=await pack(python,['character',id],payload,16*1024*1024);
    const files={};
    for(const [name,data] of Object.entries(packed)){
      if(!/^(?:character_(?:body|ready|happy|cautious)_6frames\.png|(?:manifest|demo)\.json|room-(?:original|frame-[0-5])\.png)$/.test(name))throw Error('Unexpected asset');
      files[name]=Buffer.from(data,'base64');
    }
    await publish(state,directory,id,files);
    return {generated_id:id,name:payload.name,engine:'user-png',registered:true};
  };
}

export function createLocalPartCatalog(state,python) {
  const directory=join(state,'independent_parts');
  const metadata=m=>({part_id:m.part_id,kind_id:m.kind_id,layer_anchor:m.layer_anchor,
    source_id:m.source.source_id,candidate_id:m.source.candidate_id,image_sha256:m.image.sha256});
  async function ids() {
    await checkedProfileDirectory(directory);
    const entries=await readdir(directory);
    if(entries.length>32 || entries.some(id=>!partId.test(id)))throw Error('Invalid part directory');
    return entries.sort();
  }
  async function read(id) {
    const folder=join(directory,id);
    await checkedProfileDirectory(folder);
    const manifest=JSON.parse((await readProfileFile(join(folder,'manifest.json'),4096)).toString('utf8'));
    const part=metadata(manifest);
    const bytes=await readProfileFile(join(folder,'part.png'),1024*1024);
    if(part.part_id!==id || !kinds.test(part.kind_id) || part.kind_id.length>64 ||
        !anchors.includes(part.layer_anchor) || !sourceId.test(part.source_id) ||
        !/^sg_[a-f0-9]{32}$/.test(part.candidate_id) || manifest.schema_version!==1 ||
        !hashPattern.test(part.image_sha256) || sha(bytes)!==part.image_sha256 ||
        bytes.length<33 || bytes.readUInt32BE(16)!==1152 || bytes.readUInt32BE(20)!==208 ||
        bytes[24]!==8 || bytes[25]!==6 ||
        !validateImageStructure(bytes,'image/png'))throw Error('Invalid catalog entry');
    return {manifest,part,bytes};
  }
  return {
    async list(signal) {
      const parts=[];
      for(const id of await ids()) {
        signal?.throwIfAborted();
        parts.push((await read(id)).part);
      }
      return {parts};
    },
    async image(id,signal) {
      signal?.throwIfAborted();
      if(!partId.test(id))return null;
      try {const {part,bytes}=await read(id);return {bytes,sha256:part.image_sha256};}
      catch(error) {if(error.code==='ENOENT')return null;throw error;}
    },
    async register(input,catalog,signal) {
      if(!input || Object.keys(input).sort().join('|')!=='cutout_png|frame|kind_id|layer_anchor|rights|source_id|source_part' ||
         typeof input.source_id!=='string' || !sourceId.test(input.source_id) || !moods.includes(input.source_part) ||
         !Number.isInteger(input.frame) || input.frame<0 || input.frame>5 ||
         typeof input.cutout_png!=='string' || input.cutout_png.length>700000)
        throw fail(400,'切り出しPNGと元の登録キャラを確認してください');
      const source=await catalog.image(input.source_id,input.source_part);
      if(!source)throw fail(404,'元のキャラ画像が見つかりません');
      signal?.throwIfAborted();
      const {manifest,atlas}=await pack(python,['part'],{...input,source_png:source.toString('base64')},1500000);
      const same=entry=>entry.source.candidate_id===manifest.source.candidate_id &&
        entry.kind_id===manifest.kind_id && entry.layer_anchor===manifest.layer_anchor &&
        ['basis','holder','reference'].every(key=>entry.rights[key]===manifest.rights[key]);
      const entries=await ids();
      for(const id of entries){
        const saved=await read(id);
        if(same(saved.manifest))return saved.part;
      }
      if(entries.length>=32)throw fail(422,'独立パーツは32件まで登録できます');
      signal?.throwIfAborted();
      await publish(state,directory,manifest.part_id,{
        'manifest.json':JSON.stringify(manifest)+'\n','part.png':Buffer.from(atlas,'base64'),
      });
      return metadata(manifest);
    },
  };
}
