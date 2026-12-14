// Each pose has a hold. Reduced motion shows the same story as still tableaux.
export function demoScene(elapsed, reducedMotion = false) {
  const time = elapsed % 21;
  if (time < 7) {
    return {
      name: 'meet', pose: 'smile', caption: '会えてうれしいね',
      mint: {x: 374, expression: 'smile'},
      lavender: {x: 272, expression: 'smile'},
    };
  }
  if (time >= 14) {
    return {
      name: 'comfort', pose: 'beside', caption: 'そばにいるよ',
      mint: {x: 359, expression: 'normal'},
      lavender: {x: 260, expression: 'normal'},
    };
  }

  // The first three seconds hold the crying pose. Only normal motion
  // interpolates the floor position during the approach.
  const progress = reducedMotion ? 0 : Math.max(0, (time - 10) / 4);
  const eased = progress * progress * (3 - 2 * progress);
  return {
    name: 'comfort', pose: 'cry', caption: '泣いている相棒のところへ',
    mint: {x: 421 - 62 * eased, expression: 'normal'},
    lavender: {x: 260, expression: 'cry'},
  };
}

const movementStates = ['walk', 'approach', 'leave'];
const authoredLift = [3, 4]; // Takeoff and apex in the verified hop catalog.

export function registeredPose(asset, state, time, phase) {
  const {motion, original} = asset;
  if (motion?.kind !== 'hop') return {index: 0, frame: original, anchor: original.foot};
  let index = 0;
  if (movementStates.includes(state)) index = 2 + Math.floor(time * 7 + phase * 2) % 4;
  if (state === 'idle') index = Math.floor(time * 2 + phase) % 2;
  const frame = motion.frames[index];
  const anchor = authoredLift.includes(index) ? motion.frames[0].foot : frame.foot;
  return {index, frame, anchor};
}

// Body contact is the lower solid silhouette. Low-alpha detached shadows are
// excluded. Convert source pixels through the image's centered "meet" fit.
function bodyFoot(image){
  const canvas=document.createElement('canvas');
  canvas.width=image.naturalWidth ?? image.width; canvas.height=image.naturalHeight ?? image.height;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  let max=0;
  for(let i=3;i<pixels.length;i+=4)max=Math.max(max,pixels[i]);
  const threshold=Math.min(128,max);
  const scale=Math.min(96/canvas.width,96/canvas.height);
  for(let i=pixels.length-1;i>=3;i-=4){
    if(pixels[i] && pixels[i]>=threshold){
      const bottom=Math.floor((i-3)/4/canvas.width)+1;
      return (96-canvas.height*scale)/2+bottom*scale;
    }
  }
  return 96;
}

// Shared by the room and the V7 equipment preview. The caller owns the blob URLs.
export function roomImages(id,urls,signal){
  const root='/api/character-demos/'+id+'/room/';
  const options={mode:'same-origin',redirect:'error',cache:'no-store',signal};

  async function imageFor(slot,expected){
    const response=await fetch(root+slot+'.png',options);
    if(!response.ok || response.headers.get('X-Character-Id')!==id ||
        response.headers.get('Content-Type')!=='image/png')throw Error('Image identity');
    const blob=await response.blob();
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));
    const hash=Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
    if(hash!==response.headers.get('X-Asset-SHA256') || (expected!==undefined && hash!==expected))
      throw Error('Image checksum');
    let image,url;
    if (urls) {
      url=URL.createObjectURL(blob);
      urls.push(url);
      image=new Image();
      image.src=url;
      await image.decode();
    } else {
      // Parts Lab allows same-origin images only. Decode verified bytes directly.
      image=await createImageBitmap(blob);
      if (signal.aborted) {
        image.close();
        throw signal.reason;
      }
      signal.addEventListener('abort',()=>image.close(),{once:true});
    }
    if(slot!=='original' && ((image.naturalWidth ?? image.width)!==96 ||
        (image.naturalHeight ?? image.height)!==96))throw Error('Invalid frame dimensions');
    return {hash,foot:bodyFoot(image),...(urls?{url}:{image})};
  }
  async function motionFor(original){
    const response=await fetch(root+'catalog',options);
    if(!response.ok)throw Error('Missing catalog');
    const catalog=await response.json();
    if(catalog.generated_id!==id || catalog.original!==original.hash || catalog.kind!=='hop' ||
        !Array.isArray(catalog.frames) || catalog.frames.length!==6)throw Error('Static');
    const frames=[];
    for(const [i,hash] of catalog.frames.entries()){
      frames.push(await imageFor('frame-'+i,hash));
    }
    return {kind:catalog.kind,frames};
  }
  return {original:()=>imageFor('original'),motionFor};
}

// One sweep in each direction. The displayed integer is also the submitted power.
export function passPower(elapsed, reduced) {
  const progress = Math.max(0, elapsed) / (reduced ? 2400 : 1450) % 2;
  return Math.max(0, Math.min(100, Math.round(100 * (1 - Math.abs(progress - 1)))));
}

export function passResult(reply) {
  if (!reply) return '記録を確認できません';
  if (reply.capped) return 'キャッチ！ 1時間の報酬は上限です';
  if (reply.duplicate) return 'このパスは記録済みです';
  if (reply.outcome === 'catch') return 'キャッチ！ コイン＋3枚';
  return reply.outcome === 'short' ? 'あと少し！ 弱かったよ' : '通りすぎた！ 強かったよ';
}

export function passFrame(origin, contact, outcome, elapsed, reduced) {
  const caught = outcome === 'catch';
  const reach = caught ? 1 : outcome === 'short' ? 0.55 : 1.29;
  const duration = reduced ? 260 : 650;
  const hold = 340;
  const returning = caught && elapsed >= duration + hold;
  const reacting = caught && elapsed >= duration && !returning;
  const legTime = returning ? elapsed - duration - hold : elapsed;
  const part = Math.min(1, Math.max(0, legTime / duration));
  const progress = reduced ? Math.round(part) : part;
  const fraction = reach * (returning ? 1 - progress : progress);
  const x = origin[0] + (contact[0] - origin[0]) * fraction;
  const y = origin[1] + (contact[1] - origin[1]) * fraction;
  const arc = reduced ? 0 : 42 * Math.sin(Math.PI * progress);
  const lift = reacting && !reduced ? 9 * Math.sin(Math.PI * (elapsed - duration) / hold) : 0;
  return {ball: [x, y - arc], reacting, returning, lift, done: part === 1 && (!caught || returning)};
}
