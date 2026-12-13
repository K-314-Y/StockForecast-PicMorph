/* User-supplied PNG composition. Preview is browser-only until an explicit save. */
import {accessoryIdentityInput,BUILTIN_ACCESSORIES,MAX_EQUIPPED_ACCESSORIES,
  normalizeAccessoryDefinition} from './accessory-options.mjs';
import {checkOverlayHeader,hasOverlayAlpha,OVERLAY_MAX_SIDE,OVERLAY_POSITION,
  OVERLAY_SCALE,canvasPoint,layerOffsetLimit,overlayPosition,overlayRect,overlayValue} from './accessory-overlay.mjs';
import {readRetryConditions} from './retry-conditions.mjs';

const $ = id => document.getElementById(id);
const canvas = $('previewCanvas');
const ctx = canvas.getContext('2d', {alpha:true});
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const keys = [
  ['base', 'partBase'], ['ready', 'partReady'], ['happy', 'partHappy'],
  ['cautious', 'partCautious'], ['outfit', 'partOutfit'], ['hair', 'partHair'],
];
const sampleUrls = Object.freeze({
  base:'/assets/hatchpet-demo-parts-body.webp',
  ready:'/assets/hatchpet-demo-parts-face-ready.webp',
  happy:'/assets/hatchpet-demo-parts-face-happy.webp',
  cautious:'/assets/hatchpet-demo-parts-face-cautious.webp',
});
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_FRAME_SIDE = 1024;
const DEMOS_API = '/api/character-demos';
const DEMO_PARTS = {base:'body',ready:'ready',happy:'happy',cautious:'cautious'};
const MAX_DEMO_BYTES = 512 * 1024;
const PART_WIDTH = 192, PART_HEIGHT = 208, MAX_INDEPENDENT_PARTS = 8;
const independentParts = [];
const SAVED_PARTS_API = '/api/independent-parts';
const EQUIPMENT_API = '/api/character-equipment/v1';
const MAX_SAVED_PNG = 1024 * 1024;
const savedPartButtons = [];
const partThumbnails = new Map();
const anchorNames = {base:'体',outfit:'服',face:'顔',hair:'髪'};
let savedListLoad;
let independentLoad;
let registeredDemo;
let equipmentRequest;
let gearScreen;
let gearEdited=false;
let galleryRequest;
let refreshWhenIdle = false;
let demoLoad;
const NO_REGISTRATION_DRAFT='画像を読み込んで、必要な特徴を指定してください。';
let pack = null;
let currentZipFiles = null;
let duplicateDraft = null;
let visualEdit = null;
let editLoad = null;
let loadingEditPicker = false;
let editPickerEpoch = 0;
const zipLookFields=['zipHairStyle','zipExpression'];
const characterEndpoint='/api/imported-characters';
const accessoryEndpoint=characterEndpoint+'/accessories';
const methodLabels={
  bollinger_breakout:'ボリンジャーバンド',rsi_oversold:'RSI',
  macd_momentum:'MACD',moving_average_trend:'移動平均',
};
const builtinAccessories=new Map(BUILTIN_ACCESSORIES.map(item=>[item.id,item]));
const accessoryCatalog=new Map(builtinAccessories);
const manifestAccessories=new Map();
const accessoryOverlays=new Map();
let equippedIds=[];
let savingAccessory=false;
let epoch = 0;
let busy = false;
let registering = false;
let paused = false;
let frame = 0;
let lastChange = 0;
let handle = 0;
let drag = null;
let hitContext;
const canAttachOverlays=()=>Boolean(currentZipFiles || visualEdit);
const layerPicker=$('movePart');
const layerOffsets={base:{x:0,y:0},outfit:{x:0,y:0},face:{x:0,y:0},hair:{x:0,y:0}};
const offsetAxes=['x','y'];
const faceInputs={x:$('faceX'),y:$('faceY')};
const layerInputs={x:$('layerX'),y:$('layerY')};

function status(message, isError = false) {
  $('status').textContent = message;
  $('status').dataset.error = String(isError);
}
function stopClock() {
  if (handle) cancelAnimationFrame(handle);
  handle = 0;
  lastChange = 0;
}
function release(bundle) {
  if (!bundle) return;
  for (const bitmap of new Set(Object.values(bundle.images))) bitmap.close();
}
function clearRegistrationDraft() {
  currentZipFiles=null;
  if(!duplicateDraft)return;
  duplicateDraft=null;
  $('duplicateNotice').hidden=true;
  $('zipAccessoryCreator').hidden=false;
  $('zipRegisterStatus').textContent=NO_REGISTRATION_DRAFT;
}
function resetPack() {
  endDress();
  editLoad?.abort();
  editLoad=null;
  endDrag();
  stopClock();
  cancelEquipmentRequest();
  registeredDemo=undefined;
  clearGalleryChoice();
  renderSavedEquipment();
  cancelIndependentRead();
  if (pack) release(pack);
  pack = null;
  $('mood').value='ready';
  hitContext=undefined;
  resetLayerPositions();
  frame = 0;
  paused = false;
  $('pause').setAttribute('aria-pressed','false');
  $('pause').textContent = '停止する';
  $('pause').disabled = true;
  $('clear').disabled = true;
  $('stage').dataset.hasPreview = 'false';
  $('stage').dataset.single = 'false';
  $('stage').dataset.paused = 'false';
  $('frameInfo').textContent = '未読込';
  ctx.clearRect(0,0,canvas.width,canvas.height);
  updateIndependentControls();
}
function setBusy(value) {
  busy = value;
  if (value) {
    endDress();
    cancelSavedList();
    cancelIndependentRead();
    cancelEquipmentRequest();
  }
  if (busy) endDrag();
  refreshPartControls();
  $('loadOwn').disabled = value;
  $('loadSample').disabled = value;
  $('loadGenerated').disabled = value;
  $('zipFile').disabled = value;
  $('zipFrames').disabled = value;
  for(const id of ['zipName',...zipLookFields,'zipHairColor','zipClothingColor'])
    $(id).disabled=value || Boolean(visualEdit);
  $('mood').disabled=value;
  for(const option of $('mood').options)
    option.disabled=Boolean(visualEdit && !pack?.images[option.value]);
  $('frames').disabled=registering || Boolean(visualEdit);
  $('zipEquipment').disabled=value;
  $('cancelVisualEdit').disabled=value;
  refreshEditPicker();
  refreshZipTraitStatus();
  for (const button of $('demoList').querySelectorAll('button')) {
    button.setAttribute('aria-disabled',String(value));
  }
  updateIndependentControls();
  if(!value && refreshWhenIdle) {
    refreshWhenIdle=false;
    void refreshGallery();
  }
  // Allow cancelling a slow decode or delayed sample request.
  $('clear').disabled = registering || Boolean(visualEdit) || (!value && !pack);
}
function setRegistering(value) {
  registering=value;
  for (const id of ['frames','fps',...keys.map(([,id])=>id),...generatedKeys.map(([,id])=>id)])
    $(id).disabled=value;
  $('pause').disabled=value || !pack;
  setBusy(value);
}
function layerBitmap(layer) {
  if (layer==='face') return pack?.images[$('mood').value] || pack?.images.ready;
  return pack?.images[layer];
}
function offsetBounds(layer) {
  const limit=layerOffsetLimit(layer,pack.width,pack.height);
  return {min:-limit,max:limit,initial:0};
}
function syncOffsetInputs(except) {
  const selected=layerOffsets[layerPicker.value];
  for (const axis of offsetAxes) {
    if (faceInputs[axis]!==except) faceInputs[axis].value=layerOffsets.face[axis];
    if (layerInputs[axis]!==except) layerInputs[axis].value=selected?.[axis]??0;
  }
}
function refreshPartControls() {
  const layer=layerPicker.value;
  const loaded=Boolean(layerBitmap(layer));
  const showOffsets=loaded && (layer!=='face' || Boolean(visualEdit));
  layerPicker.disabled=busy || !pack;
  for (const option of layerPicker.options) {
    option.disabled=option.value!=='accessory' && !layerBitmap(option.value);
  }
  $('layerOffsets').hidden=!showOffsets;
  $('resetLayerPosition').disabled=busy || !loaded;
  $('faceOffsets').hidden=Boolean(visualEdit);
  for (const axis of offsetAxes) {
    faceInputs[axis].disabled=busy || !pack || Boolean(visualEdit);
    const input=layerInputs[axis];
    input.disabled=busy || !showOffsets;
    if (loaded) {
      const {min,max}=offsetBounds(layer);
      input.min=min;
      input.max=max;
    }
  }
  syncOffsetInputs();
  updateDragAvailability();
}
function resetLayerPositions(savedOffsets) {
  for (const [layer,offset] of Object.entries(layerOffsets)) {
    const saved=savedOffsets?.[layer==='base'?'body':layer];
    offset.x=saved?.x??0;
    offset.y=saved?.y??0;
  }
  layerPicker.value='accessory';
  refreshPartControls();
}
function drawLayer(target, layer, frameIndex) {
  const bitmap=layerBitmap(layer);
  if (!bitmap) return;
  const {width,height}=pack;
  const {x,y}=layerOffsets[layer];
  target.drawImage(bitmap,frameIndex*width,0,width,height,x,y,width,height);
}
function drawCharacter(target,frameIndex,hop) {
  target.clearRect(0,0,pack.width,pack.height);
  if (hop) {
    target.save();
    target.translate(0,(hop.frame.foot-hop.anchor)*pack.width/96);
  }
  for (const layer of Object.keys(layerOffsets)) {
    if (hop && layer==='base') {
      const {width,height}=pack;
      const y=(height-width)/2+(hop.floor-hop.frame.foot)*width/96;
      target.drawImage(hop.frame.image,layerOffsets.base.x,y+layerOffsets.base.y,width,width);
    } else drawLayer(target,layer,frameIndex);
    if (target === ctx) drawIndependent(layer,frameIndex);
  }
  for (const id of equippedIds) {
    const overlay=accessoryOverlays.get(id);
    if (overlay?.bitmap) target.drawImage(overlay.bitmap,...overlayRect(pack.width,pack.height,overlay));
  }
  if (hop) target.restore();
}
function checkedOffset(input) {
  const value=Number(input.value);
  return Number.isFinite(value) ? Math.max(-24,Math.min(24,value)) : 0;
}
function drawIndependent(anchor,frameIndex) {
  if (!fitsIndependentParts()) return;
  for (const part of independentParts) {
    if (part.visible && part.anchor===anchor) {
      ctx.drawImage(part.bitmap,(part.frames===6?frameIndex:0)*pack.width,0,pack.width,pack.height,
        part.x,part.y,pack.width,pack.height);
    }
  }
}
// One local presentation per confirmed save. Nothing crosses a page boundary.
let dress;
function endDress() {
  if (!dress) return;
  dress.controller.abort();
  clearTimeout(dress.timer);
  const wasHopping=$('stage').dataset.dress==='hop';
  dress=undefined;
  delete $('stage').dataset.dress;
  if (wasHopping) startClock();
}

async function showDress(demo) {
  if (!gearScreen || document.hidden || demo!==registeredDemo) return;
  const stage=$('stage');
  const run={controller:new AbortController()};
  dress=run;
  const {signal}=run.controller;
  const still=()=>{
    clearTimeout(run.timer);
    run.controller.abort();
    stage.dataset.dress='sparkle';
    run.timer=setTimeout(endDress,600);
  };
  if (reduced.matches || paused) return still();
  run.timer=setTimeout(still,2000);
  let original,motion,registeredPose;
  try {
    const scene=await import('/v7/room-scene.js');
    if (signal.aborted) return;
    registeredPose=scene.registeredPose;
    const images=scene.roomImages(demo.id,null,signal);
    original=await images.original();
    motion=await images.motionFor(original);
  } catch {
    if (!signal.aborted) still();
    return;
  }
  if (signal.aborted) return;
  if (reduced.matches || paused) return still();
  clearTimeout(run.timer);
  stopClock();
  stage.dataset.dress='hop';
  // Play the room's four movement cells once at its normal seven fps.
  let step=0;
  function advance() {
    if (step===4 || reduced.matches || paused) return endDress();
    const pose=registeredPose({original,motion},'walk',(step + .5)/7,0);
    step++;
    drawCharacter(ctx,frame,{...pose,floor:original.foot});
    run.timer=setTimeout(advance,1000/7);
  }
  advance();
}

