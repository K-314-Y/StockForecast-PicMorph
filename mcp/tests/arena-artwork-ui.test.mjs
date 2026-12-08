import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

const script=await readFile(new URL('../../game_runtime/arena-ui.mjs',import.meta.url),'utf8');
const generated=await readFile(new URL('../../game_runtime/generated-avatar.mjs',import.meta.url),'utf8');
const draft='bp_'+'a'.repeat(32);
const id='cp_'+'b'.repeat(32);
class Element {
  constructor(tag='div') {
    this.tag=tag;this.children=[];this.dataset={};this.attributes={};
    this.style={};this.value='';this.textContent='';
  }
  setAttribute(k,v){this.attributes[k]=v;}
  addEventListener(){}
  append(...els){this.children.push(...els);}
  remove(){this.removed=true;}
  replaceChildren(...els){this.children=[...els];}
}
const nodes=new Map();
const get=id=>{if(!nodes.has(id))nodes.set(id,new Element());return nodes.get(id);};
const context={AbortSignal,document:{
  getElementById:get,
  createElement:tag=>new Element(tag),
  createElementNS:(_,tag)=>new Element(tag),
}};
runInNewContext(generated.replace(/^import [^\r\n]*\r?\n/m,'').replace(/^export /gm,''),context);
runInNewContext(script.replace(/^import [^\r\n]*\r?\n/m,''),context);
const avatar=runInNewContext('buildAvatar',context);
const loadOwnArtwork=runInNewContext('loadOwnArtwork',context);
const fighter=(slot,choice,kind,source_draft_id=null)=>({
  slot,choice,kind,source_draft_id,
  name:'試験用の女の子',
  persona:{label:'勢い派',look:{
    hair_style:'twintails',expression:'cheerful',accessory:'ribbon',
    hair_color:'#abcdef',clothing_color:'#445566',
  }},
});
const imageOf=root=>root.children.find(el=>el.tag==='img');
const activeRecord={schema:1,revision:2,active_demo_id:id,available:true};
const registeredResponse=path=>path==='/api/active-character' ?
  {ok:true,json:async()=>activeRecord} :
  {ok:true,blob:async()=>new Blob([path.split('/').at(-1)],{type:'image/png'})};
const canvasWithContext=ctx=>{
  const canvas=new Element('canvas');
  canvas.getContext=()=>ctx;
  return canvas;
};

test('active registered art uses the first body and ready frames for own self only',async()=>{
  const requests=[],draws=[],closed=[];
  const canvas=canvasWithContext({drawImage:(bitmap,...dimensions)=>draws.push([bitmap.part,...dimensions])});
  context.document.createElement=tag=>tag==='canvas'?canvas:new Element(tag);
  context.fetch=async(path,options)=>{
    assert.equal(options.method,undefined);
    requests.push(path);
    assert.notEqual(path,'/api/artwork');
    return registeredResponse(path);
  };
  context.createImageBitmap=async blob=>{
    const part=await blob.text();
    return {part,width:1152,height:208,close:()=>closed.push(part)};
  };
  const artwork=await loadOwnArtwork();
  assert.deepEqual(requests,['/api/active-character',
    '/api/character-demos/'+id+'/body.png','/api/character-demos/'+id+'/ready.png']);
  assert.deepEqual(draws,['body.png','ready.png'].map(part=>[part,0,0,192,208,0,0,192,208]));
  assert.deepEqual(closed,['body.png','ready.png']);
  assert.equal(canvas.width,192);
  assert.equal(canvas.height,208);
  for(const kind of ['authored_companion','standard_mine']) {
    const mine=avatar(fighter('mine','self',kind),artwork);
    assert.ok(mine.children.includes(canvas));
    assert.equal(mine.dataset.artwork,'loaded');
    assert.match(mine.attributes['aria-label'],/登録キャラを表示中/);
  }
  assert.equal(avatar(fighter('owl','self','authored_companion'),artwork).children.includes(canvas),false);
  const trained=avatar(fighter('mine','tv_'+'1'.repeat(32),'trained_practice_only',draft),artwork);
  assert.equal(trained.children.includes(canvas),false);
  assert.equal(imageOf(trained).src,'/api/appearance/image/'+draft);
});

test('invalid registered art falls back to the existing player-authored illustration',async()=>{
  let closed=0;
  context.document.createElement=tag=>tag==='canvas'?canvasWithContext({}):new Element(tag);
  context.createImageBitmap=async()=>({width:1,height:1,close(){closed++;}});
  context.fetch=async path=>path==='/api/artwork' ?
    {ok:true,json:async()=>({revision:7,slots:{base:{exists:true}}})} :
    registeredResponse(path);
  const mine=avatar(fighter('mine','self','authored_companion'),await loadOwnArtwork());
  assert.equal(closed,1);
  const image=imageOf(mine);
  assert.ok(image);
  assert.equal(image.src,'/api/artwork/image/base?revision=7');
  assert.equal(image.alt,'','parent is the named accessible picture');
  assert.equal(image.loading,'lazy');
  assert.equal(image.decoding,'async');
  assert.equal(image.width,106);
  assert.equal(image.height,146);
  assert.match(mine.attributes['aria-label'],/試験用の女の子/);
  image.onload();
  assert.equal(mine.dataset.artwork,'loaded');
  assert.match(mine.attributes['aria-label'],/保存したイラストを表示中/);
  image.onerror();
  assert.equal(image.removed,true);
  assert.equal(mine.dataset.artwork,'fallback');
});

test('missing custom illustration leaves deterministic 2D avatar visible without an image request',async()=>{
  const requests=[];
  context.fetch=async path=>{
    requests.push(path);
    const value=path==='/api/active-character' ? {schema:1,revision:0,active_demo_id:null,available:false} :
      {revision:0,slots:{base:{exists:false}}};
    return {ok:true,json:async()=>value};
  };
  const fallback=avatar(fighter('mine','self','standard_mine'),await loadOwnArtwork());
  assert.deepEqual(requests,['/api/active-character','/api/artwork']);
  assert.equal(imageOf(fallback),undefined);
  assert.equal(fallback.dataset.artwork,'fallback');
  assert.match(fallback.attributes['aria-label'],/簡易2Dキャラを表示中/);
  assert.ok(fallback.children.some(el=>el.className==='av-face'));
  assert.equal(fallback.attributes.style,'--av-hair:#abcdef;--av-clothing:#445566');
});

test('a trained model uses only its source blueprint, never global self artwork',()=>{
  const trained=avatar(fighter('mine','tv_'+'1'.repeat(32),'trained_practice_only',draft));
  const image=imageOf(trained);
  assert.equal(image.src,'/api/appearance/image/'+draft);
  const invalid=avatar(fighter('mine','tv_'+'1'.repeat(32),'trained_practice_only','bp_invalid'));
  assert.equal(imageOf(invalid),undefined);
  assert.equal(imageOf(avatar(fighter('owl','preset','preset_rival'))),undefined);
  assert.equal(imageOf(avatar(fighter('turtle','preset','preset_rival'))),undefined);
  assert.equal(imageOf(avatar(fighter('owl','self','authored_companion'))),undefined);
});

test('no client-side authority to set prediction weights, XP or edit artworks',()=>{
  assert.doesNotMatch(script,/\/api\/training\/complete|\/api\/growth\/equip/);
  assert.match(script,/fetch\('\/api\/artwork',\{signal:/);
});
