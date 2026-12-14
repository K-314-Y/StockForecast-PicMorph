import {demoScene, passFrame, passPower, registeredPose, roomImages} from './room-scene.js';

const $=id=>document.getElementById(id); const ns='http://www.w3.org/2000/svg';
const names={walk:'跳ねて移動',idle:'待機',approach:'ソファへ移動',sit:'ソファで停止',leave:'ソファから離れる'};
const furnitureId='sofa_001';
const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)');
let owned=false, placed=false, paused=false, t=0, demoTime=0, last=0;
const actors=[{id:'A', x:150, y:310, seat:276, side:-1, phase:0},{id:'B', x:492,y:310,seat:364,side:1,phase:1}];
function setupActor(a){
  const g=document.createElementNS(ns,'g');
  g.innerHTML=`<ellipse rx="23" ry="3.3" fill="#775840" opacity=".22"/><clipPath id="body-${a.id}"><rect x="-48" width="96"/></clipPath><g class="visual" clip-path="url(#body-${a.id})"></g><path class="room-original-cue" d="M49 -69h8m-4 -4v8" visibility="hidden"/>`;
  $('actors').append(g);
  a.g=g; a.visual=g.querySelector('.visual'); a.clip=g.querySelector('rect');
  a.cue=g.querySelector('.room-original-cue');
  g.setAttribute('visibility','hidden');
  a.asset={mode:'empty',label:'読込中'};
}
function install(a,original,motion=null){
  a.g.setAttribute('visibility','visible');
  a.asset={mode:motion?'frames6':'single',label:motion?'6コマ: hop':'1枚: 登録原画',original,motion};
  a.cue.setAttribute('visibility',motion?'hidden':'visible');
  a.visual.replaceChildren(document.createElementNS(ns,'image'));
  const image=a.visual.firstChild;
  image.setAttribute('x',-48); image.setAttribute('width',96); image.setAttribute('height',96);
  a.frameIndex=-1;
  updateVisual(a);
  updateActorLabels();
}
function updateActorLabels(){ if(actors[0]?.asset) $('aa').textContent=actors[0].asset.label; if(actors[1]?.asset) $('ab').textContent=actors[1].asset.label; }
for(const a of actors) setupActor(a);

