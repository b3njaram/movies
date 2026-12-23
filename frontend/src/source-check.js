import {contentKeyOf} from './utils.js';
import {attachHls,isHttpSource} from './http-playback.js';
import {isWebSource} from './web-playback.js';
// Keep background media checks sequential across all source pickers in this tab.
let tail = Promise.resolve();
export function serialSourceCheck(signal, run) {
  const next = tail.then(() => { if (!signal.aborted) return run(); });
  tail = next.catch(() => {});
  return next;
}

const audioMime = {
  aac:'audio/mp4; codecs="mp4a.40.2"', mp3:'audio/mpeg',
  opus:'audio/webm; codecs="opus"', vorbis:'audio/webm; codecs="vorbis"',
  flac:'audio/flac', ac3:'audio/mp4; codecs="ac-3"', eac3:'audio/mp4; codecs="ec-3"'
};
export function audioSupported(info, video) {
  const codec = info?.tracks?.[info.defaultTrack ?? 0]?.codec;
  try { return !!audioMime[codec] && !!video.canPlayType(audioMime[codec]); }
  catch { return false; }
}
async function boundedApi(api, path, options, signal, ms) {
  if (signal.aborted) throw new DOMException('Aborted','AbortError');
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, {once:true});
  const timer = setTimeout(abort, ms);
  try { return await api(path,{...options,signal:controller.signal}); }
  finally { clearTimeout(timer); signal.removeEventListener('abort',abort); }
}

// A muted media element uses the real browser decoder and same streaming URL
// as the player. It is torn down immediately on success, timeout or cancellation.
export function testVideoSample(url, signal, {doc=document, timeout=20000,format=null}={}) {
  if (signal.aborted) return Promise.resolve('uncertain');
  return new Promise(resolve=>{
    const video=doc.createElement('video');
    video.muted=true;video.defaultMuted=true;video.playsInline=true;
    video.preload='auto';video.setAttribute('aria-hidden','true');
    video.style.cssText='position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;';
    let done=false, timer, tick,detach=()=>{};
    const finish=result=>{
      if(done)return;done=true;
      clearTimeout(timer);clearInterval(tick);
      signal.removeEventListener('abort',abort);
      video.removeEventListener('error',failed);
      video.removeEventListener('loadedmetadata',playSample);
      detach();
      try{video.pause();video.removeAttribute('src');video.load();}catch{}
      video.remove();resolve(result);
    };
    const abort=()=>finish('uncertain'), failed=()=>finish('failed');
    const playSample=()=>Promise.resolve(video.play()).catch(e=>finish(e?.name==='NotAllowedError'||e?.name==='AbortError'?'uncertain':'failed'));
    signal.addEventListener('abort',abort,{once:true});
    video.addEventListener('error',failed,{once:true});
    timer=setTimeout(()=>finish('uncertain'),timeout);
    tick=setInterval(()=>{
      if(video.videoWidth>0 && video.currentTime>=1 && video.readyState>=2){
        const quality=video.getVideoPlaybackQuality?.();
        if(!quality || quality.totalVideoFrames>0)finish('played');
      }
    },250);
    try{
      doc.body.appendChild(video);
      if(format==='hls'){
        video.addEventListener('loadedmetadata',playSample,{once:true});
        detach=attachHls(video,url,{onFatal:failed});
      }else{video.src=url;playSample();}
    }catch{finish('uncertain');}
  });
}

