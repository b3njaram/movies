export const isWebSource=source=>source?.kind==='web';
export const isExternalSource=source=>source?.kind==='http'||isWebSource(source);
export const WEB_ATTEMPTS=10;
export function webCandidates(sources,failed,ranked,key){
  return ranked((sources||[]).filter(s=>isWebSource(s)&&s.autoEligible&&(!s.desktopOnly||globalThis.window?.streamHubDesktop?.version)&&s.contentKey===key&&!failed.has(s.link)))
    .slice(0,Math.max(0,WEB_ATTEMPTS-[...failed].filter(x=>String(x).startsWith('web:')).length));
}
const origins={vidrift:'https://embed.vidrift.net',vidlove:'https://player.vidlove.cc',vidsrc:'https://vidsrc.sh',
  vidfast:'https://player.vidfast.vc',vidnest:'https://vidnest.fun',devideosrc:'https://devideosrc.co'};
const protocols=Object.keys(origins);
export function webUrl(source,resume=0){
  try{
    const u=new URL(source.streamUrl);
    if(!protocols.includes(source.providerId)||u.origin!==origins[source.providerId]||u.username||u.password||u.hash)return null;
    if(resume>0&&['vidsrc','vidnest','vidfast'].includes(source.providerId))u.searchParams.set('startAt',String(Math.floor(resume)));
    return u;
  }catch{return null;}
}
function exactTitle(data,spec){
  if(!data||String(data.tmdbId)!==String(spec.tmdbId)||data.mediaType!==spec.type)return false;
  return spec.type!=='tv'||String(data.season)===String(spec.season)&&String(data.episode)===String(spec.episode);
}
function normalized(event,time,duration) {
  if(!['play','pause','progress','seeked','ended','error','ready'].includes(event))return null;
  if(['error','ready','ended'].includes(event))return {event};
  if(!Number.isFinite(time)||time<0||time>86400)return null;
  if(duration!==undefined&&(!Number.isFinite(duration)||duration<=0||duration>86400||time>duration+2))return null;
  return {event,time,duration};
}
const standardEvents={play:'play',pause:'pause',seeked:'seeked',timeupdate:'progress',ended:'ended',error:'error'};
// Some documented player events omit the title identity. They may establish
// liveness in the requested frame, but must not update durable watch progress
// or auto-advance episodes. Explicit identities that mismatch are rejected.
function optionalIdentity(data,spec){
  if(data?.tmdbId!==undefined||data?.mediaType!==undefined||data?.season!==undefined||data?.episode!==undefined)
    return exactTitle(data,spec)?true:null;
  return false;
}
function withIdentity(result,verified){
  return !result||verified===null?null:verified?result:{...result,unverifiedTitle:true};
}
export function decodeWebMessage(message,frame,source,spec){
  if(!frame||message.source!==frame||message.origin!==origins[source.providerId]||source.protocol!==source.providerId)return null;
  let data=message.data;
  if(typeof data==='string'){
    if(data.length>12000)return null;
    try{data=JSON.parse(data);}catch{return null;}
  }
  if(!data||typeof data!=='object')return null;
  if(source.protocol==='vidrift'){
    if(!exactTitle(data,spec))return null;
    const map={'vidrift:progress':'progress','vidrift:paused':'pause','vidrift:unpaused':'play',
      'vidrift:ended':'ended','vidrift:wont-play':'error','vidrift:unreleased':'error'};
    return normalized(map[data.type],data.currentTime,data.duration);
  }
  if(source.protocol==='devideosrc'){
    const map={'meinecloud:ready':'ready','meinecloud:error':'error','meinecloud:play':'play','meinecloud:pause':'pause',
      'meinecloud:seeked':'seeked','meinecloud:timeupdate':'progress','meinecloud:ended':'ended'};
    const d=data.data&&typeof data.data==='object'?data.data:data;
    return withIdentity(normalized(map[data.type],d.currentTime,d.duration),optionalIdentity(d,spec));
  }
  if(data.type!=='PLAYER_EVENT')return null;
  const d=data.data;
  if(!d||typeof d!=='object')return null;
  if(source.protocol==='vidlove'||source.protocol==='vidfast'){
    if(!exactTitle(d,spec))return null;
    return normalized(standardEvents[d.event],d.currentTime,d.duration);
  }
  if(source.protocol==='vidnest'){
    return withIdentity(normalized(standardEvents[d.event],d.currentTime,d.duration),optionalIdentity(d,spec));
  }
  if(source.protocol==='vidsrc'){
    const info=d?.player_info;
    if(!exactTitle({...info,tmdbId:info?.tmdb},spec))return null;
    const map={playing:'progress',paused:'pause',completed:'ended',seeked:'seeked'};
    return normalized(map[d.player_status],d.player_progress,d.player_duration);
  }
  return null;
}
export function resumeMessage(source,time){
  if(!(time>0))return null;
  if(source.protocol==='vidrift')return {type:'vidrift:resume',currentTime:time};
  if(source.protocol==='vidlove')return {type:'SET_TIME',time};
  if(source.protocol==='vidfast')return {command:'seek',time};
  if(source.protocol==='devideosrc')return {type:'meinecloud:command',command:'seek',args:[time]};
  return null;
}
export const externalStartupMs=source=>source?.requiresGesture?15000:source?.experimental?14000:24000;