function paint() {
  if (!pack) return;
  drawCharacter(ctx,frame);
  $('frameInfo').textContent = String(frame+1) + ' / ' + String(pack.frames) +
    ' コマ｜' + String(pack.width) + ' × ' + String(pack.height) + ' px' +
    (reduced.matches ? '｜静止表示（動きを減らす設定）' : '');
}
function updateDragAvailability() {
  const editable=Boolean(pack && !busy);
  const accessory=layerPicker.value==='accessory';
  canvas.toggleAttribute('data-overlay-editable',editable && accessory && canAttachOverlays() &&
    equippedIds.some(id=>accessoryOverlays.get(id)?.bitmap));
  canvas.toggleAttribute('data-layer-editable',editable && !accessory && Boolean(layerBitmap(layerPicker.value)));
}
function pixelContext(width,height) {
  hitContext??=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
  hitContext.canvas.width=width;
  hitContext.canvas.height=height;
  return hitContext;
}
function hitLayer(layer,x,y) {
  const {width,height}=pack;
  const px=Math.floor(x), py=Math.floor(y);
  if (px<0 || py<0 || px>=width || py>=height) return null;
  const {x:dx,y:dy}=layerOffsets[layer];
  const sx=px-dx, sy=py-dy;
  if (sx<0 || sy<0 || sx>=width || sy>=height) return null;
  // Sample one pixel of the selected frame and layer, independent of overlap.
  const target=pixelContext(1,1);
  target.drawImage(layerBitmap(layer),frame*width+sx,sy,1,1,0,0,1,1);
  return target.getImageData(0,0,1,1).data[3]?{layer}:null;
}
function hitOverlay(x,y) {
  for (let index=equippedIds.length-1;index>=0;index--) {
    const overlay=accessoryOverlays.get(equippedIds[index]);
    if (!overlay?.bitmap) continue;
    const rect=overlayRect(pack.width,pack.height,overlay);
    const [left,top,width,height]=rect;
    const px=Math.floor(x-left), py=Math.floor(y-top);
    if (px<0 || py<0 || px>=width || py>=height) continue;
    // Read the alpha after resampling with the same settings as the portrait.
    const target=pixelContext(width,height);
    target.imageSmoothingQuality='high';
    target.drawImage(overlay.bitmap,0,0,width,height);
    if (target.getImageData(px,py,1,1).data[3]) return {overlay,rect};
  }
  return null;
}
function endDrag() {
  if (!drag) return;
  const {pointerId,attribute}=drag;
  drag=null;
  canvas.removeAttribute(attribute);
  if (canvas.hasPointerCapture(pointerId)) canvas.releasePointerCapture(pointerId);
}
function pointerPoint(event) {
  const bounds=canvas.getBoundingClientRect();
  if (!bounds.width || !bounds.height) return null;
  return canvasPoint(event,bounds,canvas.width,canvas.height);
}
function moveDrag(event) {
  if (drag?.pointerId!==event.pointerId) return;
  const point=pointerPoint(event);
  if (!point) return;
  const {layer,overlay,rect,startPoint,startX,startY}=drag;
  const dx=point[0]-startPoint[0], dy=point[1]-startPoint[1];
  if (layer) {
    const bounds=offsetBounds(layer);
    const x=overlayValue(startX+dx,bounds);
    const y=overlayValue(startY+dy,bounds);
    const offset=layerOffsets[layer];
    if (offset.x===x && offset.y===y) return;
    offset.x=x;
    offset.y=y;
    syncOffsetInputs();
    paint();
    return;
  }
  const [left,top,width,height]=rect;
  const x=overlayPosition(left+dx,canvas.width-width,left,startX);
  const y=overlayPosition(top+dy,canvas.height-height,top,startY);
  if (overlay.x===x && overlay.y===y) return;
  overlay.x=x;
  overlay.y=y;
  for (const input of overlay.adjustments) {
    if (input.dataset.overlay!=='scale') input.value=overlay[input.dataset.overlay];
  }
  paint();
}
canvas.addEventListener('pointerdown',event=>{
  if (!event.isPrimary || event.button!==0 || drag) return;
  const startPoint=pointerPoint(event);
  if (!startPoint) return;
  const layer=layerPicker.value;
  const hit=canvas.hasAttribute('data-layer-editable')?hitLayer(layer,...startPoint):
    canvas.hasAttribute('data-overlay-editable')?hitOverlay(...startPoint):null;
  if (!hit) return;
  const {x:startX,y:startY}=hit.overlay ?? layerOffsets[layer];
  const attribute=hit.layer?'data-layer-dragging':'data-overlay-dragging';
  canvas.setPointerCapture(event.pointerId);
  drag={...hit,pointerId:event.pointerId,startPoint,startX,startY,attribute};
  canvas.setAttribute(attribute,'');
  event.preventDefault();
});
canvas.addEventListener('pointermove',moveDrag);
canvas.addEventListener('pointerup',event=>{
  if (drag?.pointerId!==event.pointerId) return;
  moveDrag(event);
  endDrag();
});
for (const type of ['pointercancel','lostpointercapture']) {
  canvas.addEventListener(type,event=>{
    if (drag?.pointerId===event.pointerId) endDrag();
  });
}
function nextFrame(time) {
  handle = 0;
  if (!pack || paused || document.hidden || pack.frames===1) return;
  // A browser's emulated reduced-motion setting may update matches without
  // dispatching a MediaQueryList change event. Reset on the next frame too.
  if (reduced.matches) {
    frame = 0;
    paint();
    return;
  }
  const duration = 1000 / Number($('fps').value);
  if (!lastChange) lastChange=time;
  if (time-lastChange >= duration) {
    frame=(frame+Math.floor((time-lastChange)/duration))%pack.frames;
    lastChange=time;
    paint();
  }
  handle=requestAnimationFrame(nextFrame);
}
function startClock() {
  stopClock();
  if (!pack) return;
  if (reduced.matches) frame=0;
  paint();
  if (!paused && !reduced.matches && !document.hidden && pack.frames===6) {
    handle=requestAnimationFrame(nextFrame);
  }
}
function hasAlpha(bitmap) {
  // Reject fully opaque face/overlay images: they would cover the character.
  const check=document.createElement('canvas');
  check.width=2;check.height=2;
  const c=check.getContext('2d',{willReadFrequently:true});
  const w=bitmap.width-1,h=bitmap.height-1;
  for (const [x,y] of [[0,0],[w,0],[0,h],[w,h]]) {
    c.clearRect(0,0,2,2);
    c.drawImage(bitmap,x,y,1,1,0,0,1,1);
    if (c.getImageData(0,0,1,1).data[3] < 245) return true;
  }
  return false;
}
async function decodeFile(file, label, checkHeader) {
  if (!file) return null;
  if (file.type!=='image/png' && file.type!=='image/webp') {
    throw Error(label+'はPNGかWebPにしてください。');
  }
  if (!file.size || file.size>MAX_BYTES) {
    throw Error(label+'は5MB以下にしてください。');
  }
  if (checkHeader) await checkHeader(file);
  try {return await createImageBitmap(file);}
  catch {throw Error(label+'を画像として読み込めませんでした。');}
}
async function decodeSample(url,label) {
  const response=await fetch(url,{mode:'same-origin',cache:'no-store'});
  if (!response.ok) throw Error(label+'のデモ素材を取得できません。');
  const blob=await response.blob();
  if (blob.type!=='image/webp' || blob.size>MAX_BYTES) throw Error('デモ素材の形式またはサイズが不正です。');
  try {return await createImageBitmap(blob);}
  catch {throw Error(label+'のデモ素材を開けません。');}
}

function fitsIndependentParts() {
  return pack?.width===PART_WIDTH && pack.height===PART_HEIGHT;
}
function independentStatus(message, isError=false) {
  $('independentStatus').textContent=message;
  $('independentStatus').dataset.error=String(isError);
}
function equipmentDraft() {
  return independentParts.map(part=>({part_id:part.catalogId,image_sha256:part.imageSha256,
    layer_anchor:part.anchor,x:part.x,y:part.y,visible:part.visible}));
}

function updateTrialStatus() {
  const saved=registeredDemo?.savedParts;
  const draft=equipmentDraft();
  const same=Boolean(saved && saved.length===draft.length && draft.every((part,index)=>
    Object.keys(part).every(key=>part[key]===saved[index][key])));
  $('trialState').textContent=!pack ? '試着' : same && draft.length ? '試着 · 保存済みと同じ' :
    !draft.length && (!saved?.length || (gearScreen && !gearEdited)) ? '試着 · パーツなし' : '試着 · 未保存の変更';
  renderGearPage();
}

function equipmentEdited() {
  endDress();
  gearEdited=true;
  updateTrialStatus();
  const notice=$('equipmentStatus');
  if (notice.dataset.saved==='true') notice.textContent='';
}

function thumbnailKey(entry) {
  return entry.part_id+':'+entry.image_sha256;
}

function makePartThumbnail(bitmap, frames) {
  const source=document.createElement('canvas');
  source.width=PART_WIDTH;
  source.height=PART_HEIGHT;
  const ctx=source.getContext('2d');
  let left=source.width, right=-1, top=source.height, bottom=-1;
  for (let frame=0; frame<frames && right<0; frame++) {
    ctx.drawImage(bitmap,frame*source.width,0,source.width,source.height,0,0,source.width,source.height);
    const {data}=ctx.getImageData(0,0,source.width,source.height);
    for (let y=0; y<source.height; y++) {
      for (let x=0; x<source.width; x++) {
        if (!data[(y*source.width+x)*4+3]) continue;
        left=Math.min(left,x);
        right=Math.max(right,x);
        top=Math.min(top,y);
        bottom=Math.max(bottom,y);
      }
    }
  }
  const output=document.createElement('canvas');
  output.width=output.height=56;
  if (right<0) return output;
  const width=right-left+1, height=bottom-top+1;
  const scale=46/Math.max(width,height);
  output.getContext('2d').drawImage(source,left,top,width,height,
    (56-width*scale)/2,(56-height*scale)/2,width*scale,height*scale);
  return output;
}

function showPartThumbnail(target, thumbnail) {
  const image=document.createElement('canvas');
  image.width=image.height=56;
  image.setAttribute('aria-hidden','true');
  image.getContext('2d').drawImage(thumbnail,0,0);
  target.replaceChildren(image);
}

function rememberPartThumbnail(entry, thumbnail) {
  partThumbnails.set(thumbnailKey(entry),thumbnail);
  if (partThumbnails.size>40) partThumbnails.delete(partThumbnails.keys().next().value);
}

async function readPartThumbnail(entry, signal) {
  const known=partThumbnails.get(thumbnailKey(entry));
  if (known) return known;
  const bitmap=await decodeSavedPart(entry,signal);
  try {
    const thumbnail=makePartThumbnail(bitmap,6);
    rememberPartThumbnail(entry,thumbnail);
    return thumbnail;
  } finally {
    bitmap.close();
  }
}

function partLabel(entry) {
  const kind=entry.kind_id ?? savedPartButtons.find(({entry:saved})=>saved.part_id===entry.part_id)?.entry.kind_id;
  return kind?.split('.').at(-1) || anchorNames[entry.layer_anchor]+'のパーツ';
}

function partDetails(entry) {
  const details=document.createElement('details');
  const summary=document.createElement('summary');
  summary.textContent='パーツ情報';
  const ids=document.createElement('p');
  ids.className='hint';
  ids.textContent=[entry.kind_id,entry.part_id,entry.source_id].filter(Boolean).join(' ／ ');
  details.append(summary,ids);
  return details;
}

function clearGalleryChoice() {
  for (const choice of $('demoList').querySelectorAll('button')) choice.setAttribute('aria-pressed','false');
}

function renderSavedEquipment() {
  const list=$('equipmentAppliedList');
  const saved=registeredDemo?.savedParts;
  list.replaceChildren();
  $('equipmentCurrent').textContent=!registeredDemo ? 'キャラを選択' :
    registeredDemo.revision===null ? '保存状態を確認してください' :
    saved?.length ? (gearScreen?'保存済み · ':'適用中 · ')+saved.length+'件' : '保存済み装備なし';
  if (registeredDemo?.revision===null) return;
  for (const entry of saved ?? []) {
    const row=document.createElement('li');
    const thumbnail=partThumbnails.get(thumbnailKey(entry));
    const art=document.createElement('div');
    art.className='part-art';
    if (thumbnail) showPartThumbnail(art,thumbnail);
    else art.textContent='画像なし';
    const info=document.createElement('div');
    const name=document.createElement('strong');
    name.textContent=partLabel(entry);
    const state=document.createElement('p');
    state.className='hint';
    state.textContent=anchorNames[entry.layer_anchor]+'の上 · '+(entry.visible?'表示中':'非表示')+
      (entry.x || entry.y ? ' · X '+entry.x+' / Y '+entry.y : '');
    info.append(name,state,partDetails(entry));
    row.append(art,info);
    list.append(row);
  }
}

