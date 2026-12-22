export const isWebSource=source=>source?.kind==='web';
export const isExternalSource=source=>source?.kind==='http'||isWebSource(source);
export const WEB_ATTEMPTS=2;
export function webCandidates(sources,failed,ranked,key){
  return ranked((sources||[]).filter(s=>isWebSource(s)&&s.autoEligible&&s.contentKey===key&&!failed.has(s.link)))
    .slice(0,Math.max(0,WEB_ATTEMPTS-[...failed].filter(x=>String(x).startsWith('web:')).length));
}
const origins={vidrift:'https://embed.vidrift.net',vidlove:'https://player.vidlove.cc',vidsrc:'https://vidsrc.sh',
  vidfast:'https://player.vidfast.vc',vidnest:'https://vidnest.fun',devideosrc:'https://devideosrc.co'};
export function webUrl(source,resume=0){
  try{
    const u=new URL(source.streamUrl);
    if(u.origin!==origins[source.providerId]||u.username||u.password||u.hash)return null;
    if(resume>0&&(source.providerId==='vidsrc'||source.providerId==='vidnest'))u.searchParams.set('startAt',String(Math.floor(resume)));
    return u;
  }catch{return null;}
}
function exactTitle(data,spec){
  if(!data||String(data.tmdbId)!==String(spec.tmdbId)||data.mediaType!==spec.type)return false;
  return spec.type!=='tv'||String(data.season)===String(spec.season)&&String(data.episode)===String(spec.episode);
}
function normalized(event,time,duration) {
  if(!['play','pause','progress','seeked','ended','error'].includes(event))return null;
  if(event==='error')return {event};
  if(!Number.isFinite(time)||time<0||time>86400)return null;
  if(duration!==undefined&&(!Number.isFinite(duration)||duration<=0||duration>86400||time>duration+2))return null;
  return {event,time,duration};
}
// Only messages from the exact iframe and configured HTTPS origin are
// accepted, and only for the requested title / episode. Provider data is not
// allowed to change the title, redirect StreamHub or issue API commands.
export function decodeWebMessage(message,frame,source,spec){
  if(!frame||message.source!==frame||message.origin!==origins[source.providerId])return null;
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
    const event=map[data.type];
    if(event==='ended')return {event};
    return normalized(event,data.currentTime,data.duration);
  }
  if(data.type!=='PLAYER_EVENT')return null;
  const d=data.data;
  if(source.protocol==='vidlove'){
    if(!exactTitle(d,spec))return null;
    const map={play:'play',pause:'pause',seeked:'seeked',timeupdate:'progress',ended:'ended'};
    return normalized(map[d.event],d.currentTime,d.duration);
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
  return null;
}
