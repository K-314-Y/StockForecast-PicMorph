import {readFile} from 'node:fs/promises';

export function previewNav(current) {
  const pages = [['/game','ゲーム'],['/v7','部屋・読みくらべ'],
    ['/next-open-practice#ai-settings','作戦を変える'],['/parts-lab/preview.html','装備']];
  const game = current === '/game';
  const separator = game ? '<span aria-hidden="true">｜</span>' : ' ｜ ';
  return `<nav${game ? ' class="v7-game-nav"' : ''} aria-label="V7 プレイテスト">` + pages.map(([url,name]) =>
    `<a href="${url}"${url.split('#')[0] === current ? ' aria-current="page"' : ''}>${name}</a>`).join(separator) + '</nav>';
}

const assets = new Map([
  ['/v7',['room.html','text/html']], ['/v7/room.js',['room.js','text/javascript']],
  ['/v7/room-scene.js',['room-scene.js','text/javascript']],
  ['/v7/room.css',['room.css','text/css']], ['/v7/play.js',['play.js','text/javascript']], ['/v7/cards.css',['../../v7-strategy-source/strategy-card.css','text/css']],
  ['/v7/sofa_001.png',['sofa_001.png','image/png']],
  ...['mint','lavender'].flatMap(actor=>['normal','smile','cry'].map(expression=>{
    const file='room-expressions/'+actor+'-'+expression+'.png';
    return ['/v7/'+file,[file,'image/png']];
  })),
  ...['strategy-card.mjs','strategy-view-model.mjs'].map(name=>['/v7/'+name,['../../v7-strategy-source/'+name,'text/javascript']]),
]);

export function createPreview({catalog, active, store, defaultModel, effectiveActors, command,
  json, getBody}) {
  async function registered() {
    const entries = await catalog.listStrict();
    const actors = [];
    for (const entry of entries) {
      if (entry.engine === 'user-png' && await catalog.room(entry.generated_id,'original'))
        actors.push(entry);
    }
    return actors;
  }
  return async function handle(req,res,path) {
    try {
      const asset = assets.get(path);
      if (asset && req.method === 'GET') {
        const binary = asset[1] === 'image/png';
        const body = await readFile(new URL(asset[0],import.meta.url),binary ? undefined : 'utf8');
        res.writeHead(200,{'Content-Type':asset[1]+(binary ? '' : '; charset=utf-8'),'Cache-Control':'no-store',
          'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'"});
        return res.end(body);
      }
      if (path === '/v7/actors' && req.method === 'GET') {
        const actors = (await registered()).map(({generated_id:id,name})=>({id,name}));
        const {active_demo_id,revision}=await active.read();
        return json(res,200,{actors,active:active_demo_id,activeRevision:revision});
      }
      if (path === '/v7/state' && req.method === 'GET')
        return json(res,200,await command({action:'state'}));
      const action = path.slice('/v7/'.length);
      const functionalFurniture = ['furniture_state','furniture_place','furniture_remove'].includes(action);
      if (!functionalFurniture && !['pass','inspect','read','settle','reveal','buy','place','store'].includes(action))
        return json(res,404,{error:'画面が見つかりません'});
      if (req.method !== 'POST' || req.headers.origin !== 'http://'+req.headers.host)
        return json(res,403,{error:'ゲーム画面から操作してください'});
      if (action === 'pass') {
        if (req.url !== path) return json(res,400,{error:'無効なURLです'});
        const input = await getBody(req,512);
        if (!input || Object.keys(input).sort().join() !== 'distance,power,roundId' ||
            typeof input.roundId !== 'string' || input.roundId.length !== 36 ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(input.roundId) ||
            !['near','far'].includes(input.distance) ||
            !Number.isInteger(input.power) || input.power < 0 || input.power > 100)
          return json(res,400,{error:'パスの強さを確認してください'});
        const result = await store.exclusive(()=>command({action,roundId:input.roundId,power:input.power,distance:input.distance}));
        return json(res,result.error ? 409 : 200,result);
      }
      if (functionalFurniture) {
        if (req.url !== path) return json(res,400,{error:'無効なURLです'});
        const input = await getBody(req,512);
        const place = action === 'furniture_place';
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).length !== (place ? 1 : 0) ||
            (place && (!Object.hasOwn(input,'item') || !['monitor','comparison_desk'].includes(input.item))))
          return json(res,400,{error:'家具を確認してください'});
        const result = await store.exclusive(()=>command(place ? {action,item:input.item} : {action}));
        return json(res,result.error ? 409 : 200,result);
      }
      const input = await getBody(req,512);
      const interval=input?.interval;
      if (!/^v7-fixed-12-v1\/(0[1-9]|1[0-2])$/.test(interval) ||
          Object.keys(input).sort().join() !== (action==='read'?'ids,interval':'interval'))
        return json(res,400,{error:'区間を確認してください'});
      const result = await store.exclusive(async()=>{
        if(action!=='read')return command({action,interval});
        const ids=input.ids;
        if(!Array.isArray(ids)||ids.length!==2||ids[0]===ids[1])
          throw Object.assign(Error('異なる登録キャラを選んでください'),{status:400});
        if(!ids.every(id=>typeof id==='string' && /^cp_[a-f0-9]{32}$/.test(id)))
          throw Object.assign(Error('登録キャラを確認してください'),{status:409});
        const existing=await command({action:'inspect',interval});
        if(existing.error || existing.comparison)return existing;
        const entries=await registered();
        const baseline=await defaultModel();
        const actors=[];
        for(const id of ids){
          const entry=entries.find(e=>e.generated_id===id);
          if(!entry)throw Object.assign(Error('登録キャラを確認してください'),{status:409});
          const saved=await store.read(id);
          actors.push({id,name:entry.name,revision:saved.revision,
            parameters:saved.parameters??entry.initial_parameters??baseline});
        }
        // The Python pin stores these effective parameters with the forecast.
        return command({action,interval,actors:await effectiveActors(actors)});
      });
      return json(res,result.error?409:200,result);
    } catch (err) {
      return json(res,err.status ?? 503,{error:err.status ? err.message : '登録素材または予測を確認できません'});
    }
  };
}