function updateIndependentControls() {
  const compatible=fitsIndependentParts();
  const full=independentParts.length>=MAX_INDEPENDENT_PARTS;
  $('independentFiles').disabled=busy || Boolean(independentLoad || equipmentRequest) || !compatible || full;
  $('loadSavedParts').disabled=Boolean(savedListLoad || independentLoad?.controller || equipmentRequest);
  const transient=independentParts.some(part=>!part.catalogId);
  const equipmentReady=registeredDemo && compatible && !busy && !equipmentRequest && !independentLoad && !savedListLoad;
  $('restoreEquipment').disabled=!equipmentReady;
  $('saveEquipment').disabled=!equipmentReady || transient || registeredDemo.revision===null;
  $('equipmentHint').textContent=!registeredDemo ? '登録済みキャラを選んでください。' :
    transient ? '保存する前に、ファイルから読み込んだ一時パーツを取り外してください。' :
    '保存先 · '+registeredDemo.name;
  updateTrialStatus();
  updateGearCharacters();
  for (const {button,entry} of savedPartButtons) {
    button.setAttribute('aria-disabled',String(!canEquipSavedPart(entry)));
  }
  $('cancelIndependent').hidden=!independentLoad || independentLoad.cancelled;
  const notice=compatible ? (full ? 'パーツを取り外すと、別の画像を追加できます。' :
    pack.frames===1 ? 'キャラが1コマのため、横6コマのパーツは最初のコマを表示します。' : '') :
    '1コマが192×208のキャラを読み込むと、独立パーツを表示できます。';
  $('independentAvailability').textContent=notice;
  $('independentAvailability').hidden=!notice;
}
function cancelIndependentRead() {
  if (!independentLoad || independentLoad.cancelled) return;
  independentLoad.cancelled=true;
  independentLoad.controller?.abort();
  independentStatus('独立パーツの読み込みを中止しました。');
  updateIndependentControls();
}
function clearIndependentParts() {
  gearEdited=false;
  cancelIndependentRead();
  for (const part of independentParts) part.bitmap.close();
  independentParts.length=0;
  $('independentList').replaceChildren();
  $('independentFiles').value='';
  independentStatus('');
  updateIndependentControls();
}

function canEquipSavedPart(entry) {
  return fitsIndependentParts() && !busy && !independentLoad && !savedListLoad && !equipmentRequest &&
    independentParts.length<MAX_INDEPENDENT_PARTS && !independentParts.some(part=>part.catalogId===entry.part_id);
}

async function savedPartResponse(url, mime, limit, signal, sha256) {
  const response=await fetch(url,{method:'GET',mode:'same-origin',cache:'no-store',redirect:'error',signal,
    ...(sha256 ? {headers:{'X-Creature-Part-Preview':'1'}} : {})});
  return boundedPartResponse(response,mime,limit,sha256);
}

async function boundedPartResponse(response,mime,limit,sha256) {
  const length=response.headers.get('content-length')??'';
  if (!response.ok || response.headers.get('content-type')?.split(';')[0]!==mime ||
      !/^\d+$/.test(length) || Number(length)<=0 || Number(length)>limit || !response.body ||
      (sha256 && response.headers.get('x-creature-part-sha256')!==sha256)) {
    await response.body?.cancel();
    throw Object.assign(Error('装備またはパーツの応答を確認できません。'),{status:response.status});
  }
  const bytes=new Uint8Array(Number(length));
  const reader=response.body.getReader();
  let offset=0;
  try {
    while (true) {
      const {value,done}=await reader.read();
      if (done) break;
      if (offset+value.length>bytes.length) throw Error('保存済みパーツの応答が大きすぎます。');
      bytes.set(value,offset);
      offset+=value.length;
    }
    if (offset!==bytes.length) throw Error('保存済みパーツの応答が途中で切れています。');
    return bytes;
  } finally {
    await reader.cancel().catch(()=>{});
  }
}

function cancelSavedList() {
  if (!savedListLoad) return;
  savedListLoad.abort();
  savedListLoad=undefined;
  savedPartButtons.length=0;
  $('savedPartsList').replaceChildren();
  $('savedPartsStatus').textContent='';
  updateIndependentControls();
}

async function showSavedParts() {
  if (savedListLoad || independentLoad?.controller || equipmentRequest) return;
  const controller=new AbortController();
  savedListLoad=controller;
  const timeout=setTimeout(()=>controller.abort(),75000);
  const notice=$('savedPartsStatus');
  const list=$('savedPartsList');
  notice.textContent='保存済みパーツを確認しています…';
  savedPartButtons.length=0;
  list.replaceChildren();
  updateIndependentControls();
  try {
    const bytes=await savedPartResponse(SAVED_PARTS_API,'application/json',16384,controller.signal);
    const {parts}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
    if (savedListLoad!==controller || controller.signal.aborted) return;
    if (!Array.isArray(parts) || parts.length>32) throw Error('Invalid part list');
    const fragment=document.createDocumentFragment();
    const seen=new Set();
    const buttons=[];
    for (const entry of parts) {
      if (typeof entry?.part_id!=='string' || entry.part_id.length!==35 || !/^pt_[0-9a-f]{32}$/.test(entry.part_id) ||
          seen.has(entry.part_id) || !['base','outfit','face','hair'].includes(entry.layer_anchor) ||
          typeof entry.kind_id!=='string' || entry.kind_id.length>64 || !/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/.test(entry.kind_id) ||
          typeof entry.source_id!=='string' || entry.source_id.length!==35 || !/^cp_[0-9a-f]{32}$/.test(entry.source_id) ||
          typeof entry.image_sha256!=='string' || entry.image_sha256.length!==64 || !/^[0-9a-f]{64}$/.test(entry.image_sha256)) {
        throw Error('Invalid part metadata');
      }
      seen.add(entry.part_id);
      const row=document.createElement('li');
      row.dataset.partId=entry.part_id;
      const art=document.createElement('div');
      art.className='part-art';
      art.textContent='読込中';
      const title=document.createElement('strong');
      title.textContent=partLabel(entry);
      const layer=document.createElement('p');
      layer.className='hint';
      layer.textContent=anchorNames[entry.layer_anchor]+'の上';
      const button=document.createElement('button');
      button.type='button';
      button.textContent='試着する';
      button.setAttribute('aria-label',title.textContent+'を試着する');
      button.setAttribute('aria-disabled','true');
      button.addEventListener('click',()=>void equipSavedPart(entry));
      row.append(art,title,layer,button,partDetails(entry));
      fragment.append(row);
      buttons.push({button,entry,art});
    }
    savedPartButtons.push(...buttons);
    list.append(fragment);
    for (const {entry,art} of buttons) {
      if (controller.signal.aborted) {
        art.textContent='画像なし';
        continue;
      }
      try {
        const thumbnail=await readPartThumbnail(entry,controller.signal);
        if (savedListLoad!==controller) return;
        showPartThumbnail(art,thumbnail);
      } catch {
        if (savedListLoad!==controller) return;
        art.textContent='画像なし';
      }
    }
    renderSavedEquipment();
    notice.textContent=parts.length ? parts.length+'件のパーツ' : 'カタログにパーツがありません。';
  } catch {
    if (savedListLoad===controller) notice.textContent='保存済みパーツを確認できませんでした。';
  } finally {
    clearTimeout(timeout);
    if (savedListLoad===controller) {
      savedListLoad=undefined;
      updateIndependentControls();
    }
  }
}

async function equipSavedPart(entry) {
  if (!canEquipSavedPart(entry)) return;
  const load={cancelled:false,controller:new AbortController()};
  independentLoad=load;
  const timeout=setTimeout(()=>load.controller.abort(),9000);
  updateIndependentControls();
  independentStatus('選んだ保存済みパーツを読み込んでいます…');
  let bitmap;
  try {
    bitmap=await decodeSavedPart(entry,load.controller.signal);
    if (load.cancelled) return;
    addIndependentPart(bitmap,6,partLabel(entry),entry);
    bitmap=undefined;
    paint();
    equipmentEdited();
    independentStatus(partLabel(entry)+'を試着しました。');
  } catch {
    if (!load.cancelled) independentStatus('保存済みパーツを表示できませんでした。一覧を確認し直してください。',true);
  } finally {
    bitmap?.close();
    clearTimeout(timeout);
    finishIndependentRead();
  }
}

async function decodeSavedPart(entry,signal) {
  const bytes=await savedPartResponse(SAVED_PARTS_API+'/'+entry.part_id+'/part.png',
    'image/png',MAX_SAVED_PNG,signal,entry.image_sha256);
  if (signal.aborted) throw Error('Part request cancelled');
  const {width,height,frames}=independentImageSize(bytes.buffer,'image/png');
  if (frames!==6) throw Error('Invalid saved part dimensions');
  const bitmap=await createImageBitmap(new Blob([bytes],{type:'image/png'}));
  try {
    if (signal.aborted || bitmap.width!==width || bitmap.height!==height) throw Error('Invalid saved bitmap');
    checkIndependentAlpha(bitmap,frames);
    return bitmap;
  } catch(error) {
    bitmap.close();
    throw error;
  }
}

function cancelEquipmentRequest() {
  equipmentRequest?.abort();
  equipmentRequest=undefined;
  $('equipmentStatus').textContent='';
}

function parseEquipment(bytes, id) {
  const {schema,character_id,revision,parts}=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));
  if (schema!==1 || character_id!==id || !Number.isSafeInteger(revision) || revision<0 ||
      !Array.isArray(parts) || parts.length>MAX_INDEPENDENT_PARTS || (revision===0 && parts.length)) {
    throw Error('Invalid equipment response');
  }
  const ids=new Set();
  for (const part of parts) {
    if (typeof part?.part_id!=='string' || part.part_id.length!==35 || !/^pt_[0-9a-f]{32}$/.test(part.part_id) ||
        ids.has(part.part_id) || !['base','outfit','face','hair'].includes(part.layer_anchor) || typeof part.visible!=='boolean' ||
        ![part.x,part.y].every(n=>Number.isInteger(n) && Math.abs(n)<=24) ||
        typeof part.image_sha256!=='string' || part.image_sha256.length!==64 || !/^[0-9a-f]{64}$/.test(part.image_sha256)) {
      throw Error('Invalid equipment part');
    }
    ids.add(part.part_id);
  }
  return {revision,parts};
}

async function equipmentAction(action) {
  const demo=registeredDemo;
  if (!demo || !fitsIndependentParts() || equipmentRequest || independentLoad || savedListLoad ||
      (action!=='revision' && busy)) return;
  if (action!=='revision') endDress();
  if (action==='save' && (demo.revision===null || independentParts.some(part=>!part.catalogId))) return;
  const controller=new AbortController();
  equipmentRequest=controller;
  const {signal}=controller;
  const timeout=setTimeout(()=>controller.abort(),action==='save'?18000:75000);
  const notice=$('equipmentStatus');
  const current=()=>equipmentRequest===controller && registeredDemo===demo;
  const staged=[];
  const url=EQUIPMENT_API+'/'+demo.id;
  updateIndependentControls();
  notice.dataset.error='false';
  notice.dataset.saved='false';
  notice.textContent=action==='save'?'装備を保存しています…':'保存済み装備を確認しています…';
  try {
    let bytes;
    if (action==='save') {
      const parts=equipmentDraft();
      const response=await fetch(url,{method:'POST',mode:'same-origin',cache:'no-store',redirect:'error',signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({expected_revision:demo.revision,parts})});
      bytes=await boundedPartResponse(response,'application/json',4096);
    } else {
      bytes=await savedPartResponse(url,'application/json',4096,signal);
    }
    if (!current()) return;
    if (signal.aborted) throw Error('Equipment request timed out');
    const record=parseEquipment(bytes,demo.id);
    if (action==='save' && record.revision!==demo.revision+1) throw Error('Invalid saved revision');
    if (action==='restore') {
      for (const part of record.parts) {
        const bitmap=await decodeSavedPart(part,signal);
        staged.push({part,bitmap});
        if (!current()) return;
        if (signal.aborted) throw Error('Equipment restore timed out');
      }
      clearIndependentParts();
      for (const item of staged) {
        const label=partLabel(item.part);
        addIndependentPart(item.bitmap,6,label,item.part);
        item.bitmap=undefined;
      }
      paint();
    }
    demo.revision=record.revision;
    demo.savedParts=record.parts;
    if (action==='save') gearEdited=false;
    notice.dataset.saved=String(action==='save');
    notice.textContent=action==='save'?'装備を保存しました。' :
      action==='restore'?'保存済み装備を試着に戻しました。':'';
    renderSavedEquipment();
    if (action==='save') void showDress(demo);
    if (action==='revision') {
      for (const entry of record.parts) {
        try {
          await readPartThumbnail(entry,signal);
        } catch {
          // The saved settings are still authoritative when a thumbnail is unavailable.
        }
        if (!current() || signal.aborted) break;
      }
      if (current()) renderSavedEquipment();
    }
  } catch(error) {
    if (current()) {
      if (action==='save') demo.revision=null;
      renderSavedEquipment();
      notice.dataset.error='true';
      notice.textContent=error?.status===409 ? '別の操作で装備設定が更新されました。復元してから再度編集してください。' :
        action==='save'?'保存結果を確認できませんでした。復元して設定を確認してください。':'装備設定を確認または復元できませんでした。';
    }
  } finally {
    for (const {bitmap} of staged) bitmap?.close();
    clearTimeout(timeout);
    if (current()) {
      equipmentRequest=undefined;
      updateIndependentControls();
    }
  }
}

