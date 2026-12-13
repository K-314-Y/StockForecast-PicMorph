const details=document.getElementById('localPartRegistration');
const form=document.getElementById('localPartForm');
const fields=form.elements;
const canvas=document.getElementById('localPartPreview');
const status=document.getElementById('localPartStatus');
const submit=form.querySelector('button[type=submit]');
let previewedFile, busy=false;

details.addEventListener('toggle',async()=>{
  if(!details.open)return;
  try {
    const response=await fetch('/api/character-demos',{cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error();
    const characters=await response.json();
    const chosen=fields.source_id.value;
    fields.source_id.replaceChildren(new Option('キャラを選ぶ',''),
      ...characters.map(entry=>new Option(entry.name,entry.generated_id)));
    if(characters.some(entry=>entry.generated_id===chosen))fields.source_id.value=chosen;
  } catch {status.textContent='登録キャラを読み込めませんでした。';}
});

fields.cutout.addEventListener('change',async()=>{
  const file=fields.cutout.files[0];
  previewedFile=undefined;
  canvas.hidden=true;
  fields.reviewed.checked=false;
  submit.disabled=true;
  status.textContent='';
  if(!file)return;
  let bitmap;
  try {
    const header=new DataView(await file.slice(0,24).arrayBuffer());
    if(file.size>512*1024 || header.getUint32(0)!==0x89504e47 || header.getUint32(4)!==0x0d0a1a0a ||
       header.getUint32(16)!==192 || header.getUint32(20)!==208)throw Error();
    bitmap=await createImageBitmap(file);
    if(fields.cutout.files[0]!==file)return;
    if(bitmap.width!==192 || bitmap.height!==208)throw Error();
    const context=canvas.getContext('2d');
    context.clearRect(0,0,192,208);
    context.drawImage(bitmap,0,0);
    previewedFile=file;
    canvas.hidden=false;
    submit.disabled=busy;
  } catch {
    if(fields.cutout.files[0]===file)status.textContent='512KB以下の192×208透過PNGを選んでください。';
  } finally {bitmap?.close();}
});

form.addEventListener('submit',async event=>{
  event.preventDefault();
  const file=previewedFile;
  if(busy || !event.isTrusted || !file || fields.cutout.files[0]!==file || !fields.reviewed.checked)return;
  const data=new FormData(form);
  const get=name=>data.get(name);
  const input={
    source_id:get('source_id'),source_part:get('source_part'),frame:Number(get('frame')),
    kind_id:get('kind_id'),layer_anchor:get('layer_anchor'),rights:{
      basis:get('basis'),holder:get('holder').trim(),reference:get('reference').trim(),
    },
  };
  busy=true;
  submit.disabled=true;
  status.textContent='パーツを確認しています…';
  try {
    const reader=new FileReader();
    const encoded=await new Promise((resolve,reject)=>{
      reader.onload=()=>resolve(reader.result.split(',')[1]);
      reader.onerror=()=>reject(reader.error);
      reader.readAsDataURL(file);
    });
    if(previewedFile!==file || !fields.reviewed.checked){status.textContent='プレビューを確認してください。';return;}
    const response=await fetch(form.action,{
      method:'POST',headers:{'Content-Type':'application/json'},cache:'no-store',redirect:'error',
      body:JSON.stringify({...input,cutout_png:encoded}),
    });
    const result=await response.json();
    if(!response.ok)throw Error(result.error);
    status.textContent=result.kind_id+'を登録しました。「保存済みパーツ一覧を確認」から装備できます。';
    fields.reviewed.checked=false;
  } catch(error) {status.textContent=error.message || 'パーツを登録できませんでした。';}
  finally {busy=false;submit.disabled=!previewedFile;}
});