// Use container audio-track metadata, never subtitle tracks or filename guesses.
const languageCodes={en:'en',eng:'en',english:'en',de:'de',ger:'de',deu:'de',german:'de',deutsch:'de',es:'es',spa:'es',spanish:'es',ja:'ja',jpn:'ja',japanese:'ja',fr:'fr',fre:'fr',fra:'fr',it:'it',ita:'it',pt:'pt',por:'pt',ru:'ru',rus:'ru',ko:'ko',kor:'ko',zh:'zh',chi:'zh',zho:'zh',hi:'hi',hin:'hi',pl:'pl',pol:'pl',tr:'tr',tur:'tr'};
export function audioLanguages(info){
  if(!info||!Array.isArray(info.tracks)||!info.tracks.length)return null;
  const known=[];
  for(const track of info.tracks){
    const raw=String(track.lang||'').trim().toLowerCase();
    const code=raw==='es-419'||raw==='es-mx'?'es-lat':languageCodes[raw]||languageCodes[raw.split('-')[0]];
    if(code&&!known.includes(code))known.push(code);
  }
  return known.length?known:['unknown'];
}
export function applyProbedLanguage(source, check, preference){
  if(!check?.languages)return source;
  const langs=check.languages;
  const label=langs.map(l=>l==='unknown'?'UNKNOWN':l==='es-lat'?'ES·LAT':l.toUpperCase()).join('+');
  const preferred=langs.some(l=>preference==='es'?l.startsWith('es'):l==='en');
  const match=preferred?'preferred':langs.includes('unknown')?'unknown':'other';
  const scoreFor=m=>({preferred:35,ok:5,unknown:-45,other:-120}[m]??0);
  return {...source,lang:label,langs,langMatch:match,langAssumed:match==='unknown',langProbed:true,score:(source.score||0)-scoreFor(source.langMatch)+scoreFor(match)};
}
export async function scanSource(source,spec,{api,base='',signal,testSample=testVideoSample,createVideo=()=>document.createElement('video')}){
  if(isWebSource(source))return {state:'uncertain',reason:'External playback can only be verified in the visible player.'};
  if(isHttpSource(source)){
    const result=await testSample(source.streamUrl,signal,{format:source.format,timeout:12000});
    return result==='played'?{state:'direct',reason:'Video played; audio not verified'}:
      result==='failed'?{state:'failed',reason:'No video decoded'}:{state:'uncertain',reason:'Test timed out or autoplay was blocked'};
  }
  let data;
  try{
    data=await boundedApi(api,'/api/stream',{method:'POST',body:{link:source.link,season:spec.season,episode:spec.episode,contentKey:contentKeyOf(spec),checkOnly:true}},signal,65000);
  }catch(e){return {state:'uncertain',reason:'Could not connect to source'};}
  if(signal.aborted)return {state:'uncertain'};
  let info=null;
  try{
    info=await boundedApi(api,`/api/audiofix/probe?hash=${encodeURIComponent(data.hash)}&index=${data.fileIndex}`,{},signal,25000);
  }catch{}
  if(signal.aborted)return {state:'uncertain'};
  const languages=audioLanguages(info);
  const audioOK=audioSupported(info,createVideo());
  const repair=async()=>testSample(`${base}/api/audiofix/stream?hash=${encodeURIComponent(data.hash)}&index=${data.fileIndex}&t=0&a=${info.defaultTrack??0}`,signal,{timeout:30000});
  // The ordinary player prefers audio repair/remux for MKV and incompatible audio.
  let repairResult=null;
  if(info?.canFix && (/\.mkv$/i.test(data.fileName||'') || !audioOK || info.needsFix)){
    repairResult=await repair();
    if(repairResult==='played')return {state:'repair',languages};
  }
  if(signal.aborted)return {state:'uncertain'};
  const direct=await testSample(data.streamUrl,signal);
  if(direct==='played' && audioOK)return {state:'direct',languages,reason:'Audio codec supported (muted test)'};
  if(!signal.aborted && info?.canFix && repairResult===null && direct!=='played'){
    repairResult=await repair();
    if(repairResult==='played')return {state:'repair',languages};
  }
  if(direct==='played')return {state:'uncertain',languages,reason:'Video played; audio not verified'};
  return direct==='failed' && (!info?.canFix || repairResult==='failed')
    ? {state:'failed',languages,reason:'No video decoded'}
    : {state:'uncertain',languages,reason:'Test timed out or autoplay was blocked'};
}