// Inspect the encoded dimensions before decoding to bound decoded memory.
// Only a single PNG or WebP image (one cell or a horizontal atlas) is accepted.
function independentImageSize(buffer, mime) {
  const bytes=new Uint8Array(buffer);
  const view=new DataView(buffer);
  const tag=offset=>String.fromCharCode(...bytes.subarray(offset,offset+4));
  const badImage=()=>Error('正常な透過PNGまたはWebPを選んでください。');
  const animated=()=>Error('アニメーション画像は使えません。静止画か横6コマの画像を選んでください。');
  let width,height;
  if (bytes.length>=33 && (!mime || mime==='image/png') &&
      view.getUint32(0)===0x89504e47 && view.getUint32(4)===0x0d0a1a0a &&
      view.getUint32(8)===13 && tag(12)==='IHDR') {
    width=view.getUint32(16);height=view.getUint32(20);
    let hasData=false, complete=false;
    for (let offset=33;offset+12<=bytes.length;) {
      const size=view.getUint32(offset), type=tag(offset+4);
      offset+=12+size;
      if (offset>bytes.length) throw badImage();
      if (type==='acTL') throw animated();
      if (type==='IDAT') hasData=true;
      if (type==='IEND') {complete=size===0 && offset===bytes.length;break;}
    }
    if (!hasData || !complete) throw badImage();
  } else if (bytes.length>=25 && (!mime || mime==='image/webp') &&
             tag(0)==='RIFF' && tag(8)==='WEBP' && view.getUint32(4,true)+8===bytes.length) {
    const chunk=tag(12), size=view.getUint32(16,true);
    if (20+size>bytes.length) throw badImage();
    if (chunk==='VP8X' && size===10) {
      if (bytes[20]&2) throw animated();
      width=1+view.getUint16(24,true)+bytes[26]*65536;
      height=1+view.getUint16(27,true)+bytes[29]*65536;
    } else if (chunk==='VP8L' && size>=5 && bytes[20]===47) {
      const bits=view.getUint32(21,true);
      width=1+(bits&0x3fff);height=1+((bits>>>14)&0x3fff);
    } else if (chunk==='VP8 ') {
      throw Error('透明背景のあるWebPを選んでください。');
    } else throw badImage();
  } else throw badImage();
  if (height!==PART_HEIGHT || (width!==PART_WIDTH && width!==PART_WIDTH*6)) {
    throw Error('サイズは192×208か、横6コマの1152×208にしてください。');
  }
  return {width,height,frames:width/PART_WIDTH};
}
function checkIndependentAlpha(bitmap, frames) {
  const sample=document.createElement('canvas');
  sample.width=PART_WIDTH;sample.height=PART_HEIGHT;
  const check=sample.getContext('2d',{willReadFrequently:true});
  let visible=false;
  for (let i=0;i<frames;i++) {
    check.clearRect(0,0,PART_WIDTH,PART_HEIGHT);
    check.drawImage(bitmap,i*PART_WIDTH,0,PART_WIDTH,PART_HEIGHT,0,0,PART_WIDTH,PART_HEIGHT);
    const pixels=check.getImageData(0,0,PART_WIDTH,PART_HEIGHT).data;
    let transparent=false;
    for (let j=3;j<pixels.length;j+=4) {
      transparent ||= pixels[j]===0;
      visible ||= pixels[j]>0;
      if (transparent && visible) break;
    }
    if (!transparent) throw Error('各コマに透明な背景が必要です。');
  }
  if (!visible) throw Error('画像に表示できるパーツがありません。');
}
function addIndependentPart(bitmap, frames, name, entry) {
  const row=$('independentRow').content.firstElementChild.cloneNode(true);
  row.querySelector('legend').textContent=name;
  const known=entry && partThumbnails.get(thumbnailKey(entry));
  const thumbnail=known ?? makePartThumbnail(bitmap,frames);
  if (entry && !known) rememberPartThumbnail(entry,thumbnail);
  showPartThumbnail(row.querySelector('.trial-part-art'),thumbnail);
  const part={bitmap,frames,visible:entry?.visible??true,anchor:entry?.layer_anchor??'hair',catalogId:entry?.part_id,
    imageSha256:entry?.image_sha256,x:entry?.x??0,y:entry?.y??0};
  const visible=row.querySelector('[name=visible]');
  const anchor=row.querySelector('[name=anchor]');
  anchor.value=part.anchor;
  visible.checked=part.visible;
  visible.addEventListener('change',()=>{part.visible=visible.checked;equipmentEdited();paint();});
  anchor.addEventListener('change',()=>{part.anchor=anchor.value;equipmentEdited();paint();});
  for (const axis of ['x','y']) {
    const input=row.querySelector('[name='+axis+']');
    input.value=String(part[axis]);
    input.addEventListener('input',()=>{part[axis]=Math.trunc(checkedOffset(input));equipmentEdited();paint();});
    input.addEventListener('change',()=>{input.value=String(part[axis]);});
  }
  const remove=row.querySelector('button');
  remove.setAttribute('aria-label',name+'を取り外す');
  remove.addEventListener('click',()=>{
    const neighbor=row.nextElementSibling || row.previousElementSibling;
    independentParts.splice(independentParts.indexOf(part),1);
    bitmap.close();
    row.remove();
    equipmentEdited();
    independentStatus(name+'を取り外しました。');
    updateIndependentControls();
    const origin=savedPartButtons.find(item=>item.entry.part_id===part.catalogId)?.button;
    const fallback=origin ?? ($('independentFiles').disabled ? $('independentTitle') : $('independentFiles'));
    if (!gearScreen || $('gearDetails').open) (neighbor?.querySelector('button') || fallback).focus({preventScroll:true});
    paint();
  });
  independentParts.push(part);
  $('independentList').append(row);
}
function finishIndependentRead() {
  independentLoad=undefined;
  const wasFocused=document.activeElement===$('cancelIndependent');
  updateIndependentControls();
  if (wasFocused) ($('independentFiles').disabled ? $('independentTitle') : $('independentFiles')).focus();
}
async function loadIndependentParts(files) {
  const load={cancelled:false};
  independentLoad=load;
  updateIndependentControls();
  independentStatus('独立パーツを読み込んでいます…');
  const errors=[];
  let added=0;
  try {
    for (const file of files) {
      let bitmap;
      try {
        if (!file.size || file.size>MAX_BYTES) throw Error('画像は1枚5MB以下にしてください。');
        const buffer=await file.arrayBuffer();
        if (load.cancelled) return;
        const {width,height,frames}=independentImageSize(buffer,file.type);
        try {bitmap=await createImageBitmap(file);}
        catch {throw Error('画像として読み込めませんでした。');}
        if (load.cancelled) return;
        if (bitmap.width!==width || bitmap.height!==height) throw Error('画像の寸法が一致しません。');
        checkIndependentAlpha(bitmap,frames);
        addIndependentPart(bitmap,frames,file.name);
        bitmap=undefined;
        added++;
        paint();
      } catch (error) {
        if (load.cancelled) return;
        errors.push(file.name+'：'+error.message);
      } finally {
        bitmap?.close();
      }
    }
    independentStatus([added ? added+'個のパーツを追加しました。' : '',...errors].join(' '),errors.length>0);
  } finally {
    finishIndependentRead();
  }
}

function inspect(images, frames) {
  const body=images.base,ready=images.ready;
  if (!body || !ready) throw Error('体と通常の顔の2枚は必須です。');
  if (![1,6].includes(frames)) throw Error('1コマか6コマを選んでください。');
  if (body.width%frames!==0) {
    throw Error('体画像の横幅（'+body.width+'px）は、選んだ'+frames+'コマで割り切れません。');
  }
  const width=body.width/frames,height=body.height;
  if (width<32 || height<32 || width>MAX_FRAME_SIDE || height>MAX_FRAME_SIDE) {
    throw Error(frames+'コマ設定では、1コマが'+width+' × '+height+' pxになります。縦横とも32〜1024pxにしてください。');
  }
  for (const [name,bitmap] of Object.entries(images)) {
    if (bitmap.width!==body.width || bitmap.height!==body.height) {
      throw Error(name+'のキャンバス寸法が体と違います。同じ寸法でPNGを書き出してください。');
    }
    if (name!=='base' && !hasAlpha(bitmap)) {
      throw Error(name+'には透明背景が必要です。完成絵をそのまま重ねると二重に見えます。');
    }
  }
  return {images,frames,width,height};
}
async function loadPack(isSample) {
  if (busy || visualEdit) return;
  clearDemoStatus();
  clearRegistrationDraft();
  clearZipEquipment();
  $('registerZip').disabled = true;
  const myEpoch=++epoch;
  const temp={};
  setBusy(true);
  status(isSample?'デモのPNGパーツを読み込んでいます…':'選んだPNGをブラウザ内で確認しています…');
  try {
    const frames=isSample?6:Number($('frames').value);
    for (const [key,input] of keys) {
      const file=$(input).files?.[0];
      if (isSample && sampleUrls[key]) {
        temp[key]=await decodeSample(sampleUrls[key],key);
      } else if (!isSample && file) {
        temp[key]=await decodeFile(file,key);
      }
      if (epoch!==myEpoch) return;
    }
    // Transfer bitmaps to a separate object before releasing temporary references.
    const next=inspect({...temp},frames);
    if (epoch!==myEpoch) return;
    displayLoaded(next,frames);
    for (const key of Object.keys(temp)) delete temp[key]; // ownership transferred to pack
    status(isSample ?
      'デモを読み込みました。表情と動きの切替を試してください。' :
      'PNGを読み込みました。画像はこのブラウザ内のみで使用し、保存していません。');
  } catch (error) {
    if (epoch===myEpoch) status(error.message || '画像を読み込めません。',true);
  } finally {
    release({images:temp});
    if (epoch===myEpoch) setBusy(false);
  }
}

// Generated six-frame (3 columns x 2 rows) sheet import. The four sources
// never leave this browser. Coordinates tuned to this original lavender chibi;
// this is NOT an automatic Live2D/face-part extractor.
const generatedKeys = [
  ['base','generatedBase'],['ready','generatedReady'],
  ['happy','generatedHappy'],['cautious','generatedCautious'],
];
const GRID_COLUMNS=3, GRID_ROWS=2, TARGET_CELL=256;
function generatedSheetGeometry(bitmap) {
  if (bitmap.width % GRID_COLUMNS || bitmap.height % GRID_ROWS ||
      bitmap.width / GRID_COLUMNS !== bitmap.height / GRID_ROWS) {
    throw Error('画像生成の素材は3列×2行で、各コマが正方形の画像にしてください。');
  }
  const side=bitmap.width / GRID_COLUMNS;
  if (side<64 || side>1024) throw Error('元の1コマは64〜1024pxにしてください。');
  return side;
}
async function normalizeGenerated(bitmap, layer, side) {
  const strip=document.createElement('canvas');
  strip.width=TARGET_CELL*6;strip.height=TARGET_CELL;
  const c=strip.getContext('2d',{alpha:true,willReadFrequently:true});
  c.imageSmoothingEnabled=true;c.imageSmoothingQuality='high';
  for (let i=0;i<6;i++) {
    const x=(i%GRID_COLUMNS)*side;
    const y=Math.floor(i/GRID_COLUMNS)*side;
    if (layer==='base') {
      c.drawImage(bitmap,x,y,side,side,i*TARGET_CELL,0,TARGET_CELL,TARGET_CELL);
    } else {
      // Original face panels are wider than the blank face in the body sheet.
      // 169,75,174 are original 512px-cell alignment coordinates, kept proportional.
      const destX=i*TARGET_CELL+(169/512)*TARGET_CELL;
      const destY=(75/512)*TARGET_CELL;
      const length=(174/512)*TARGET_CELL;
      c.drawImage(bitmap,x,y,side,side,destX,destY,length,length);
    }
  }
  // Suppress near-transparent generation haze without erasing the foreground.
  const pixels=c.getImageData(0,0,strip.width,strip.height);
  for(let i=3;i<pixels.data.length;i+=4){
    const a=pixels.data[i];
    pixels.data[i]=Math.max(0,Math.min(255,Math.round((a-14)*255/170)));
  }
  c.putImageData(pixels,0,0);
  return await createImageBitmap(strip);
}
function displayLoaded(next,frames,offsets,demo){
  endDress();
  if (registeredDemo || demo) clearIndependentParts();
  registeredDemo=demo ? {id:demo.generated_id,name:demo.name,revision:null} : undefined;
  if (!demo) clearGalleryChoice();
  renderSavedEquipment();
  if(pack)release(pack);
  pack=next;
  $('frames').value=String(frames);
  canvas.width=next.width;canvas.height=next.height;
  ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
  frame=0;paused=false;
  $('pause').disabled=false;
  $('pause').setAttribute('aria-pressed','false');
  $('pause').textContent='停止する';
  $('clear').disabled=false;
  $('stage').dataset.hasPreview='true';
  $('stage').dataset.single=String(frames===1);
  $('stage').dataset.paused='false';
  updateIndependentControls();
  resetLayerPositions(offsets);
  startClock();
}
async function loadGeneratedSheets(){
  if(busy||visualEdit)return;
  clearDemoStatus();
  clearRegistrationDraft();
  clearZipEquipment();
  $('registerZip').disabled=true;
  const myEpoch=++epoch;
  const raw={};const transformed={};
  setBusy(true);
  status('3列×2行の生成画像から、体と顔の6コマを組み立てています…');
  try{
    for(const [name,id] of generatedKeys){
      const file=$(id).files?.[0];
      if(file)raw[name]=await decodeFile(file,name);
      if(myEpoch!==epoch)return;
    }
    if(!raw.base||!raw.ready){
      throw Error('生成画像の「顔なしの体」と「通常の顔」の両方を選んでください。');
    }
    const side=generatedSheetGeometry(raw.base);
    for(const [name,image] of Object.entries(raw)){
      if(image.width!==raw.base.width||image.height!==raw.base.height){
        throw Error(name+'の画像サイズが体と違います。4枚を同じ3×2シートで作ってください。');
      }
      if(name!=='base'&&!hasAlpha(image)){
        throw Error(name+'の顔画像は透明背景が必要です。');
      }
      transformed[name]=await normalizeGenerated(image,name,side);
      if(myEpoch!==epoch)return;
    }
    const next=inspect({...transformed},6);
    if(myEpoch!==epoch)return;
    displayLoaded(next,6);
    for(const name of Object.keys(transformed))delete transformed[name];
    status('生成したキャラの6コマを合成しました。表情切替とまばたきを確認できます。位置にズレがあれば顔のX・Yで調整してください。');
  }catch(error){
    if(myEpoch===epoch)status(error.message||'生成画像を開けませんでした。',true);
  }finally{
    release({images:raw});
    release({images:transformed});
    if(myEpoch===epoch)setBusy(false);
  }
}
$('loadGenerated').addEventListener('click',loadGeneratedSheets);

