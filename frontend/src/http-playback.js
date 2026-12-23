// Direct media is loaded in the actual HTML video element, not an iframe or
// per-viewer browser process. Native HLS is preferred; hls.js is lazy-loaded
// only for browsers using Media Source Extensions.
export const isHttpSource = source => source?.kind === 'http';
export const HTTP_ATTEMPTS = 10;
export function httpCandidates(sources, failed, ranked, key) {
  const sorted=ranked((sources||[]).filter(s=>isHttpSource(s)&&s.contentKey===key&&!failed.has(s.link)));
  const used=new Set((sources||[]).filter(s=>failed.has(s.link)&&s.providerId).map(s=>s.providerId)),first=[],rest=[];
  for(const s of sorted){const id=s.providerId||s.link; (used.has(id)?rest:first).push(s);used.add(id);}
  // One candidate per provider first, rather than exhausting the same host.
  return [...first,...rest].slice(0, Math.max(0,HTTP_ATTEMPTS-[...failed].filter(s=>String(s).startsWith('http:')).length));
}
export function sourceQuery(spec) {
  const params = new URLSearchParams({type:spec.type,title:spec.title||''});
  if(spec.year)params.set('year',spec.year);
  if(spec.tmdbId)params.set('tmdbId',spec.tmdbId);
  if(spec.season!=null){params.set('season',spec.season);params.set('episode',spec.episode);}
  return params;
}
export function hasCatalogId(spec) {
  return Boolean(spec.tmdbId&&(spec.type==='movie'||spec.type==='tv'&&spec.season!=null&&spec.episode!=null));
}
export async function discoverHttp(api,spec,signal) {
  if(!hasCatalogId(spec))return {results:[],skipped:[],configured:0};
  const params=sourceQuery(spec);
  if(typeof window!=='undefined'&&window.streamHubDesktop?.version)params.set('desktop','1');
  return api('/api/sources/http?'+params,{signal});
}

// Optional injection keeps the native and MSE paths testable without DOM or
// network. This returns a synchronous cleanup even while the module loads.
export function attachHls(video,url,{onFatal=()=>{},quality='auto',language='en',load=()=>import('hls.js')}={}) {
  let closed=false,engine=null,reported=false;
  const fail=()=>{if(!closed&&!reported){reported=true;onFatal();}};
  if(video.canPlayType?.('application/vnd.apple.mpegurl')||video.canPlayType?.('application/x-mpegURL')){
    const preferNativeAudio=()=>{
      const tracks=Array.from(video.audioTracks||[]);
      const preferred=tracks.find(a=>String(a.language||'').toLowerCase().split('-')[0]===language);
      if(preferred)for(const track of tracks)track.enabled=track===preferred;
    };
    video.addEventListener?.('loadedmetadata',preferNativeAudio);
    video.audioTracks?.addEventListener?.('addtrack',preferNativeAudio);
    video.src=url;
    return ()=>{closed=true;video.removeEventListener?.('loadedmetadata',preferNativeAudio);video.audioTracks?.removeEventListener?.('addtrack',preferNativeAudio);};
  }
  Promise.resolve().then(load).then(({default:Hls})=>{
    if(closed)return;
    if(!Hls.isSupported()){fail();return;}
    engine=new Hls({capLevelToPlayerSize:true,maxBufferLength:30,backBufferLength:30});
    const cap=()=> {
      const height=parseInt(quality,10);
      if(!Number.isFinite(height))return;
      const levels=engine.levels||[];
      const allowed=levels.map((l,i)=>({l,i})).filter(({l})=>l.height&&l.height<=height);
      if(allowed.length)engine.autoLevelCapping=allowed.at(-1).i;
    };
    const preferAudio=()=>{
      const tracks=engine.audioTracks||[];
      const want=tracks.findIndex(a=>String(a.lang||'').toLowerCase().split('-')[0]===language);
      if(want>=0&&engine.audioTrack!==want)engine.audioTrack=want;
    };
    engine.on(Hls.Events.ERROR,(_,e)=>{if(e?.fatal)fail();});
    engine.on(Hls.Events.MANIFEST_PARSED,cap);
    engine.on(Hls.Events.AUDIO_TRACKS_UPDATED,preferAudio);
    engine.on(Hls.Events.MEDIA_ATTACHED,()=>{if(!closed)engine.loadSource(url);});
    engine.attachMedia(video);
  }).catch(fail);
  return ()=>{closed=true;engine?.destroy();};
}

// Distinguish source absence from discovery failure and an outdated backend.
// Keep the result metadata separate from candidate objects and sensitive URLs.
export function httpDiscoveryStatus(result,error=null){
  if(error){
    if([404,405].includes(error.status))return {code:'unsupported',count:0};
    if([401,403].includes(error.status))return {code:'restricted',count:0};
    return {code:'failed',count:0};
  }
  if(!result)return null;
  const count=Array.isArray(result.results)?result.results.filter(s=>['http','web'].includes(s?.kind)).length:0;
  const legacy=Boolean(globalThis.window?.streamHubDesktop?.version&&result.desktopApi!==1);
  const configured=Number.isFinite(result.configured)?result.configured:null;
  if(count)return {code:'found',count,legacy};
  if(result.configuration==='restricted')return {code:'restricted',count,legacy};
  if(result.configuration==='busy')return {code:'busy',count,legacy};
  if(result.configuration==='invalid')return {code:'invalid',count,legacy};
  if(configured===0||result.configuration==='unconfigured')return {code:'unconfigured',count,legacy};
  if(result.skipped?.length)return {code:'failed',count,legacy};
  return {code:'no-match',count,legacy};
}
export function httpStatusMessage(status){
  if(!status)return '';
  return {
    unsupported:'This server does not support HTTP source discovery.',
    restricted:'HTTP discovery is unavailable for the active profile.',
    failed:'HTTP provider discovery failed. Check your server and provider connections.',
    busy:'HTTP provider discovery is busy. Try again in a moment.',
    invalid:'Optional provider configuration is invalid. Check server settings.',
    unconfigured:'No enabled HTTP or web sources. Torrent fallback is being used.',
    'no-match':'No configured HTTP or web provider returned a matching source for this title.',
    found:'HTTP/web candidates found: {count}'
  }[status.code]||'';
}