function target(a,x,y,state){ a.tx=x; a.ty=y; a.state=state; if(x!==a.x) a.facing=(x>a.x)?1:-1; }
function wander(a){ const k=a.n++%3; const xs=a.side<0?[110,188,240]:[530,452,404]; const ys=[302,332,286]; target(a,xs[k],ys[k],'walk'); }
function resetActor(a){
  a.x=a.side<0?150:492;
  a.y=310;
  a.n=0;
  a.until=t+(a.phase?2.6:1.2);
  a.state='idle';
  a.visits=0;
  a.tx=a.x; a.ty=a.y;
  a.facing=a.side<0?1:-1;
  a.frameIndex=-1;
}
function applyPlacement(value){ if(placed===value) return; placed=value; $('sofa').setAttribute('visibility', placed?'visible':'hidden'); for(const a of actors){ if(!a.asset.motion)continue; if(a.y<248){ target(a, a.side<0?188:452, 292, 'leave'); } else { a.state='idle'; a.until=t+(a.phase?1.5:.3); } } render(); }
function placementData(data){ if(data?.furniture_id!==furnitureId || typeof data.placed!=='boolean' || (data.placed&&!owned)) return false; applyPlacement(data.placed); return true; }
function updateVisual(a){
  const g=a.g;
  if(a.asset.mode==='empty')return;
  const poseState=reducedMotion.matches?'rest':a.state;
  const {index:idx, frame, anchor}=registeredPose(a.asset,poseState,t,a.phase);
  if(idx!==a.frameIndex){
    const image=a.visual.firstChild;
    image.setAttribute('href',frame.url);
    image.setAttribute('y',-anchor);
    a.clip.setAttribute('y',-anchor);
    a.clip.setAttribute('height',Math.min(96,frame.foot+0.5));
    a.frameIndex=idx;
  }
  const facing=a.asset.motion?a.facing:1;
  g.setAttribute('transform', `translate(${a.x} ${a.y}) scale(${facing} 1)`);
}
// Cushion top at source y=86..94, scaled into the 230 × 122 sofa.
const seatY=116+(122-180*230/340)/2+90*230/340;
function step(dt){ t+=dt; for(const a of actors){ if(!a.asset.motion)continue; if(a.state==='idle' && t>=a.until){ if(placed && a.n%2===0){ a.n++; target(a,a.seat,255,'approach'); } else wander(a); } else if(a.state==='sit' && t>=a.until){ target(a,a.seat,255,'leave'); } else if(['walk','approach','leave'].includes(a.state)){ const dx=a.tx-a.x, dy=a.ty-a.y, d=Math.hypot(dx,dy), s=90*dt; if(d>s){ a.x+=dx/d*s; a.y+=dy/d*s; } else { a.x=a.tx; a.y=a.ty; if(a.state==='approach'&&placed){ if(a.y===255){ target(a,a.seat,seatY,'approach'); } else { a.state='sit'; a.visits++; a.until=t+5+a.phase; } } else { const wasLeave=a.state==='leave'; a.state='idle'; a.until=t+(wasLeave?1:.7); } } } } }
function render(){ for(const a of actors){ updateVisual(a); $(a.id==='A'?'sa':'sb').textContent=names[a.state]; } }
const stage=$('room-stage');
const demoActors=['mint','lavender'].map(name=>{
  const group=$('demo-'+name);
  return {name, group, image:group.querySelector('image')};
});
function renderDemo(){
  const scene=demoScene(demoTime,reducedMotion.matches);
  if(stage.dataset.pose!==scene.pose){
    stage.dataset.scene=scene.name;
    stage.dataset.pose=scene.pose;
    $('room-caption').textContent=scene.caption;
  }
  for(const {name,group,image} of demoActors){
    const {x,expression}=scene[name];
    const position=`translate(${x} 387)`;
    if(group.getAttribute('transform')!==position)group.setAttribute('transform',position);
    if(image.dataset.expression!==expression){
      image.dataset.expression=expression;
      image.setAttribute('href',`/v7/room-expressions/${name}-${expression}.png`);
    }
  }
}
let tapTimer;
stage.addEventListener('click',()=>{
  stage.dataset.lit='';
  clearTimeout(tapTimer);
  tapTimer=setTimeout(()=>delete stage.dataset.lit,220);
});
function setPaused(value){
  paused=value;
  $('pause').setAttribute('aria-pressed',paused);
  render();
  renderDemo();
}
$('pause').onclick=()=>setPaused(!paused);
reducedMotion.addEventListener('change',()=>setPaused(paused));
document.addEventListener('visibilitychange',()=>{ last=0; });
actors.forEach(resetActor);
setPaused(paused);
function frame(now){
  if(last && $('pass').hidden && !paused && !document.hidden){
    const dt=Math.min((now-last)/1000,.05);
    if(!reducedMotion.matches){
      step(dt);
      render();
    }
    demoTime+=dt;
    renderDemo();
  }
  last=now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
window.roomSnapshot=()=>({furniture_id:furnitureId,owned,placed,paused,t,
  demoTime,demo:demoScene(demoTime,reducedMotion.matches),
  actors:actors.map(({id,x,y,state,visits,facing,frameIndex,asset})=>({id,x,y,state,visits,facing,frameIndex,
    asset:{mode:asset.mode,label:asset.label,frames:asset.motion?.frames.length??0}}))});

export function showFurniture(state){
  owned=state.purchase_state==='owned';
  placementData({furniture_id:furnitureId,placed:owned && state.placed});
}
export async function loadRegisteredActor(actorIndex,id){
  const actor=actors[actorIndex];
  const urls=[];
  const images=roomImages(id,urls);
  let original;
  try{
    original=await images.original();

    install(actor,original);
    const motion=await images.motionFor(original);
    actor.until=t+(actor.phase?2.6:1.2);
    install(actor,original,motion);
    actor.visual.firstChild.addEventListener('error',useOriginal,{once:true});

  }catch{
    if(original)useOriginal();
    else{ actor.asset.label='原画を確認できません'; updateActorLabels(); }
  }
  function useOriginal(){
    resetActor(actor);
    install(actor,original);

    for(const url of urls)if(url!==original.url)URL.revokeObjectURL(url);
  }
}

// Freeze the existing pose and placement. No second sprite or catch-specific frames.
export function enablePass(zones, registered, submit){
  const actor=actors[0];
  if(registered && actor.asset.mode==='empty')return;
  const open=$('pass-open'), panel=$('pass'), stop=$('pass-stop'), close=$('pass-close');
  const ball=$('pass-ball'), result=$('pass-result');
  const group=registered?actor.g:$('demo-mint');
  const others=document.querySelectorAll('main > section:not(#room), .dock');
  let animation, power, distance, origin, contact, phase='closed';
  function move([x,y]){
    ball.setAttribute('cx',x);
    ball.setAttribute('cy',y);
  }
  function meter(start){
    function tick(now){
      power=passPower(now-start,reducedMotion.matches);
      $('pass-mark').style.left=power+'%';
      animation=requestAnimationFrame(tick);
    }
    tick(start);
  }
  open.hidden=false;
  open.onclick=()=>{
    if(phase!=='closed')return;
    phase='aim';
    const x=registered?actor.x:demoScene(demoTime,reducedMotion.matches).mint.x;
    const y=registered?actor.y:387;
    distance=y>=300?'near':'far';
    const [low,high]=zones[distance];
    $('pass-distance').textContent=distance==='near'?'近く':'遠く';
    $('pass-zone').style.left=low+'%';
    $('pass-zone').style.width=(high-low)+'%';
    origin=[x<320?426:170,422];
    contact=[x,y-(registered?36:50)];
    move(origin);
    ball.setAttribute('visibility','visible');
    if(registered)$('room-demo').setAttribute('visibility','hidden');
    others.forEach(node=>node.inert=true);
    panel.hidden=false;
    stop.hidden=false;
    result.textContent='';
    stop.focus();
    meter(performance.now());
  };
  function finish(){
    if(phase==='flight'||phase==='closed')return;
    cancelAnimationFrame(animation);
    phase='closed';
    panel.hidden=true;
    ball.setAttribute('visibility','hidden');
    $('room-demo').removeAttribute('visibility');
    others.forEach(node=>node.inert=false);
    open.focus({preventScroll:true});
  }
  close.onclick=finish;
  function flight(outcome){
    const reduced=reducedMotion.matches;
    const start=performance.now();
    const transform=group.getAttribute('transform');
    let reacting=false, returning=false;
    return new Promise(resolve=>{
      function draw(now){
        const frame=passFrame(origin,contact,outcome,now-start,reduced);
        move(frame.ball);
        if(frame.reacting){
          if(!reacting)result.textContent='キャッチ！';
          reacting=true;
          group.setAttribute('transform',`translate(0 ${-frame.lift}) ${transform}`);
        }
        if(frame.returning && !returning){
          returning=true;
          group.setAttribute('transform',transform);
          result.textContent='おかえし！';
        }
        if(frame.done)resolve();
        else animation=requestAnimationFrame(draw);
      }
      draw(start);
    });
  }
  stop.onclick=async()=>{
    if(phase!=='aim')return;
    phase='flight';
    cancelAnimationFrame(animation);
    stop.hidden=true;
    close.disabled=true;
    result.textContent='パス！';
    const [low,high]=zones[distance];
    const outcome=power<low?'short':power>high?'over':'catch';
    const [reply]=await Promise.all([submit({distance,power}).catch(()=>null),flight(outcome)]);
    if(!reply)result.textContent='記録を確認できません';
    else if(reply.outcome==='catch')result.textContent=reply.credit?'キャッチ！ コイン＋2枚':'キャッチ！ 今日は獲得済み';
    else result.textContent=reply.outcome==='short'?'あと少し！ 弱かったよ':'通りすぎた！ 強かったよ';
    phase='result';
    close.disabled=false;
    close.focus({preventScroll:true});
  };
  panel.addEventListener('keydown',event=>{
    if(event.key==='Escape')finish();
    if(event.code==='Space' && event.target===stop){
      event.preventDefault();
      if(!event.repeat)stop.click();
    }
  });
}