function demoStatus(message) {
  $('demoStatus').textContent=message;
  if (gearScreen) $('gearCharacterStatus').textContent=
    message===registeredDemo?.name+'を表示中' ? '' : message;
}
function clearDemoStatus() {
  if(!$('demoList').hidden) demoStatus('');
}

// The gallery uses only same-origin GETs. Each response is local generated
// material, and image requests begin only after an explicit selection.
function fetchDemo(url,signal) {
  return fetch(url,{mode:'same-origin',method:'GET',cache:'no-store',redirect:'error',signal});
}

async function refreshGallery() {
  if(busy) return;
  galleryRequest?.abort();
  const list=$('demoList');
  const request=new AbortController();
  galleryRequest=request;
  const timeout=setTimeout(()=>request.abort(),8000);
  try {
    const response=await fetchDemo(DEMOS_API,request.signal);
    if(!response.ok) throw Error('Catalog unavailable');
    const entries=await response.json();
    if(request!==galleryRequest || busy) return;
    if(!Array.isArray(entries) || entries.length>32) throw Error('Invalid catalog');
    const cards=document.createDocumentFragment();
    const seen=new Set();
    for(const item of entries) {
      if(typeof item?.name!=='string' || typeof item.generated_id!=='string' ||
          item.generated_id.length!==35 || !/^cp_[0-9a-f]{32}$/.test(item.generated_id) ||
          !['original-template','user-png'].includes(item.engine) || seen.has(item.generated_id)) continue;
      seen.add(item.generated_id);
      const card=document.createElement('li');
      const name=document.createElement('strong');
      name.textContent=item.name;
      const engine=document.createElement('small');
      engine.textContent=item.engine==='user-png' ? '登録したPNGキャラ' : '図形で作ったデモ';
      const button=document.createElement('button');
      button.type='button';
      button.textContent='このキャラで試す';
      button.setAttribute('aria-label',button.textContent+' · '+item.name);
      button.setAttribute('aria-disabled',String(busy));
      button.setAttribute('aria-pressed',String(registeredDemo?.id===item.generated_id));
      button.addEventListener('click',()=>void loadRegisteredDemo(item,button));
      card.dataset.characterId=item.generated_id;
      card.append(name,engine,button);
      cards.append(card);
    }
    list.replaceChildren(cards);
    updateGearCharacters();
    list.hidden=!list.children.length;
    demoStatus(list.hidden?'登録されたデモはありません。':'');
  } catch {
    if(request===galleryRequest && !busy) {
      list.replaceChildren();
      updateGearCharacters();
      list.hidden=true;
      demoStatus('登録デモを確認できません。ZIPやPNGでも試せます。');
    }
  } finally {
    clearTimeout(timeout);
    if(request===galleryRequest) {
      galleryRequest=undefined;
      // Initial discovery can finish during a manual load before any cards exist.
      if(busy && list.hidden) refreshWhenIdle=true;
    }
  }
}

async function loadRegisteredDemo(item,button) {
  if(busy || visualEdit) return;
  clearRegistrationDraft();
  clearZipEquipment();
  const myEpoch=++epoch;
  const controller=new AbortController();
  demoLoad={controller,button};
  const timeout=setTimeout(()=>controller.abort(),8000);
  const temp={};
  setBusy(true);
  $('cancelDemo').hidden=false;
  updateGearCharacters();
  demoStatus('「'+item.name+'」のパーツを読み込んでいます…');
  try {
    for(const [key,part] of Object.entries(DEMO_PARTS)) {
      const response=await fetchDemo(DEMOS_API+'/'+item.generated_id+'/'+part+'.png',controller.signal);
      if(!response.ok) throw Error('Part unavailable');
      const blob=await response.blob();
      if(blob.type!=='image/png' || !blob.size || blob.size>MAX_DEMO_BYTES) throw Error('Invalid atlas');
      if(myEpoch!==epoch) return;
      temp[key]=await decodeFile(blob,part);
      if(myEpoch!==epoch) return;
      if(controller.signal.aborted || temp[key].width!==1152 || temp[key].height!==208) {
        throw Error('Invalid atlas');
      }
    }
    const next=inspect({...temp},6);
    displayLoaded(next,6,undefined,item);
    for (const choice of $('demoList').querySelectorAll('button')) {
      choice.setAttribute('aria-pressed',String(choice===button));
    }
    for(const key of Object.keys(temp)) delete temp[key];
    void equipmentAction('revision');
    demoStatus(item.name+'を表示中');
    status('登録済みキャラの6コマを表示しています。');
  } catch {
    if(myEpoch===epoch) demoStatus('デモを読み込めませんでした。ZIPやPNGでも試せます。');
  } finally {
    clearTimeout(timeout);
    release({images:temp});
    if(myEpoch===epoch) {
      finishDemoLoad();
      setBusy(false);
    }
  }
}

function finishDemoLoad() {
  if(!demoLoad) return;
  const cancel=$('cancelDemo');
  if(document.activeElement===cancel && demoLoad.button.isConnected) demoLoad.button.focus({preventScroll:true});
  demoLoad.controller.abort();
  demoLoad=undefined;
  cancel.hidden=true;
}

$('cancelDemo').addEventListener('click',()=>{
  ++epoch;
  finishDemoLoad();
  setBusy(false);
  demoStatus('デモの読み込みを中止しました。');
});
void refreshGallery();
window.addEventListener('pageshow',event=>{
  if(event.persisted) void refreshGallery();
});

// The ZIP is unpacked in this browser. Its optional manifest supplies declared
// appearance metadata; a visual AI classifier is NOT run.
function accessoryLabel({name,method}) {
  return name+'（'+methodLabels[method]+'）';
}
function overlayStatus(overlay,message,isError=false) {
  overlay.feedback.textContent=message;
  overlay.feedback.dataset.error=String(isError);
  overlay.remove.disabled=!overlay.bitmap && !overlay.pending;
  for (const input of overlay.adjustments) input.disabled=!overlay.bitmap;
}
function releaseOverlay(overlay) {
  if (drag?.overlay===overlay) endDrag();
  overlay.pending=null;
  overlay.bitmap?.close();
  overlay.bitmap=null;
  overlay.file=null;
  updateDragAvailability();
}
async function loadOverlay(id,overlay,file) {
  if (!file || busy || !canAttachOverlays() || accessoryOverlays.get(id)!==overlay) return;
  const request=Symbol();
  const chosenEpoch=epoch;
  overlay.pending=request;
  const isCurrent=()=>epoch===chosenEpoch && canAttachOverlays() && !busy &&
    accessoryOverlays.get(id)===overlay && overlay.pending===request;
  overlayStatus(overlay,'重ね絵を確認しています…');
  refreshZipTraitStatus();
  let bitmap;
  try {
    bitmap=await decodeFile(file,'重ね絵',async source=>{
      const buffer=await source.arrayBuffer();
      if (!isCurrent()) throw Error();
      checkOverlayHeader(buffer,source.type);
    });
    if (!isCurrent()) return;
    if (!bitmap.width || !bitmap.height || bitmap.width>OVERLAY_MAX_SIDE || bitmap.height>OVERLAY_MAX_SIDE)
      throw Error('重ね絵の縦横は1〜1024pxにしてください。');
    const check=document.createElement('canvas');
    check.width=bitmap.width;check.height=bitmap.height;
    const target=check.getContext('2d',{willReadFrequently:true});
    target.drawImage(bitmap,0,0);
    if (!hasOverlayAlpha(target.getImageData(0,0,check.width,check.height).data))
      throw Error('透明な背景が画像の1割以上あり、絵が描かれている素材を選んでください。');
    if (drag?.overlay===overlay) endDrag();
    overlay.bitmap?.close();
    overlay.bitmap=bitmap;
    overlay.file=file;
    bitmap=null;
    overlayStatus(overlay,'表示中：'+file.name);
    updateDragAvailability();
    paint();
  } catch (error) {
    if (isCurrent()) {
      overlayStatus(overlay,(error.message||'重ね絵を読み込めませんでした。')+
        (overlay.bitmap?' 以前の重ね絵を表示しています。':' 分析装備は有効です。'),true);
    }
  } finally {
    bitmap?.close();
    if (isCurrent()) {
      overlay.pending=null;
      overlay.remove.disabled=!overlay.bitmap;
      refreshZipTraitStatus();
    }
  }
}
function createOverlayRow(id) {
  const row=$('zipOverlayRow').content.firstElementChild.cloneNode(true);
  const file=row.querySelector('input[type=file]');
  const remove=row.querySelector('[data-action=remove-overlay]');
  const unequip=row.querySelector('[data-action=unequip]');
  const adjustments=row.querySelectorAll('[data-overlay]');
  const overlay={row,feedback:row.querySelector('[role=status]'),remove,adjustments,
    bitmap:null,file:null,pending:null};
  for (const input of adjustments) {
    const key=input.dataset.overlay;
    const bounds=key==='scale'?OVERLAY_SCALE:OVERLAY_POSITION;
    input.min=bounds.min;
    input.max=bounds.max;
    overlay[key]=bounds.initial;
    input.value=overlay[key];
    input.addEventListener('input',()=>{
      if (busy || !canAttachOverlays() || !overlay.bitmap) return;
      if (drag?.overlay===overlay) endDrag();
      overlay[key]=overlayValue(input.valueAsNumber,bounds);
      paint();
    });
    input.addEventListener('change',()=>{input.value=overlay[key];});
  }
  file.setAttribute('aria-describedby','zipOverlayHelp');
  file.addEventListener('change',()=>{
    const selected=file.files?.[0];
    file.value='';
    void loadOverlay(id,overlay,selected);
  });
  remove.addEventListener('click',()=>{
    if (busy || !canAttachOverlays() || accessoryOverlays.get(id)!==overlay) return;
    releaseOverlay(overlay);
    overlayStatus(overlay,'重ね絵を外しました。分析装備は有効です。');
    refreshZipTraitStatus();
    paint();
    file.focus();
  });
  unequip.addEventListener('click',()=>{
    if (busy || visualEdit || !currentZipFiles || accessoryOverlays.get(id)!==overlay) return;
    releaseOverlay(overlay);
    accessoryOverlays.delete(id);
    equippedIds=equippedIds.filter(item=>item!==id);
    renderEquipment(id);
    $('zipAccessory').focus();
    $('zipEquipmentStatus').textContent=accessoryLabel(accessoryById(id))+'を外しました。';
    refreshZipTraitStatus();
    paint();
  });
  overlayStatus(overlay,'重ね絵なし。分析装備は有効です。');
  return overlay;
}
function renderEquipment(preferred=$('zipAccessory').value) {
  const picker=$('zipAccessory');
  $('zipEquip').disabled=!currentZipFiles;
  const available=new Map([...accessoryCatalog,...manifestAccessories]);
  const empty=new Option('選択してください','');
  const options=[...available.values()].map(item=>new Option(accessoryLabel(item),item.id));
  picker.replaceChildren(empty,...options);
  picker.value=available.has(preferred)?preferred:'';
  const rows=equippedIds.map(id=>{
    if (!accessoryOverlays.has(id)) accessoryOverlays.set(id,createOverlayRow(id));
    const {row}=accessoryOverlays.get(id);
    row.querySelector('legend').textContent=accessoryLabel(available.get(id));
    row.querySelector('fieldset').disabled=!canAttachOverlays();
    row.querySelector('[data-action=unequip]').hidden=Boolean(visualEdit);
    return row;
  });
  const list=$('zipEquipped');
  if (list.children.length!==rows.length || rows.some((row,index)=>list.children[index]!==row))
    list.replaceChildren(...rows);
  $('zipOverlayHelp').hidden=!rows.length;
}
function accessoryById(id) {
  return accessoryCatalog.get(id)??manifestAccessories.get(id);
}
function clearZipEquipment() {
  for (const overlay of accessoryOverlays.values()) releaseOverlay(overlay);
  accessoryOverlays.clear();
  equippedIds=[];
  manifestAccessories.clear();
  renderEquipment('');
  $('zipEquipmentStatus').textContent='';
  paint();
}
async function loadAccessoryCatalog() {
  try {
    const response=await fetch(accessoryEndpoint,{cache:'no-store',credentials:'same-origin'});
    const data=await response.json();
    if(!response.ok||!Array.isArray(data.accessories))throw Error();
    for(const item of data.accessories)accessoryCatalog.set(item.id,item);
    renderEquipment();
  }catch{
    $('zipEquipmentStatus').textContent='このPCのアクセサリー一覧を読み込めませんでした。';
  }
}
$('zipEquip').addEventListener('click',()=>{
  if(busy||visualEdit||!currentZipFiles)return;
  const item=accessoryById($('zipAccessory').value);
  const feedback=$('zipEquipmentStatus');
  if(!item){
    feedback.textContent='装備するアクセサリーを選んでください。';
    $('zipAccessory').focus();
    return;
  }
  if(equippedIds.length>=MAX_EQUIPPED_ACCESSORIES){
    feedback.textContent='装備は最大3個です。入れ替えるには先に1個外してください。';
    return;
  }
  if(equippedIds.some(id=>accessoryById(id).method===item.method)){
    feedback.textContent='同じ分析方法のアクセサリーは1個だけ装備できます。';
    return;
  }
  equippedIds.push(item.id);
  renderEquipment('');
  feedback.textContent=accessoryLabel(item)+'を装備しました。';
});
$('zipAddAccessory').addEventListener('click',async()=>{
  if(busy||visualEdit||savingAccessory||duplicateDraft)return;
  const nameField=$('zipAccessoryName');
  const methodField=$('zipAccessoryMethod');
  const feedback=$('zipEquipmentStatus');
  if(!nameField.reportValidity()||!methodField.reportValidity())return;
  let definition;
  try {definition=normalizeAccessoryDefinition({name:nameField.value,method:methodField.value});}
  catch(error){
    nameField.setCustomValidity(error.message);
    nameField.reportValidity();
    return;
  }
  const create=$('zipAddAccessory');
  savingAccessory=create.disabled=nameField.disabled=methodField.disabled=true;
  refreshEditPicker();
  try {
    const response=await fetch(accessoryEndpoint,{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(definition),cache:'no-store',credentials:'same-origin',
    });
    const item=await response.json();
    if(!response.ok)throw Error(item.error||'アクセサリーを追加できませんでした。');
    accessoryCatalog.set(item.id,item);
    renderEquipment(item.id);
    nameField.value='';
    methodField.value='';
    feedback.textContent=accessoryLabel(item)+'を一覧に追加しました。「装備する」でキャラに付けられます。';
  }catch(error){
    feedback.textContent=error.message;
  }finally{
    savingAccessory=create.disabled=nameField.disabled=methodField.disabled=false;
    refreshEditPicker();
  }
});
$('zipAccessoryName').addEventListener('input',event=>event.target.setCustomValidity(''));
renderEquipment();
void loadAccessoryCatalog();

