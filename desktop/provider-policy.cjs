'use strict';
const providers=Object.freeze({
  vidrift:'https://embed.vidrift.net',vidlove:'https://player.vidlove.cc',vidsrc:'https://vidsrc.sh',
  vidfast:'https://player.vidfast.vc',vidnest:'https://vidnest.fun',devideosrc:'https://devideosrc.co',
  aether:'https://aether.ist',frembed:'https://frembed.cv',kinohub:'https://on.kinohub.vip'
});
const animeOrigins=new Set(['https://hianime.at','https://hianime.fm','https://hianimez.app']);
function targetFrom(spec){
  const type=spec?.type,id=Number(spec?.tmdbId),season=Number(spec?.season),episode=Number(spec?.episode);
  if(!['movie','tv'].includes(type)||!Number.isSafeInteger(id)||id<1)throw Error('Invalid title.');
  if(type==='tv'&&(!Number.isSafeInteger(season)||season<0||season>9999||!Number.isSafeInteger(episode)||episode<1||episode>99999))throw Error('Invalid episode.');
  return {type,tmdbId:id,season:type==='tv'?season:null,episode:type==='tv'?episode:null,
    contentKey:type==='tv'?`tv:${id}:s${season}e${episode}`:`movie:${id}`};
}
function playerUrl(source,spec,resume=0){
  const t=targetFrom(spec);
  if(source?.kind!=='web'||source.contentKey!==t.contentKey||source.link!==`web:${source.providerId}:${t.contentKey}`)throw Error('Wrong title source.');
  const u=new URL(source.streamUrl);
  const id=source.providerId, tv=t.type==='tv';
  if(u.protocol!=='https:'||u.username||u.password||u.port||u.hash||u.href.length>4096)throw Error('Invalid provider URL.');
  const suffix=tv?`tv/${t.tmdbId}/${t.season}/${t.episode}`:`movie/${t.tmdbId}`;
  if(id==='hianime'){
    if(!animeOrigins.has(u.origin)||!/^\/watch\/[a-zA-Z0-9_-]+\/?$/.test(u.pathname)||tv&&!/^\d+$/.test(u.searchParams.get('ep')||''))throw Error('An exact authorized HiAnime watch URL is required.');
  }else{
    if(u.origin!==providers[id])throw Error('Unexpected provider origin.');
    let ok=false;
    if(['vidrift','vidlove','vidsrc'].includes(id))ok=u.pathname==='/embed/'+suffix;
    if(['vidfast','vidnest'].includes(id))ok=u.pathname==='/'+suffix;
    if(id==='aether')ok=u.pathname===(tv?`/media/tmdb-tv-${t.tmdbId}/${t.season}/${t.episode}`:`/media/tmdb-movie-${t.tmdbId}`);
    if(id==='frembed')ok=tv?u.pathname===`/embed/serie/${t.tmdbId}`&&u.searchParams.get('sa')===String(t.season)&&u.searchParams.get('epi')===String(t.episode):u.pathname===`/embed/movie/${t.tmdbId}`;
    if(id==='devideosrc')ok=tv?new RegExp('^/custom/serial/tt[0-9]{5,12}/'+t.season+'/'+t.episode+'$').test(u.pathname):/^\/custom\/movie\/tt\d{5,12}$/.test(u.pathname);
    if(id==='kinohub')ok=!tv&&/^\/movie\/\d+$/.test(u.pathname);
    if(!ok)throw Error('Unexpected title route.');
  }
  // Only documented offsets, not guessed direct stream URLs.
  if(Number.isFinite(resume)&&resume>0&&resume<=86400&&['vidsrc','vidfast','vidnest'].includes(id))u.searchParams.set('startAt',String(Math.floor(resume)));
  return u;
}
function navigationAllowed(initial,url){
  try{
    const to=new URL(url);
    // Allow query-only updates after opening, except episode/title selectors
    // encoded in query strings must remain fixed.
    return initial.origin===to.origin&&initial.pathname===to.pathname&&!to.username&&!to.password&&
      ['sa','epi','ep'].every(k=>initial.searchParams.get(k)===to.searchParams.get(k));
  }catch{return false;}
}
function validBounds(bounds,windowBounds){
  if(!bounds||!['x','y','width','height'].every(k=>Number.isFinite(bounds[k])))return null;
  const x=Math.max(0,Math.round(bounds.x)),y=Math.max(0,Math.round(bounds.y));
  const width=Math.min(Math.round(bounds.width),windowBounds.width-x),height=Math.min(Math.round(bounds.height),windowBounds.height-y);
  return width>=32&&height>=32?{x,y,width,height}:null;
}
function validSample(s){
  return s&&Number.isFinite(s.time)&&Number.isFinite(s.duration)&&s.time>=0&&s.time<=s.duration+2&&s.duration>0&&s.duration<=86400&&typeof s.paused==='boolean';
}
module.exports={providers,targetFrom,playerUrl,navigationAllowed,validBounds,validSample};
