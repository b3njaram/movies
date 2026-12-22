// Documented browser-player interfaces. No page inspection, token extraction,
// proxying, or attempts to defeat a provider's own access restrictions.
// These are opt-in and require an explicit authorized title scope.
const PRESETS=[
  {id:'vidrift',name:'VidRift',origin:'https://embed.vidrift.net',mode:'automatic',protocol:'vidrift',docs:'https://vidrift.net/docs/'},
  {id:'vidlove',name:'Vidlove',origin:'https://player.vidlove.cc',mode:'automatic',protocol:'vidlove',docs:'https://vidlove.cc/'},
  {id:'vidsrc',name:'VidSrc',origin:'https://vidsrc.sh',mode:'automatic',protocol:'vidsrc',requiresGesture:true,docs:'https://vidsrc.sh/vidsrc/docs/'},
  {id:'vidfast',name:'VidFast',origin:'https://player.vidfast.vc',mode:'automatic',protocol:'vidfast',experimental:true,docs:'https://vidfast.vc/'},
  {id:'vidnest',name:'VidNest',origin:'https://vidnest.fun',mode:'automatic',protocol:'vidnest',experimental:true,docs:'https://vidnest.fun/'},
  {id:'devideosrc',name:'DeVideoSrc',origin:'https://devideosrc.co',mode:'automatic',protocol:'devideosrc',experimental:true,docs:'https://devideosrc.co/docs',requiresImdb:true},
  {id:'aether',name:'Aether',mode:'adapter'},
  {id:'frembed',name:'Frembed',mode:'adapter'},
  {id:'kinohub',name:'KinoHub',mode:'adapter'},
  {id:'hianime',name:'HiAnime',mode:'adapter'}
];
const recognized=new Map(PRESETS.map(p=>[p.id,p]));
const keyPattern=/^(?:movie:[1-9]\d*|tv:[1-9]\d*:s(?:0|[1-9]\d*)e[1-9]\d*)$/;
const imdbPattern=/^tt\d{5,12}$/;
export function playerPresets(){
  // No URL patterns or credentials need to be placed in client-side settings.
  return PRESETS.map(({id,name,mode,requiresImdb=false,requiresGesture=false,experimental=false})=>({id,name,mode,requiresImdb,requiresGesture,experimental,directAdapter:true}));
}
export function validateWebProviders(providers){
  if(providers===undefined)return;
  const bad=()=>{throw Object.assign(new Error('Invalid web player configuration or authorized title scope.'),{status:400});};
  if(!Array.isArray(providers)||providers.length>PRESETS.length)bad();
  const ids=new Set();
  for(const entry of providers){
    const p=recognized.get(entry?.id);
    if(!p||p.mode==='adapter'||ids.has(p.id)||entry.authorized!==true)bad();
    ids.add(p.id);
    if(!Array.isArray(entry.titles)||!entry.titles.length||entry.titles.length>1000||
      !entry.titles.every(key=>typeof key==='string'&&key.length<100&&keyPattern.test(key)))bad();
    if(p.requiresImdb){
      if(entry.imdb!==undefined&&(entry.imdb===null||typeof entry.imdb!=='object'||Array.isArray(entry.imdb)||
        Object.entries(entry.imdb).some(([key,value])=>!entry.titles.includes(key)||!imdbPattern.test(value))))bad();
    }
  }
}
function playerUrl(p,target,lang,imdb){
  const tv=target.type==='tv';
  const suffix=tv?`tv/${target.tmdbId}/${target.season}/${target.episode}`:`movie/${target.tmdbId}`;
  if(p.id==='devideosrc'){
    if(!imdbPattern.test(imdb||''))return null;
    const route=tv?`serial/${imdb}/${target.season}/${target.episode}`:`movie/${imdb}`;
    const url=new URL('/custom/'+route,p.origin);
    url.searchParams.set('autoplay','1');
    return url;
  }
  const embed=['vidrift','vidlove','vidsrc'].includes(p.id);
  const url=new URL((embed?'/embed/':'/')+suffix,p.origin);
  if(p.id==='vidrift'){
    url.searchParams.set('hide','next,episodes,cast');
    url.searchParams.set('sub',lang);
  }else if(p.id==='vidlove'){
    url.searchParams.set('autoplay','true');
    url.searchParams.set('autonext','false');
    url.searchParams.set('hideautonext','true');
    url.searchParams.set('hidenextbutton','true');
  }else if(p.id==='vidsrc'){
    url.searchParams.set('autoplay','1');
    url.searchParams.set('autonext','0');
    url.searchParams.set('ds_lang',lang);
  }else if(p.id==='vidfast'){
    url.searchParams.set('autoPlay','true');
    url.searchParams.set('sub',lang);
    url.searchParams.set('autoNext','false');
    url.searchParams.set('nextButton','false');
  }else if(p.id==='vidnest'){
    url.searchParams.set('prevepisode','hide');
    url.searchParams.set('nextepisode','hide');
  }
  return url;
}
export function needsImdb(config,target,adult){
  if(!adult)return false;
  try{validateWebProviders(config?.webProviders);}catch{return false;}
  return (config?.webProviders||[]).some(p=>p.id==='devideosrc'&&p.titles.includes(target.contentKey)&&!p.imdb?.[target.contentKey]);
}
export function resolveWebProviders(config,target,lang,adult,imdbId){
  if(!adult)return [];
  try{validateWebProviders(config?.webProviders);}catch{return [];}
  return (config?.webProviders||[]).flatMap(entry=>{
    if(!entry.titles.includes(target.contentKey))return [];
    const p=recognized.get(entry.id);
    const url=playerUrl(p,target,lang,entry.imdb?.[target.contentKey]||imdbId);
    if(!url)return [];
    const link=`web:${p.id}:${target.contentKey}`;
    return [{id:link,link,kind:'web',format:'embed',streamUrl:url.href,contentKey:target.contentKey,
      providerId:p.id,protocol:p.protocol,autoEligible:p.mode==='automatic',
      title:p.name,indexer:p.name,source:'WEB PLAYER',quality:'Auto',
      experimental:!!p.experimental,requiresGesture:!!p.requiresGesture,
      score:p.requiresGesture?10:p.experimental?20:100}];
  });
}