function refreshZipTraitStatus() {
  const pending=[...accessoryOverlays.values()].some(overlay=>overlay.pending);
  $('saveVisualEdit').disabled=busy || !visualEdit || pending;
  $('restoreVisualEdit').hidden=!visualEdit?.can_restore_previous;
  $('restoreVisualEdit').disabled=busy || pending || $('restoreVisualEdit').hidden;
  const missing=zipLookFields.filter(id=>!$(id).value)
    .map(id=>({zipHairStyle:'髪型',zipExpression:'性格・表情'}[id]));
  $('registerZip').disabled=busy || !currentZipFiles || missing.length>0 || pending;
  if(!currentZipFiles)return;
  $('zipTraitsStatus').textContent=pending ? '重ね絵を確認しています。' : missing.length ?
    '未指定：'+missing.join('・')+'。記録にない特徴は選択してください。' :
    '登録できます。髪型・色は補助分析、表情は資金使用率に反映します。';
}
function setRegistrationAppearance(name,traits) {
  for(const [field,id] of [
    ['hair_style','zipHairStyle'],['expression','zipExpression'],
    ['hair_color','zipHairColor'],['clothing_color','zipClothingColor']]) {
    $(id).value=traits[field]??(field.endsWith('_color')?'#808080':'');
  }
  $('zipName').value=name;
}
function applyZipAppearance(files) {
  const traits=files.appearance ?? {};
  equippedIds=traits.accessories?.map((item,index)=>{
    if(typeof item==='string')return item;
    const id='manifest-'+index;
    manifestAccessories.set(id,{id,...item});
    return id;
  })??(builtinAccessories.has(traits.accessory)?[traits.accessory]:[]);
  renderEquipment('');
  setRegistrationAppearance(traits.name??'新しい相棒',traits);
  const fromZip=['accessory','accessories','hair_style','expression','hair_color','clothing_color']
    .filter(key=>Object.hasOwn(traits,key));
  $('zipTraitsStatus').textContent=fromZip.length ?
    'ZIPのmanifest.jsonから取得：'+fromZip.join('・')+
    '。ない特徴は選択してください。' :
    'ZIPには登録済みの外見情報がありません。画像を見ながら選択してください。';
}
for(const id of [...zipLookFields,'zipHairColor','zipClothingColor']) {
  $(id).addEventListener('change',refreshZipTraitStatus);
}
// Users select ONE archive; registration is a separate explicit disk write.
async function importCharacterZip(file){
  if(!file || busy || visualEdit)return;
  clearDemoStatus();
  const frames=Number($('zipFrames').value);
  // A failed replacement must never leave the previous character on screen.
  resetPack();
  clearRegistrationDraft();
  clearZipEquipment();
  $('registerZip').disabled=true;
  $('zipRegisterStatus').textContent='新しいZIPを確認しています。登録はまだしていません。';
  const myEpoch=++epoch;
  const temp={};
  setBusy(true);
  status('ZIPから体と表情4種類を自動で読み込んでいます…');
  try{
    const {extractCharacterZip}=await import('/parts-lab/zip-import.mjs');
    if(myEpoch!==epoch)return;
    const files=await extractCharacterZip(file);
    if(myEpoch!==epoch)return;
    for(const kind of ['base','ready','happy','cautious']){
      const name=kind==='base'?'body':kind;
      if(files[name])temp[kind]=await decodeFile(files[name],name);
      if(myEpoch!==epoch)return;
    }
    const next=inspect({...temp},frames);
    if(myEpoch!==epoch)return;
    displayLoaded(next,frames);
    for(const key of Object.keys(temp))delete temp[key];
    currentZipFiles=files;
    applyZipAppearance(files);
    refreshZipTraitStatus();
    $('zipRegisterStatus').textContent='読み込み成功。外見の特徴を確認して登録できます。';
    status('ZIPのキャラを自動で再生しています。体＋表情を読み込みました。表情を変えて確認してください。');
  }catch(error){
    if(myEpoch===epoch)status(error.message||'ZIPを読み込めませんでした。',true);
  }finally{
    release({images:temp});
    if(myEpoch===epoch){
      $('zipFile').value='';
      setBusy(false);
    }
  }
}
$('zipFile').addEventListener('change',()=>{
  const file=$('zipFile').files?.[0];
  if(file)void importCharacterZip(file);
});
$('independentFiles').addEventListener('change',event=>{
  const input=event.currentTarget;
  if (input.disabled || !input.files?.length) return;
  if (input.files.length>MAX_INDEPENDENT_PARTS-independentParts.length) {
    input.value='';
    independentStatus('独立パーツは合計8個まで追加できます。選ぶ枚数を減らしてください。',true);
    return;
  }
  const files=Array.from(input.files);
  input.value='';
  void loadIndependentParts(files);
});
$('cancelIndependent').addEventListener('click',()=>{
  cancelIndependentRead();
  $('independentTitle').focus();
});
$('loadSavedParts').addEventListener('click',()=>void showSavedParts());
$('saveEquipment').addEventListener('click',()=>{
  if ($('saveEquipment').disabled) return;
  const count=independentParts.length;
  if (window.confirm(registeredDemo.name+' の装備設定を'+count+'件で置き換えますか？'+
      (count===0?' 保存済みの装備設定は空になります。':''))) void equipmentAction('save');
});
$('restoreEquipment').addEventListener('click',()=>{
  if ($('restoreEquipment').disabled) return;
  if (!independentParts.length || window.confirm('現在の試着を保存済み装備で置き換えますか？')) {
    void equipmentAction('restore');
  }
});

$('zipFrames').addEventListener('change',endDrag);

async function encodeImage(file) {
  const bytes=new Uint8Array(await file.arrayBuffer());
  let text='';
  for(let offset=0;offset<bytes.length;offset+=32768) {
    text+=String.fromCharCode(...bytes.subarray(offset,offset+32768));
  }
  return {mime:file.type,base64:btoa(text)};
}
function savedImageBlob({mime,base64}) {
  const binary=atob(base64);
  const bytes=new Uint8Array(binary.length);
  for(let index=0;index<binary.length;index++)bytes[index]=binary.charCodeAt(index);
  return new Blob([bytes],{type:mime});
}
async function registeredAccessoryId(definition) {
  if(typeof definition==='string')return definition;
  const normalized=normalizeAccessoryDefinition(definition);
  const input=new TextEncoder().encode(accessoryIdentityInput(normalized));
  const hash=await crypto.subtle.digest('SHA-256',input);
  return 'accessory_'+Array.from(new Uint8Array(hash),byte=>byte.toString(16).padStart(2,'0')).join('');
}
async function encodeVisual(registrationEquipment) {
  const mood=Object.hasOwn(pack.images,$('mood').value)?$('mood').value:'ready';
  const offsets=Object.fromEntries(Object.entries(layerOffsets).map(([layer,offset])=>
    [layer==='base'?'body':layer,{...offset}]));
  const overlays=[];
  for(const [index,id] of equippedIds.entries()) {
    const overlay=accessoryOverlays.get(id);
    if(!overlay?.file)continue;
    const {file,x,y,scale}=overlay;
    // Equipment is submitted in equippedIds order. The corresponding validated
    // definition yields the same final ID for manifest and catalog accessories.
    const savedId=registrationEquipment?await registeredAccessoryId(registrationEquipment[index]):id;
    overlays.push({id:savedId,image:await encodeImage(file),x,y,scale});
  }
  return {schema:1,mood,offsets,overlays};
}
async function composedPortrait() {
  if(!pack)throw Error('キャラ画像の読み込みが必要です。');
  const portrait=document.createElement('canvas');
  portrait.width=pack.width;
  portrait.height=pack.height;
  const target=portrait.getContext('2d',{alpha:true});
  target.imageSmoothingEnabled=true;
  target.imageSmoothingQuality='high';
  drawCharacter(target,0);
  const blob=await new Promise(resolve=>portrait.toBlob(resolve,'image/png'));
  if(!blob||blob.size>1024*1024)throw Error('合成プレビューが大きすぎます。');
  return new File([blob],'portrait.png',{type:'image/png'});
}

