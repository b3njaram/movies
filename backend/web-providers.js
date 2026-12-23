// Documented browser-player interfaces. No page inspection, token extraction,
// proxying, or attempts to defeat a provider's own access restrictions.
// Built-in coordinate routes can be discovered automatically. Legacy scoped
// settings remain readable for operators who opt out of the defaults. No
// permission, upstream account or availability is implied by discovery.

const PRESETS=[
  {id:'vidrift',name:'VidRift',origin:'https://embed.vidrift.net',mode:'automatic',protocol:'vidrift',docs:'https://vidrift.net/docs/'},
  {id:'vidlove',name:'Vidlove',origin:'https://player.vidlove.cc',mode:'automatic',protocol:'vidlove',docs:'https://vidlove.cc/'},
  {id:'vidsrc',name:'VidSrc',origin:'https://vidsrc.sh',mode:'automatic',protocol:'vidsrc',requiresGesture:true,docs:'https://vidsrc.sh/vidsrc/docs/'},
  {id:'vidfast',name:'VidFast',origin:'https://player.vidfast.vc',mode:'automatic',protocol:'vidfast',experimental:true,docs:'https://vidfast.vc/'},
  {id:'vidnest',name:'VidNest',origin:'https://vidnest.fun',mode:'automatic',protocol:'vidnest',experimental:true,docs:'https://vidnest.fun/'},
  {id:'devideosrc',name:'DeVideoSrc',origin:'https://devideosrc.co',mode:'automatic',protocol:'devideosrc',experimental:true,docs:'https://devideosrc.co/docs',requiresImdb:true},
  {id:'aether',name:'Aether',origin:'https://aether.ist',mode:'desktop',protocol:'none',experimental:true},
  {id:'frembed',name:'Frembed',origin:'https://frembed.cv',mode:'desktop',protocol:'none',experimental:true},
  {id:'kinohub',name:'KinoHub',origin:'https://on.kinohub.vip',mode:'desktop',protocol:'none',experimental:true,movieOnly:true,requiresKinopoisk:true},
  {id:'hianime',name:'HiAnime',mode:'desktop',protocol:'none',experimental:true,requiresWatch:true}
];
const recognized=new Map(PRESETS.map(p=>[p.id,p]));
const keyPattern=/^(?:movie:[1-9]\d*|tv:[1-9]\d*:s(?:0|[1-9]\d*)e[1-9]\d*)$/;
const seasonScope=/^tv:[1-9]\d*:s(?:0|[1-9]\d*)$/;
const seriesScope=/^tv:[1-9]\d*$/;
const scopePattern=key=>keyPattern.test(key)||seasonScope.test(key)||seriesScope.test(key);
const scopeKeys=target=>[target.contentKey,...(target.type==='tv'?[`tv:${target.tmdbId}:s${target.season}`,`tv:${target.tmdbId}`]:[])];
const includesTarget=(entry,target)=>entry.catalogAuthorized===true||scopeKeys(target).some(key=>entry.titles.includes(key));
const lookupScoped=(values,target)=>scopeKeys(target).map(key=>values?.[key]).find(v=>v!=null);
const imdbPattern=/^tt\d{5,12}$/;
const kpPattern=/^[1-9]\d{0,11}$/;
function watchUrl(value,key){
  try{
    const u=new URL(value);
    if(typeof value!=='string'||value.length>2048||!['https://hianime.at','https://hianime.fm','https://hianimez.app'].includes(u.origin)||
      u.username||u.password||u.port||u.hash||!/^\/watch\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname)||
      key.startsWith('tv:')&&!/^\d+$/.test(u.searchParams.get('ep')||''))return null;
    return u;
  }catch{return null;}
}
export function playerPresets(){
  // No URL patterns or credentials need to be placed in client-side settings.
  return PRESETS.map(({id,name,mode,requiresImdb=false,requiresGesture=false,experimental=false,movieOnly=false,requiresKinopoisk=false,requiresWatch=false})=>({id,name,mode,requiresImdb,requiresGesture,experimental,movieOnly,requiresKinopoisk,requiresWatch,directAdapter:true}));
}
export function validateWebProviders(providers){
  if(providers===undefined)return;
  const bad=()=>{throw Object.assign(new Error('Invalid web player configuration or authorized title scope.'),{status:400});};
  if(!Array.isArray(providers)||providers.length>PRESETS.length)bad();
  const ids=new Set();
  for(const entry of providers){
    const p=recognized.get(entry?.id);
    if(!p||ids.has(p.id)||entry.authorized!==true)bad();
    ids.add(p.id);
    if(entry.catalogAuthorized!==undefined&&typeof entry.catalogAuthorized!=='boolean')bad();
    if(entry.catalogAuthorized===true&&p.requiresWatch)bad();
    if(!Array.isArray(entry.titles)||!entry.catalogAuthorized&&!entry.titles.length||entry.titles.length>1000||
      !entry.titles.every(key=>typeof key==='string'&&key.length<100&&(p.requiresWatch?keyPattern.test(key):scopePattern(key))))bad();
    if(p.requiresKinopoisk&&entry.kinopoisk!==undefined){
      if(!entry.kinopoisk||typeof entry.kinopoisk!=='object'||Array.isArray(entry.kinopoisk)||
        Object.entries(entry.kinopoisk).some(([key,value])=>!entry.titles.includes(key)||!key.startsWith('movie:')||!kpPattern.test(String(value))))bad();
    }
    if(p.requiresWatch){
      if(!entry.watch||typeof entry.watch!=='object'||Array.isArray(entry.watch)||
        !entry.titles.every(key=>watchUrl(entry.watch[key],key))||
        Object.keys(entry.watch).some(key=>!entry.titles.includes(key)))bad();
    }
    if(p.requiresImdb){
      if(entry.imdb!==undefined&&(entry.imdb===null||typeof entry.imdb!=='object'||Array.isArray(entry.imdb)||
        Object.entries(entry.imdb).some(([key,value])=>!entry.titles.includes(key)||!imdbPattern.test(value))))bad();
    }
  }
}
function playerUrl(p,target,lang,imdb,kp,watch){
  const tv=target.type==='tv';
  const suffix=tv?`tv/${target.tmdbId}/${target.season}/${target.episode}`:`movie/${target.tmdbId}`;
  if(p.id==='hianime')return watchUrl(watch,target.contentKey);
  if(p.id==='kinohub')return !tv&&kpPattern.test(String(kp||''))?new URL('/movie/'+kp,p.origin):null;
  if(p.id==='aether')return new URL(tv?`/media/tmdb-tv-${target.tmdbId}/${target.season}/${target.episode}`:`/media/tmdb-movie-${target.tmdbId}`,p.origin);
  if(p.id==='frembed'){
    const url=new URL(tv?`/embed/serie/${target.tmdbId}`:`/embed/movie/${target.tmdbId}`,p.origin);
    if(tv){url.searchParams.set('sa',target.season);url.searchParams.set('epi',target.episode);}
    return url;
  }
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
// Automatic discovery uses the fixed preset definitions, never caller-supplied
// hosts or fabricated permission fields. Legacy configuration only contributes
// existing external-ID mappings; it does not require individual title entries.
export function activeWebProviders(config,{automatic=false,desktop=false}={}){
  try{validateWebProviders(config?.webProviders);}catch{return [];}
  const saved=config?.webProviders||[];
  const entries=automatic?PRESETS.filter(p=>!p.requiresWatch).map(p=>saved.find(e=>e.id===p.id)||{id:p.id,titles:[]}):saved;
  return entries.filter(e=>desktop||recognized.get(e.id)?.mode!=='desktop');
}
export function needsImdb(config,target,adult,{automatic=false,desktop=false}={}){
  if(!adult)return false;
  return activeWebProviders(config,{automatic,desktop}).some(p=>p.id==='devideosrc'&&(automatic||includesTarget(p,target))&&!lookupScoped(p.imdb,target));
}
export function needsKinopoisk(config,target,adult,desktop,{automatic=false}={}){
  if(!adult||!desktop||target.type!=='movie')return false;
  return activeWebProviders(config,{automatic,desktop}).some(p=>p.id==='kinohub'&&(automatic||includesTarget(p,target))&&!lookupScoped(p.kinopoisk,target));
}
export function resolveWebProviders(config,target,lang,adult,imdbId,{desktop=false,kinopoiskId=null,automatic=false}={}){
  if(!adult)return [];
  return activeWebProviders(config,{automatic,desktop}).flatMap(entry=>{
    if(!automatic&&!includesTarget(entry,target))return [];
    const p=recognized.get(entry.id);
    const url=playerUrl(p,target,lang,lookupScoped(entry.imdb,target)||imdbId,lookupScoped(entry.kinopoisk,target)||kinopoiskId,entry.watch?.[target.contentKey]);
    if(!url)return [];
    const link=`web:${p.id}:${target.contentKey}`;
    return [{id:link,link,kind:'web',format:'embed',streamUrl:url.href,contentKey:target.contentKey,
      providerId:p.id,protocol:p.protocol,autoEligible:!(target.type==='tv'&&p.protocol==='none'),desktopOnly:p.mode==='desktop',
      title:p.name,indexer:p.name,source:'WEB PLAYER',quality:'Auto',
      experimental:!!p.experimental,requiresGesture:!!p.requiresGesture,
      score:p.requiresGesture?10:p.experimental?20:100}];
  });
}