function validZipCharacterId(id) {
  return typeof id==='string' && id.length===36 && /^zip_[a-f0-9]{32}$/.test(id);
}
function refreshEditPicker() {
  const picker=$('editCharacter');
  picker.disabled=busy || loadingEditPicker || Boolean(visualEdit) || picker.options.length<=1;
  const unavailable=picker.disabled || savingAccessory || !validZipCharacterId(picker.value);
  $('openVisualEdit').disabled=unavailable;
  $('duplicateCharacter').disabled=unavailable;
}
async function loadEditPicker(selected=$('editCharacter').value, autoOpen=false,conditions=null) {
  const pickerEpoch=++editPickerEpoch;
  const previewEpoch=epoch;
  loadingEditPicker=true;
  refreshEditPicker();
  try {
    const {characters}=await editRequest(characterEndpoint);
    if(pickerEpoch!==editPickerEpoch)return;
    const picker=$('editCharacter');
    picker.replaceChildren(new Option('選択してください',''),...characters.map(character=>
      new Option(character.name+'（'+character.id+'）',character.id)));
    picker.value=characters.some(item=>item.id===selected)?selected:'';
    $('editStatus').textContent=autoOpen && !picker.value ?
      'リンク先のZIPキャラが見つかりません。登録済みのキャラを選んでください。' :
      characters.length?'':'登録済みのZIPキャラはありません。';
  }catch(error){
    if(pickerEpoch===editPickerEpoch)$('editStatus').textContent=error.message;
    return;
  }finally{
    if(pickerEpoch===editPickerEpoch) {
      loadingEditPicker=false;
      refreshEditPicker();
    }
  }
  // A draft started while the list was loading takes precedence.
  if(autoOpen && previewEpoch===epoch && $('editCharacter').value===selected)
    await openSavedCharacter(autoOpen==='duplicate',conditions);
}
async function editRequest(url,options={}) {
  const response=await fetch(url,{mode:'same-origin',cache:'no-store',credentials:'same-origin',...options});
  const data=await response.json();
  if(!response.ok)throw Object.assign(Error(data.error||'保存済みの画像を処理できませんでした。'),
    {status:response.status});
  return data;
}
function showVisualEdit(active) {
  $('visualEdit').hidden=!active;
  $('editChooser').hidden=active;
  $('registerParts').hidden=active;
  $('zipEquipmentPicker').hidden=active;
  $('zipAccessoryCreator').hidden=active;
  $(active?'editEquipmentMount':'zipEquipmentMount').append($('zipEquipment'));
}
function showSavedPortrait() {
  const {character,portrait}=visualEdit;
  const url=new URL(character.image_url,location.origin);
  url.searchParams.set('v',portrait.image_sha256);
  $('editSavedPortrait').src=url.href;
}
function showSavedSettings(character) {
  const {appearance,model}=character;
  $('editName').textContent=character.name;
  const w=model.plugin_weights;
  $('editModel').textContent='キャラID・AI ID '+character.id+' ／ モデル '+character.model_version+
    ' ／ 分析比率 流れ'+w.trend+'%・勢い'+w.momentum+'%・反転'+w.reversion+'%・変動'+w.volatility+
    '% ／ 資金使用率 '+Math.round(model.risk_fraction*100)+'%';
  if(appearance) {
    const label=(id,value)=>[...$(id).options].find(option=>option.value===value)?.text ?? value;
    $('editTraits').textContent='髪型 '+label('zipHairStyle',appearance.look.hair_style)+
      ' ／ 性格・基本表情 '+label('zipExpression',appearance.look.expression)+
      ' ／ 髪色 '+appearance.colors.hair_color+' ／ 服色 '+appearance.colors.clothing_color;
  }else $('editTraits').textContent='登録時に指定した予測設定を使用します。';
}
async function loadSavedCharacter(id,myEpoch,{signal,duplicate=false,conditions=null}={}) {
  const files={};
  const images={};
  const overlays=new Map();
  try {
    const {character,sources,portrait,visual,edit_token,can_restore_previous}=
      await editRequest(characterEndpoint+'/visual-edit/'+id,{signal});
    if(myEpoch!==epoch)return;
    if(character.id!==id)throw Error('選んだキャラの素材を確認できませんでした。');
    const analysis=character.accessory_analysis;
    const legacyAccessory=builtinAccessories.get(analysis?.accessory);
    const equipment=analysis?.equipped ?? (legacyAccessory?[legacyAccessory]:[]);
    const availableOverlayIds=new Set(equipment.map(item=>item.id));
    for(const [part,source] of Object.entries(sources)) {
      files[part]=savedImageBlob(source);
      images[part==='body'?'base':part]=await decodeFile(files[part],part);
      if(myEpoch!==epoch)return;
    }
    // Registration bakes exactly one frame at its source size. The portrait
    // width distinguishes a single frame even when the sheet is divisible by six.
    const frames=images.base.width/portrait.width;
    const next=inspect({...images},frames);
    if(next.height!==portrait.height)throw Error('元の画像と保存画像のコマ寸法が一致しません。');
    for(const {id,image,x,y,scale} of visual?.overlays??[]) {
      if(!availableOverlayIds.delete(id))throw Error('保存済みの装備と重ね絵が一致しません。');
      const file=savedImageBlob(image);
      const bitmap=await decodeFile(file,'保存済みの重ね絵');
      overlays.set(id,{file,bitmap,x,y,scale});
      if(myEpoch!==epoch)return;
    }
    // Only replace the preview after every saved image has decoded.
    clearZipEquipment();
    $('mood').value=Object.hasOwn(next.images,visual?.mood)?visual.mood:'ready';
    if(duplicate) {
      currentZipFiles=files;
      duplicateDraft={sourceId:character.id,conditions,useEquipmentList:Array.isArray(analysis?.equipped)};
      // Creation in the shared accessory catalog writes immediately.
      $('zipAccessoryCreator').hidden=true;
      const suffix='別版';
      const name=[...character.name].slice(0,16-[...suffix].length).join('')+suffix;
      setRegistrationAppearance(name,{...character.appearance?.look,...character.appearance?.colors});
      $('zipRegisterStatus').textContent='名前や装備を確認して登録できます。';
      $('duplicateNotice').textContent='複製の下書きです。元のZIPは不要です。元のキャラは変更されません。登録ボタンを押すと別のAIとして保存します。'+
        (conditions?' 登録後、複製元との比較で前回の架空相場・試算額・倍率を使えます。':'')+
        (visual?'':' 保存済みの表情・位置・重ね絵の記録がないため、以前の見た目を再現できない場合があります。');
      $('duplicateNotice').hidden=false;
    }else{
      visualEdit={character,portrait,edit_token,can_restore_previous};
      $('legacyVisualWarning').hidden=Boolean(visual);
      showVisualEdit(true);
      showSavedSettings(character);
      showSavedPortrait();
    }
    for(const item of equipment)manifestAccessories.set(item.id,item);
    equippedIds=equipment.map(item=>item.id);
    renderEquipment('');
    $('zipEquipmentStatus').textContent=equipment.length?'保存済みの予測用装備です。':
      character.appearance?'装備なし（移動平均）':'予測用装備なし';
    for(const [id,saved] of overlays) {
      const overlay=accessoryOverlays.get(id);
      Object.assign(overlay,saved);
      for(const input of overlay.adjustments)input.value=overlay[input.dataset.overlay];
      overlayStatus(overlay,'保存済みの重ね絵を表示中です。');
      overlays.delete(id);
    }
    for(const part of Object.keys(images))delete images[part];
    displayLoaded(next,frames,visual?.offsets);
    status(duplicate?'複製したキャラのプレビューを表示しています。':'見た目編集のプレビューを表示しています。');
    return {hasVisual:Boolean(visual)};
  }finally{
    release({images});
    for(const {bitmap} of overlays.values())bitmap.close();
  }
}
async function openSavedCharacter(duplicate=false,conditions=null) {
  if($(duplicate?'duplicateCharacter':'openVisualEdit').disabled)return;
  const id=$('editCharacter').value;
  const myEpoch=++epoch;
  resetPack();
  clearRegistrationDraft();
  clearZipEquipment();
  const controller=new AbortController();
  editLoad=controller;
  setBusy(true);
  $('editStatus').textContent='保存済みの素材を読み込んでいます…';
  if(duplicate){
    $('zipRegisterStatus').textContent=NO_REGISTRATION_DRAFT;
    status('保存済みの素材を読み込んでいます…');
  }
  try {
    const loaded=await loadSavedCharacter(id,myEpoch,{signal:controller.signal,duplicate,conditions});
    if(myEpoch!==epoch || !loaded)return;
    $('editStatus').textContent=duplicate?'':loaded.hasVisual?
      '保存済みの表情・位置・重ね絵を復元しました。':
      '元の素材を初期位置で読み込みました。確認して保存するまで、保存画像は保持されます。';
  }catch(error){
    if(myEpoch!==epoch)return;
    $('editStatus').textContent=duplicate?
      '複製の下書きを開けませんでした。元のキャラは変更されていません。':error.message;
    clearRegistrationDraft();
    if(duplicate)status('保存済みの素材を読み込めませんでした。',true);
  }finally{
    if(editLoad===controller)editLoad=null;
    if(myEpoch===epoch)setBusy(false);
  }
}
const openVisualEdit=()=>openSavedCharacter();
$('editCharacter').addEventListener('change',refreshEditPicker);
$('openVisualEdit').addEventListener('click',openVisualEdit);
$('duplicateCharacter').addEventListener('click',()=>openSavedCharacter(true));
$('cancelVisualEdit').addEventListener('click',()=>{
  if(busy||!visualEdit)return;
  ++epoch;
  visualEdit=null;
  resetPack();
  clearZipEquipment();
  $('editSavedPortrait').removeAttribute('src');
  showVisualEdit(false);
  setBusy(false);
  $('editStatus').textContent='編集を終了しました。未保存の変更は破棄されました。';
  status('プレビューを解除しました。');
  $('openVisualEdit').focus();
});
const confirmVisualEdit=$('confirmVisualEdit');
const editCheck=edit=>({
  expected_image_sha256:edit.portrait.image_sha256,expected_edit_token:edit.edit_token,
});
function editError(error) {
  return error.message+(error.status===409?
    '。未保存の編集は表示中です。編集を開き直すと最新の見た目を確認できます。':'');
}
$('saveVisualEdit').addEventListener('click',()=>{
  if($('saveVisualEdit').disabled)return;
  endDrag();
  const attached=[...accessoryOverlays.values()].filter(overlay=>overlay.bitmap).length;
  $('confirmOverlayCount').textContent=equippedIds.length?
    '重ね絵を保存する装備 '+attached+' / '+equippedIds.length+' 件':'予測用アクセサリーの装備はありません。';
  confirmVisualEdit.showModal();
});
$('abortPortraitSave').addEventListener('click',()=>confirmVisualEdit.close());
$('confirmPortraitSave').addEventListener('click',async()=>{
  confirmVisualEdit.close();
  if($('saveVisualEdit').disabled)return;
  const edit=visualEdit, myEpoch=epoch;
  setBusy(true);
  $('editStatus').textContent='保存画像を差し替えています…';
  try {
    const portrait=await encodeImage(await composedPortrait());
    if(myEpoch!==epoch)return;
    const visual=await encodeVisual();
    if(myEpoch!==epoch)return;
    const result=await editRequest(characterEndpoint+'/visual-edit/'+edit.character.id,{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({...editCheck(edit),portrait,visual}),
    });
    if(myEpoch!==epoch)return;
    edit.portrait.image_sha256=result.image_sha256;
    edit.edit_token=result.edit_token;
    edit.can_restore_previous=result.can_restore_previous;
    showSavedPortrait();
    $('legacyVisualWarning').hidden=true;
    $('editStatus').textContent='同じキャラIDで保存画像を更新しました。表情・位置・重ね絵も保存しました。';
  }catch(error){
    if(myEpoch===epoch)$('editStatus').textContent=editError(error);
  }finally{
    if(myEpoch===epoch)setBusy(false);
  }
});
const confirmVisualRestore=$('confirmVisualRestore');
$('restoreVisualEdit').addEventListener('click',()=>{
  if($('restoreVisualEdit').disabled)return;
  endDrag();
  confirmVisualRestore.showModal();
});
$('abortPortraitRestore').addEventListener('click',()=>confirmVisualRestore.close());
$('confirmPortraitRestore').addEventListener('click',async()=>{
  confirmVisualRestore.close();
  if($('restoreVisualEdit').disabled)return;
  const edit=visualEdit,myEpoch=epoch;
  const id=edit.character.id;
  setBusy(true);
  $('editStatus').textContent='1つ前の見た目に戻しています…';
  let restored=false;
  try {
    await editRequest(characterEndpoint+'/visual-edit/'+id+'/restore',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(editCheck(edit)),
    });
    restored=true;
    if(myEpoch!==epoch)return;
    const loaded=await loadSavedCharacter(id,myEpoch);
    if(loaded)$('editStatus').textContent=loaded.hasVisual?'1つ前の見た目に戻しました。':
      '1つ前の保存画像に戻しました。プレビューには元の素材を初期位置で表示しています。';
  }catch(error){
    if(myEpoch===epoch)$('editStatus').textContent=restored?
      '見た目は戻りましたが、プレビューを更新できませんでした。最新の見た目は編集を開き直すと確認できます。':
      editError(error);
  }finally{
    if(myEpoch===epoch)setBusy(false);
  }
});
const linkedParams=new URLSearchParams(location.search);
const editIds=linkedParams.getAll('edit');
const duplicateIds=linkedParams.getAll('duplicate');
const openLinkedEdit=duplicateIds.length===0 && editIds.length===1 && validZipCharacterId(editIds[0]);
const openLinkedDuplicate=editIds.length===0 && duplicateIds.length===1 && validZipCharacterId(duplicateIds[0]);
void loadEditPicker(openLinkedDuplicate?duplicateIds[0]:openLinkedEdit?editIds[0]:undefined,
  openLinkedDuplicate?'duplicate':openLinkedEdit,openLinkedDuplicate?readRetryConditions(linkedParams):null);

$('registerZip').addEventListener('click',async()=>{
  if($('registerZip').disabled||busy||visualEdit||!currentZipFiles)return;
  const name=$('zipName').value.trim();
  if(!name||[...name].length>16) {
    $('zipRegisterStatus').textContent='キャラ名は1〜16文字にしてください。';
    $('zipName').focus();
    return;
  }
  const files=currentZipFiles;
  const chosenEpoch=epoch;
  const ids=[...equippedIds];
  // The legacy single-accessory format also changes the appearance model weights.
  const legacyAccessory=!duplicateDraft?.useEquipmentList && ids.length===1 &&
    builtinAccessories.has(ids[0])?ids[0]:'none';
  const equipment=ids.length>0&&legacyAccessory==='none'?{
    accessories:ids.map(id=>{
      if(builtinAccessories.has(id))return id;
      const {name,method}=accessoryById(id);
      return {name,method};
    }),
  }:{};
  const look={accessory:legacyAccessory,hair_style:$('zipHairStyle').value,expression:$('zipExpression').value};
  const colors={hair_color:$('zipHairColor').value,clothing_color:$('zipClothingColor').value};
  setRegistering(true);
  $('zipRegisterStatus').textContent='外見と専用AI設定をこのPCに登録しています…';
  try {
    const images={};
    images.portrait=await encodeImage(await composedPortrait());
    if(chosenEpoch!==epoch)return;
    for(const [part,file] of Object.entries(files))images[part]=await encodeImage(file);
    if(chosenEpoch!==epoch)return;
    const visual=await encodeVisual(equipment.accessories);
    if(chosenEpoch!==epoch)return;
    const response=await fetch('/api/imported-characters/register',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name,look,colors,images,...equipment,visual}),
      cache:'no-store',credentials:'same-origin',
    });
    const record=await response.json();
    if(chosenEpoch!==epoch)return;
    if(!response.ok||typeof record.id!=='string'||record.id.length!==36||
       !/^zip_[0-9a-f]{32}$/.test(record.id)||record.ai_id!==record.id||
       record.source!=='ZIP_LOCAL'||record.model_origin!=='appearance_features'||
       record.trained!==false||!/^appearance-v1_/.test(record.model_version)||
       !record.model?.plugin_weights||!Number.isFinite(record.model.risk_fraction))
      throw Error(record.error||'外見からのAI作成結果を確認できません。');
    clearRegistrationDraft(); // one explicit registration per draft
    renderEquipment('');
    const w=record.model.plugin_weights;
    const analysis=record.accessory_analysis;
    const builtin=builtinAccessories.get(analysis?.accessory);
    const equipmentText=Array.isArray(analysis?.equipped) ?
      analysis.equipped.map(accessoryLabel).join('・') :
      builtin ? accessoryLabel(builtin) : '装備なし（移動平均）';
    $('zipRegisterStatus').textContent=name+'を登録しました。キャラID＝AI ID：'+
      record.id+' ／ 主な分析：'+equipmentText+
      ' ／ 補助分析：流れ'+w.trend+'%・勢い'+w.momentum+
      '%・反転'+w.reversion+'%・変動'+w.volatility+
      '% ／ 資金使用率'+Math.round(record.model.risk_fraction*100)+
      '%。外見の特徴で決まる新規モデルです（未学習・実株価未対応）。';
    status('ZIPの外見と予測AI設定が同じIDで登録されました。表情・位置・重ね絵も保存しました。');
    void loadEditPicker(record.id);
  }catch(error){
    if(chosenEpoch===epoch)$('zipRegisterStatus').textContent='登録に失敗しました：'+error.message;
  }finally{
    if(chosenEpoch===epoch)setRegistering(false);
  }
});
$('loadOwn').addEventListener('click',()=>loadPack(false));
$('loadSample').addEventListener('click',()=>loadPack(true));
$('clear').addEventListener('click',()=>{
  if(registering||visualEdit)return;
  if(editLoad)$('editStatus').textContent='読み込みを中止しました。';
  ++epoch;
  finishDemoLoad();
  clearDemoStatus();
  setBusy(false);
  resetPack();
  cancelSavedList();
  clearIndependentParts();
  clearRegistrationDraft();
  clearZipEquipment();
  $('registerZip').disabled=true;
  for (const [,input] of [...keys,...generatedKeys]) $(input).value='';
  $('zipFile').value='';
  status('プレビューを解除しました。画像データは保存していません。');
});
$('pause').addEventListener('click',()=>{
  if (!pack || registering) return;
  endDrag();
  endDress();
  paused=!paused;
  $('pause').setAttribute('aria-pressed',String(paused));
  $('pause').textContent=paused?'再生する':'停止する';
  $('stage').dataset.paused=String(paused);
  startClock();
});
$('mood').addEventListener('change',paint);
$('fps').addEventListener('change',startClock);
layerPicker.addEventListener('change',()=>{
  endDrag();
  refreshPartControls();
});
$('resetLayerPosition').addEventListener('click',()=>{
  if ($('resetLayerPosition').disabled) return;
  endDrag();
  const offset=layerOffsets[layerPicker.value];
  offset.x=offset.y=0;
  syncOffsetInputs();
  paint();
});
for (const axis of offsetAxes) {
  for (const input of [faceInputs[axis],layerInputs[axis]]) {
    input.addEventListener('input',()=>{
      if (input.disabled) return;
      endDrag();
      const layer=input===faceInputs[axis]?'face':layerPicker.value;
      layerOffsets[layer][axis]=overlayValue(input.valueAsNumber,offsetBounds(layer));
      syncOffsetInputs(input);
      paint();
    });
    input.addEventListener('change',()=>syncOffsetInputs());
  }
}
refreshPartControls();
$('frames').addEventListener('change',()=>{
  if (registering || visualEdit) return;
  if (pack || busy) {
    ++epoch;
    if(demoLoad) demoStatus('デモの読み込みを中止しました。');
    else clearDemoStatus();
    finishDemoLoad();clearRegistrationDraft();setBusy(false);resetPack();
    clearZipEquipment();
    $('registerZip').disabled=true;
    status('コマ数が変わりました。画像をもう一度読み込んでください。');
  }
});
for (const [,input] of keys) $(input).addEventListener('change',()=>{
  if (pack) status('新しい画像を選びました。「選んだPNGで試す」で反映されます。');
});
function restartPreview() {
  endDress();
  endDrag();
  startClock();
}
document.addEventListener('visibilitychange',restartPreview);
reduced.addEventListener('change',restartPreview);
window.addEventListener('pagehide',()=>{
  galleryRequest?.abort();galleryRequest=undefined;
  refreshWhenIdle=false;
  finishDemoLoad();
  cancelSavedList();
  savedPartButtons.length=0;
  $('savedPartsList').replaceChildren();
  $('savedPartsStatus').textContent='';
  clearIndependentParts();
  ++epoch;clearRegistrationDraft();visualEdit=null;resetPack();clearZipEquipment();
  showVisualEdit(false);setRegistering(false);
});

function updateGearCharacters() {
  if (!gearScreen) return;
  const picker=$('gearCharacter');
  const list=$('demoList');
  const previous=picker.value;
  const choices=Array.from(list.children, card=>new Option(card.querySelector('strong').textContent,card.dataset.characterId));
  if (picker.options.length!==choices.length || choices.some((option,index)=>
    picker.options[index]?.value!==option.value || picker.options[index]?.text!==option.text)) {
    picker.replaceChildren(...choices);
    if (choices.some(option=>option.value===previous)) picker.value=previous;
  }
  $('gearCharacterName').textContent=registeredDemo?.name ?? '';
  picker.disabled=!choices.length || busy || Boolean(visualEdit);
  $('gearSelect').disabled=picker.disabled;
}

function renderGearPage() {
  if (!gearScreen) return;
  const action=$('gearUse');
  const listStatus=$('savedPartsStatus');
  const saved=registeredDemo?.savedParts ?? [];
  const count=Math.max(savedPartButtons.length,saved.length);
  const page=Math.min(Number(action.dataset.page || 0),Math.max(0,count-1));
  action.dataset.page=String(page);
  const candidate=savedPartButtons[page]?.entry;
  const applied=saved.find(part=>part.part_id===candidate?.part_id) ?? saved[page % saved.length];
  const draftIndex=candidate ? independentParts.findIndex(part=>part.catalogId===candidate.part_id) : -1;
  const draft=independentParts[draftIndex];
  const available=candidate && partThumbnails.get(thumbnailKey(candidate));
  const activeThumbnail=applied && partThumbnails.get(thumbnailKey(applied));

  function card(slot, entry, thumbnail, blank) {
    const name=entry ? partLabel(entry)+(entry.visible===false?'（非表示）':'') : blank;
    $(slot+'Name').textContent=name;
    const art=$(slot+'Art');
    const imageKey=thumbnail ? thumbnailKey(entry) : entry ? '画像なし' : '—';
    if (art.dataset.image === imageKey) return;
    art.dataset.image=imageKey;
    if (thumbnail) showPartThumbnail(art,thumbnail);
    else art.replaceChildren(imageKey);
  }

  card('gearApplied',applied,activeThumbnail,registeredDemo?.revision!=null?'なし':'—');
  card('gearCandidate',candidate,available,'—');
  $('gearCandidateState').textContent=draft ? (draft.visible?'試着中':'試着・非表示') : '装備候補';
  $('gearPage').textContent=count ? (page+1)+' / '+count+' · '+(candidate?anchorNames[candidate.layer_anchor]+'の上':'保存済み装備') :
    (listStatus.textContent ? '候補を確認' : 'カタログ');
  $('gearPrev').disabled=count<2;
  $('gearNext').disabled=count<2;
  action.textContent=draft?'取り外す':candidate?'試着する':'候補を表示';
  action.disabled=candidate ? (draft ? Boolean(equipmentRequest || independentLoad || busy) : !canEquipSavedPart(candidate)) :
    $('loadSavedParts').disabled;
}

function mountGearScreen() {
  const screen=$('gearScreenTemplate')?.content;
  if (!screen) return;
  const nav=document.querySelector('nav[aria-label="V7 プレイテスト"]');
  if (!nav) return;
  const main=nav.closest('main');
  const layout=main.querySelector('.layout');
  main.classList.add('equipment-screen');
  const brand=document.createElement('p');
  brand.className='equipment-brand';
  brand.textContent='Creature Lab';
  nav.before(brand);
  nav.querySelector('a[href*="ai-settings"]').textContent='作戦';
  layout.before(screen.cloneNode(true));
  gearScreen=main;
  const stage=$('stage');
  const details=$('gearDetails');
  details.append(layout);
  $('gearStage').append(stage);

  const save=$('saveEquipment');
  const restore=$('restoreEquipment');
  save.textContent='保存して適用';
  restore.textContent='復元';
  main.querySelector('.gear-actions').prepend(save,restore);
  $('gearFeedback').append($('equipmentCurrent'),$('trialState'),$('equipmentStatus'));
  // Keep the complete load/registration messages accessible on the compact screen.
  for (const [source,target] of [['savedPartsStatus','gearPage'],['independentStatus','gearCharacterStatus']]) {
    const status=$(source);
    new MutationObserver(()=>{
      if (source==='savedPartsStatus' && savedPartButtons.length) return;
      if (status.textContent) $(target).textContent=status.textContent;
    }).observe(status,{childList:true});
  }
  $('openGearDetails').addEventListener('click',()=>{
    $('gearDetailStage').append(stage);
    details.showModal();
  });
  $('closeGearDetails').addEventListener('click',()=>details.close());
  details.addEventListener('close',()=>{
    $('gearStage').append(stage);
  });
  $('gearSelect').addEventListener('click',()=>{
    const id=$('gearCharacter').value;
    [...$('demoList').children].find(card=>card.dataset.characterId===id)?.querySelector('button').click();
  });
  for (const [id,direction] of [['gearPrev',-1],['gearNext',1]]) {
    $(id).addEventListener('click',()=>{
      const action=$('gearUse');
      const count=Math.max(savedPartButtons.length,registeredDemo?.savedParts?.length ?? 0);
      if (count<2) return;
      action.dataset.page=String((Number(action.dataset.page)+direction+count)%count);
      renderGearPage();
    });
  }
  $('gearUse').addEventListener('click',()=>{
    const candidate=savedPartButtons[Number($('gearUse').dataset.page)]?.entry;
    if (!candidate) {
      void showSavedParts();
      return;
    }
    const index=independentParts.findIndex(part=>part.catalogId===candidate.part_id);
    if (index<0) void equipSavedPart(candidate);
    else $('independentList').children[index].querySelector('button').click();
  });
  updateGearCharacters();
  renderGearPage();
}

mountGearScreen();
